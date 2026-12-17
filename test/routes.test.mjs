import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { installRoutes } from '../src/routes.js'
import { createPermissionStore } from '../src/permissions.js'
import { createState } from '../src/state.js'
import { resolveConfig } from '../src/config.js'
import { makeFakeCaptureAndAttachments, makeFakeHypr, makeFakeInput, tempDir } from './helpers.mjs'

async function setup(options = {}) {
  const config = resolveConfig({ frameIntervalMs: 900, frameWidth: 800, ...(options.config ?? {}) })
  const state = createState(config, { version: '2.0.0-test' })
  const hypr = options.hypr ?? makeFakeHypr()
  const input = options.input ?? makeFakeInput()
  const { capture, shared } = makeFakeCaptureAndAttachments({ config })
  if (options.captureError !== undefined) {
    capture.captureScreen = async () => {
      throw new Error(options.captureError)
    }
  }
  const permissions = options.noPermissions === true ? undefined : createPermissionStore({ filePath: join(tempDir(), 'permissions.json') })
  const routes = new Map()
  const webCtx = {
    webServer: {
      register({ path, handler }) {
        routes.set(path, handler)
        return () => routes.delete(path)
      },
    },
  }
  const dispose = installRoutes(webCtx, { state, config, capture, hypr, input, permissions })
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname
    const handler = routes.get(path)
    if (handler === undefined) {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end('{"error":"not found"}')
      return
    }
    handler(req, res)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const base = `http://127.0.0.1:${port}`
  const headers = { 'x-dsh-desktop-token': state.token }
  const close = async () => {
    dispose()
    await new Promise(resolve => server.close(resolve))
  }
  return { base, state, config, hypr, input, capture, shared, permissions, headers, routes, close, dispose }
}

test('routes: state requires the header token; query-string tokens are rejected', async () => {
  const ctx = await setup()
  try {
    assert.equal((await fetch(`${ctx.base}/dsh-desktop/state`)).status, 403)
    assert.equal((await fetch(`${ctx.base}/dsh-desktop/state?token=${encodeURIComponent(ctx.state.token)}`)).status, 403)
    assert.equal((await fetch(`${ctx.base}/dsh-desktop/state`, { headers: { 'x-dsh-desktop-token': 'wrong' } })).status, 403)
    const response = await fetch(`${ctx.base}/dsh-desktop/state`, { headers: ctx.headers })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.version, '2.0.0-test')
    assert.equal(body.paused, false)
    assert.equal(body.pausedBy, null)
    assert.equal(body.active.id, '0xaaaa00000001')
    assert.equal(body.active.app, 'firefox')
    assert.equal(body.screen.name, 'eDP-1')
    assert.equal(body.screen.width, 1920)
    assert.equal(body.screen.height, 1080)
    assert.equal(body.screen.monitors.length, 2)
    assert.equal(body.input.uinput, true)
    assert.equal(body.input.daemon, 'stopped')
    assert.equal(body.frameIntervalMs, 900)
    assert.equal(body.frameWidth, 800)
    assert.equal(body.capture, null)
    assert.deepEqual(body.permissions, [])
    assert.equal(body.config.approval, 'mutations')
    assert.equal(body.config.appAccess, 'ask')
    assert.equal(body.config.blenderExec, 'ask')
    assert.equal(body.config.launchAllowlist.includes('foot'), false)
    assert.equal(JSON.stringify(body).includes(ctx.state.token), false)
    assert.equal(body.history.length, 0)
  } finally {
    await ctx.close()
  }
})

test('routes: state reflects history, capture summary, permissions and the stop', async () => {
  const ctx = await setup()
  try {
    ctx.state.note('click', 'left x1 (image)', true)
    ctx.state.note('type', 'text 5 chars', false)
    ctx.state.lastCapture = { id: 'c1', ts: 1, kind: 'screen', imageWidth: 1568, imageHeight: 882, activeApp: 'firefox' }
    ctx.state.setPaused(true, 'panel')
    const body = await (await fetch(`${ctx.base}/dsh-desktop/state`, { headers: ctx.headers })).json()
    assert.equal(body.paused, true)
    assert.equal(body.pausedBy, 'panel')
    assert.equal(body.lastAction.detail, 'from panel')
    assert.equal(body.lastAction.action, 'pause')
    assert.equal(body.lastAction.ok, true)
    assert.equal(body.history.length, 3) // two notes + pause
    assert.equal(body.history[1].detail, 'text 5 chars')
    assert.equal(body.history[1].ok, false)
    assert.equal(body.history[0].action, 'pause')
    assert.equal(body.capture.id, 'c1')
    assert.equal(body.capture.activeApp, 'firefox')
  } finally {
    await ctx.close()
  }
})

