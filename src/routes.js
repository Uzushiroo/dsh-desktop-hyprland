/**
 * Local HTTP routes for the "Live desktop" panel.
 *
 * The panel runs in the same page as the Web GUI, so it uses relative `fetch`
 * calls against the Harness server. Every route requires the token the Host
 * injects into the index, sent as the `x-dsh-desktop-token` header (1.0 put it
 * in the query string, where it could leak into URLs, history and access logs).
 * The Harness authentication remains the first layer.
 *
 * Routes:
 *   GET  /dsh-desktop/state        JSON state for the panel
 *   GET  /dsh-desktop/frame        JPEG frame (cached max(800, frameIntervalMs-300) ms, single-flight)
 *   POST /dsh-desktop/control      {"action":"pause"|"resume"}
 *   POST /dsh-desktop/permissions  {"action":"revoke","app":"..."} | {"action":"reset"}
 *
 * @module dsh-desktop-hyprland/routes
 */
import { timingSafeEqual } from 'node:crypto'

const BODY_LIMIT = 4096

/** Constant-time token comparison. */
function tokenMatches(expected, received) {
  if (typeof expected !== 'string' || typeof received !== 'string' || received === '') return false
  const left = Buffer.from(expected, 'utf8')
  const right = Buffer.from(received, 'utf8')
  return left.length === right.length && timingSafeEqual(left, right)
}

/** Header-based token check. Query strings are deliberately not accepted. */
function authorized(req, expected) {
  const header = req.headers?.['x-dsh-desktop-token']
  return tokenMatches(expected, Array.isArray(header) ? header[0] : header)
}

function respondJson(res, status, value, extraHeaders = {}) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  })
  res.end(body)
}

function methodNotAllowed(res, allow) {
  respondJson(res, 405, { error: `method not allowed; use ${allow}` }, { allow })
}

function isJsonContentType(req) {
  const raw = Array.isArray(req.headers?.['content-type']) ? req.headers['content-type'][0] : req.headers?.['content-type']
  return String(raw ?? '').split(';')[0].trim().toLowerCase() === 'application/json'
}

/**
 * Read a bounded JSON object body.
 * @returns {Promise<{ok: true, value: object} | {ok: false, status: number, error: string}>}
 */