test('routes: frame is a JPEG with the header token, cached for 800 ms, and 403 without auth', async () => {
  const ctx = await setup()
  try {
    assert.equal((await fetch(`${ctx.base}/dsh-desktop/frame`)).status, 403)
    const first = await fetch(`${ctx.base}/dsh-desktop/frame`, { headers: ctx.headers })
    assert.equal(first.status, 200)
    assert.equal(first.headers.get('content-type'), 'image/jpeg')
    assert.equal(first.headers.get('cache-control'), 'no-store')
    const bytes = Buffer.from(await first.arrayBuffer())
    assert.equal(bytes.toString('utf8'), 'fake-jpeg')
    assert.equal(ctx.capture.calls.length, 1)
    assert.equal(ctx.capture.calls[0].type, 'screen')
    assert.equal(ctx.capture.calls[0].monitor.name, 'eDP-1')
    assert.equal(ctx.capture.calls[0].monitor.focused, true)

    const second = await fetch(`${ctx.base}/dsh-desktop/frame`, { headers: ctx.headers })
    assert.equal(second.status, 200)
    assert.equal(ctx.capture.calls.length, 1, 'second frame within 800 ms must be cached')

    ctx.state.frame.ts = 0
    await fetch(`${ctx.base}/dsh-desktop/frame`, { headers: ctx.headers })
    assert.equal(ctx.capture.calls.length, 2)
  } finally {
    await ctx.close()
  }
})

test('routes: concurrent frame requests share one capture (single-flight)', async () => {
  const ctx = await setup()
  try {
    const original = ctx.capture.captureScreen
    ctx.capture.captureScreen = async options => {
      await new Promise(resolve => setTimeout(resolve, 80))
      return await original(options)
    }
    const [a, b] = await Promise.all([
      fetch(`${ctx.base}/dsh-desktop/frame`, { headers: ctx.headers }),
      fetch(`${ctx.base}/dsh-desktop/frame`, { headers: ctx.headers }),
    ])
    assert.equal(a.status, 200)
    assert.equal(b.status, 200)
    assert.equal(ctx.capture.calls.length, 1, 'two concurrent requests must share one capture')
    assert.equal(Buffer.from(await a.arrayBuffer()).toString('utf8'), 'fake-jpeg')
    assert.equal(Buffer.from(await b.arrayBuffer()).toString('utf8'), 'fake-jpeg')
  } finally {
    await ctx.close()
  }
})

test('routes: frame reports 503 when capture fails and 405 for non-GET', async () => {
  const ctx = await setup({ captureError: 'grim not installed' })
  try {
    const response = await fetch(`${ctx.base}/dsh-desktop/frame`, { headers: ctx.headers })
    assert.equal(response.status, 503)
    const body = await response.json()
    assert.match(body.error, /capture unavailable: grim not installed/)
    assert.equal((await fetch(`${ctx.base}/dsh-desktop/frame`, { method: 'POST', headers: ctx.headers })).status, 405)
    assert.equal((await fetch(`${ctx.base}/dsh-desktop/state`, { method: 'DELETE', headers: ctx.headers })).status, 405)
  } finally {
    await ctx.close()
  }
})

test('routes: control pauses and resumes, releases held inputs, validates method/type/body', async () => {
  const ctx = await setup()
  try {
    const post = (body, extra = {}) =>
      fetch(`${ctx.base}/dsh-desktop/control`, {
        method: 'POST',
        headers: { ...ctx.headers, 'content-type': 'application/json', ...extra },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      })

    assert.equal((await fetch(`${ctx.base}/dsh-desktop/control`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"action":"pause"}' })).status, 403)
    const pause = await post({ action: 'pause' })
    assert.equal(pause.status, 200)
    assert.deepEqual(await pause.json(), { paused: true, pausedBy: 'panel' })
    assert.equal(ctx.state.paused, true)
    assert.equal(ctx.state.pauseSignal.aborted, true)
    assert.equal(ctx.input.calls.filter(call => call[0] === 'releaseAll').length, 1)

    const resume = await post({ action: 'resume' })
    assert.deepEqual(await resume.json(), { paused: false, pausedBy: null })
    assert.equal(ctx.state.paused, false)
    assert.equal(ctx.state.pauseSignal.aborted, false)

    assert.equal((await post({ action: 'shutdown' })).status, 400)
    assert.equal((await post('not json')).status, 400)
    assert.equal((await post('[]')).status, 400)
    assert.equal((await post('')).status, 400)
    assert.equal((await post('{"action":"pause"}', { 'content-type': 'text/plain' })).status, 415)
    assert.equal((await post('{"action":"pause"}', { 'content-type': 'text/plain' })).status, 415)
    assert.equal((await post(JSON.stringify({ action: 'pause', pad: 'x'.repeat(5000) }))).status, 413)
    assert.equal((await fetch(`${ctx.base}/dsh-desktop/control`, { headers: ctx.headers })).status, 405)
    assert.equal((await fetch(`${ctx.base}/dsh-desktop/control`, { method: 'PUT', headers: ctx.headers })).status, 405)
    // body was not reflected back
    const invalid = await post({ action: 'nope' })
    const text = await invalid.text()
    assert.match(JSON.parse(text).error, /action must be "pause" or "resume"/)
    assert.equal(text.includes('shutdown'), false)
  } finally {
    await ctx.close()
  }
})

test('routes: permission revoke/reset update state and 404/400/405/403 are correct', async () => {
  const ctx = await setup()
  try {
    ctx.permissions.allowAlways('s1', { key: 'firefox', name: 'firefox' })
    ctx.permissions.allowSession('s1', { key: 'Blender', name: 'Blender' })
    let state = await (await fetch(`${ctx.base}/dsh-desktop/state`, { headers: ctx.headers })).json()
    assert.deepEqual(state.permissions.map(entry => [entry.key, entry.scope]), [['blender', 'session'], ['firefox', 'always']])

    const post = body =>
      fetch(`${ctx.base}/dsh-desktop/permissions`, {
        method: 'POST',
        headers: { ...ctx.headers, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })

    assert.equal((await fetch(`${ctx.base}/dsh-desktop/permissions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"action":"reset"}' })).status, 403)
    const revoke = await post({ action: 'revoke', app: 'Firefox' })
    assert.equal(revoke.status, 200)
    assert.deepEqual((await revoke.json()).apps.map(entry => entry.key), ['blender'])
    assert.equal((await post({ action: 'revoke', app: 'firefox' })).status, 404)
    assert.equal((await post({ action: 'revoke' })).status, 400)
    assert.equal((await post({ action: 'grant', app: 'firefox' })).status, 400)
    assert.equal((await post({ action: 'reset' })).status, 200)
    state = await (await fetch(`${ctx.base}/dsh-desktop/state`, { headers: ctx.headers })).json()
    assert.deepEqual(state.permissions, [])
    assert.equal((await fetch(`${ctx.base}/dsh-desktop/permissions`, { headers: ctx.headers })).status, 405)
    assert.equal((await fetch(`${ctx.base}/dsh-desktop/permissions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"action":"reset"}' })).status, 403)
  } finally {
    await ctx.close()
  }
})

test('routes: without a permissions store the permissions route is not registered', async () => {
  const ctx = await setup({ noPermissions: true })
  try {
    assert.equal(ctx.routes.has('/dsh-desktop/permissions'), false)
    const response = await fetch(`${ctx.base}/dsh-desktop/permissions`, {
      method: 'POST',
      headers: { ...ctx.headers, 'content-type': 'application/json' },
      body: '{"action":"reset"}',
    })
    assert.equal(response.status, 404)
    const state = await (await fetch(`${ctx.base}/dsh-desktop/state`, { headers: ctx.headers })).json()
    assert.deepEqual(state.permissions, [])
  } finally {
    await ctx.close()
  }
})

test('routes: unauthenticated requests to unknown plugin paths get 403 or 404, never state', async () => {
  const ctx = await setup()
  try {
    assert.equal((await fetch(`${ctx.base}/dsh-desktop/nope`)).status, 404)
    assert.equal((await fetch(`${ctx.base}/dsh-desktop/nope`, { headers: ctx.headers })).status, 404)
    assert.equal((await fetch(`${ctx.base}/other`)).status, 404)
  } finally {
    await ctx.close()
  }
})

test('routes: dispose removes every route', async () => {
  const ctx = await setup()
  try {
    assert.equal(ctx.routes.size, 4)
    ctx.dispose()
    assert.equal(ctx.routes.size, 0)
  } finally {
    await ctx.close()
  }
})