function readJsonBody(req) {
  return new Promise(resolve => {
    const chunks = []
    let size = 0
    let tooLarge = false
    let settled = false
    const finish = value => {
      if (settled) return
      settled = true
      resolve(value)
    }
    req.on('data', chunk => {
      size += chunk.length
      if (size > BODY_LIMIT) {
        tooLarge = true
        chunks.length = 0
        // Drain without buffering so the client can read the 413 response
        // instead of getting ECONNRESET.
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (tooLarge) {
        finish({ ok: false, status: 413, error: `request body exceeds ${BODY_LIMIT} bytes` })
        return
      }
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (text === '') {
        finish({ ok: false, status: 400, error: 'request body must be a JSON object' })
        return
      }
      let parsed
      try {
        parsed = JSON.parse(text)
      } catch {
        finish({ ok: false, status: 400, error: 'request body is not valid JSON' })
        return
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        finish({ ok: false, status: 400, error: 'request body must be a JSON object' })
        return
      }
      finish({ ok: true, value: parsed })
    })
    req.on('error', () => finish({ ok: false, status: 400, error: 'could not read request body' }))
  })
}

/**
 * Register the panel routes.
 * @param {object} ctx - context with a mounted webServer service.
 * @param {{state: object, config: object, capture: object, hypr: object, input: object, permissions?: object}} deps
 * @returns {Function} disposer removing all routes.
 */
export function installRoutes(ctx, deps) {
  const { state, config, capture, hypr, input, permissions } = deps
  const disposers = []

  async function focusedMonitorAndList() {
    const monitors = await hypr.listMonitors().catch(() => [])
    const focused = monitors.find(monitor => monitor.focused === true) ?? monitors[0]
    return { monitors, focused }
  }

  // Cache slightly shorter than the panel's polling interval so one open
  // panel sees a fresh frame per tick without every tick missing the cache; a
  // 900 ms floor matches the previous behaviour for 1 s intervals.
  const frameTtlMs = Math.max(800, Number(config.frameIntervalMs) - 300)
  let frameInFlight

  async function frameJpeg() {
    const now = Date.now()
    if (state.frame.jpeg !== undefined && now - state.frame.ts < frameTtlMs) return state.frame.jpeg
    // Single-flight: concurrent requests (reload + polling, several tabs)
    // share one grim+ffmpeg run instead of multiplying CPU.
    if (frameInFlight !== undefined) return await frameInFlight
    frameInFlight = (async () => {
      try {
        const { monitors, focused } = await focusedMonitorAndList()
        const data = await capture.captureScreen({ monitor: focused, monitors, width: config.frameWidth })
        state.frame = { jpeg: data.jpeg, ts: Date.now() }
        return data.jpeg
      } finally {
        frameInFlight = undefined
      }
    })()
    return await frameInFlight
  }

  async function statePayload() {
    const [active, { monitors, focused }, inputState] = await Promise.all([
      hypr.activeWindow().catch(() => undefined),
      focusedMonitorAndList(),
      input.status().catch(error => ({ uinput: false, daemon: 'unavailable', hint: String(error?.message ?? error) })),
    ])
    const captureSummary = state.lastCapture ?? null
    return {
      version: state.version,
      paused: state.paused,
      pausedBy: state.pausedBy ?? null,
      active: active === undefined
        ? null
        : { id: active.id, app: active.app, title: active.title, workspace: active.workspace, x: active.x, y: active.y, width: active.width, height: active.height },
      screen: monitors.length === 0
        ? null
        : {
            width: focused?.width ?? monitors[0].width,
            height: focused?.height ?? monitors[0].height,
            name: focused?.name ?? monitors[0].name,
            focused: focused?.name ?? monitors[0].name,
            monitors: monitors.map(monitor => ({ name: monitor.name, width: monitor.width, height: monitor.height, x: monitor.x, y: monitor.y, focused: monitor.focused })),
          },
      input: inputState,
      lastAction: state.lastAction ?? null,
      history: state.history.slice(0, 12),
      capture: captureSummary,
      permissions: permissions === undefined ? [] : permissions.list(),
      config: {
        frameIntervalMs: config.frameIntervalMs,
        frameWidth: config.frameWidth,
        modelImageWidth: config.modelImageWidth,
        jpegQuality: config.jpegQuality,
        approval: config.approval,
        appAccess: config.appAccess,
        blenderExec: config.blenderExec,
        blenderClass: config.blenderClass,
        launchAllowlist: config.launchAllowlist,
      },
      frameIntervalMs: config.frameIntervalMs,
      frameWidth: config.frameWidth,
    }
  }

  function register(path, methods, handler) {
    const dispose = ctx.webServer.register({
      kind: 'exact',
      path,
      handler: async (req, res) => {
        if (!authorized(req, state.token)) {
          respondJson(res, 403, { error: 'forbidden' })
          return
        }
        if (!methods.includes(req.method)) {
          methodNotAllowed(res, methods.join(', '))
          return
        }
        try {
          await handler(req, res)
        } catch (error) {
          if (!res.headersSent) respondJson(res, 500, { error: 'internal error' })
          else {
            try {
              res.end()
            } catch {
              // already closed
            }
          }
        }
      },
    })
    disposers.push(dispose)
  }

  register('/dsh-desktop/state', ['GET'], async (req, res) => {
    respondJson(res, 200, await statePayload())
  })

  register('/dsh-desktop/frame', ['GET'], async (req, res) => {
    try {
      const jpeg = await frameJpeg()
      res.writeHead(200, {
        'content-type': 'image/jpeg',
        'content-length': jpeg.length,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      })
      res.end(jpeg)
    } catch (error) {
      respondJson(res, 503, { error: `capture unavailable: ${String(error?.message ?? error).slice(0, 200)}` })
    }
  })

  register('/dsh-desktop/control', ['POST'], async (req, res) => {
    if (!isJsonContentType(req)) {
      respondJson(res, 415, { error: 'content-type must be application/json' })
      return
    }
    const body = await readJsonBody(req)
    if (!body.ok) {
      respondJson(res, body.status, { error: body.error })
      return
    }
    const action = body.value.action
    if (action !== 'pause' && action !== 'resume') {
      respondJson(res, 400, { error: 'action must be "pause" or "resume"' })
      return
    }
    if (action === 'pause') {
      state.setPaused(true, 'panel')
      await input.releaseAll({ quiet: true })
    } else {
      state.setPaused(false, 'panel')
    }
    respondJson(res, 200, { paused: state.paused, pausedBy: state.pausedBy ?? null })
  })

  if (permissions !== undefined) {
    register('/dsh-desktop/permissions', ['POST'], async (req, res) => {
      if (!isJsonContentType(req)) {
        respondJson(res, 415, { error: 'content-type must be application/json' })
        return
      }
      const body = await readJsonBody(req)
      if (!body.ok) {
        respondJson(res, body.status, { error: body.error })
        return
      }
      const action = body.value.action
      if (action === 'reset') {
        permissions.reset()
        respondJson(res, 200, { apps: permissions.list() })
        return
      }
      if (action === 'revoke') {
        const app = body.value.app
        if (typeof app !== 'string' || app.trim() === '') {
          respondJson(res, 400, { error: 'app must be a non-empty string' })
          return
        }
        const changed = permissions.revoke(app.trim())
        if (!changed) {
          respondJson(res, 404, { error: `no saved permission for ${JSON.stringify(app)}` })
          return
        }
        respondJson(res, 200, { apps: permissions.list() })
        return
      }
      respondJson(res, 400, { error: 'action must be "revoke" or "reset"' })
    })
  }

  return () => {
    for (const dispose of disposers) {
      try {
        dispose()
      } catch {
        // the webServer may already be tearing down
      }
    }
  }
}
