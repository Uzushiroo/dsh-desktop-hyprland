/**
 * Run Python inside an open Blender console.
 *
 * The 1.0 implementation typed the raw script into Blender, slept a fixed
 * 700 ms and returned a screenshot taken *after* restoring the previous focus
 * (so the screenshot usually showed another window, not Blender). Worse, a
 * failed `Shift+F4` sent `exec(...)` to the viewport and nothing verified that
 * the script ran at all.
 *
 * v2 wraps the script so the wrapper itself writes a JSON result file (ok,
 * stdout, stderr, traceback) and the tool waits for that file. The screenshot
 * is taken while Blender is still focused, before restoring the previous focus,
 * and the text says explicitly that the result file is the verification; the
 * screenshot is only visual context.
 *
 * @module dsh-desktop-hyprland/blender
 */
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fail } from './errors.js'
import { sleep } from './proc.js'

/** Maximum stdout/stderr/error characters returned from Blender. */
const OUTPUT_LIMIT = 4000

/**
 * Python wrapper sent to Blender's console. It runs the user script with
 * stdout/stderr redirected, captures a traceback and writes the JSON result.
 * @param {string} script - user Python source.
 * @param {string} resultPath - absolute path of the JSON result file.
 * @returns {string} Python source.
 */
export function buildBlenderWrapper(script, resultPath) {
  return [
    'import contextlib, io, json, os, traceback',
    '_dsh_out = io.StringIO()',
    '_dsh_err = io.StringIO()',
    '_dsh_ok = True',
    '_dsh_error = ""',
    'try:',
    '    with contextlib.redirect_stdout(_dsh_out), contextlib.redirect_stderr(_dsh_err):',
    `        exec(${JSON.stringify(script)}, globals())`,
    'except BaseException:',
    '    _dsh_ok = False',
    '    _dsh_error = traceback.format_exc()[-4000:]',
    `_dsh_result = {"ok": _dsh_ok, "stdout": _dsh_out.getvalue()[-4000:], "stderr": _dsh_err.getvalue()[-4000:], "error": _dsh_error}`,
    // The result file is created 0600 from the very first syscall (no 0644
    // window before a chmod); fchmod also tightens a pre-existing file.
    `_dsh_fd = os.open(${JSON.stringify(resultPath)}, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)`,
    'os.fchmod(_dsh_fd, 0o600)',
    'with os.fdopen(_dsh_fd, "w", encoding="utf-8") as _dsh_file:',
    '    _dsh_file.write(json.dumps(_dsh_result))',
  ].join('\n')
}

/**
 * Short loader typed into Blender's Python console when the wrapper is on disk.
 * Typing the whole wrapper costs ~4-5 ms per character; a ~140-character loader
 * that reads a 0600 temp file keeps `blender_exec` fast for large scripts.
 * @param {string} wrapperPath
 */
export function buildBlenderLoader(wrapperPath) {
  return `exec(compile(open(${JSON.stringify(wrapperPath)},encoding="utf-8").read(),"b","exec"),{"__name__":"__main__"})`
}

/**
 * One-line payload typing the wrapper inline (kept for tests and for callers
 * that cannot write a file).
 * @param {string} script
 * @param {string} resultPath
 */
export function buildBlenderPayload(script, resultPath) {
  // The outer exec runs in its own namespace: Blender's console executes the
  // wrapper without adding names to the console globals. Assigning console
  // globals marks the .blend as modified (Blender then asks to save on close),
  // and there is no reason for wrapper variables to persist between calls.
  return `exec(${JSON.stringify(buildBlenderWrapper(script, resultPath))}, {"__name__": "__main__"})`
}

function clip(value, limit = OUTPUT_LIMIT) {
  const text = String(value ?? '')
  return text.length > limit ? `${text.slice(0, limit)}\n...[truncated ${text.length - limit} chars]` : text
}

/**
 * Focus Blender, run a script in its console, verify by result file, capture
 * before restoring focus.
 * @param {object} options
 * @param {string} options.script
 * @param {boolean} [options.restoreArea]
 * @param {object} options.target - normalized Blender window.
 * @param {object} options.previous - window active before focusing Blender.
 * @param {object} options.config
 * @param {object} options.hypr
 * @param {object} options.input
 * @param {AbortSignal} options.signal
 * @param {(target: object, options: {signal: AbortSignal}) => Promise<{text: string, image?: object, content?: Array}>} options.captureWindowShot
 */
export async function runBlenderExec(options) {
  const { script, restoreArea = false, target, previous, config, hypr, input, signal, captureWindowShot } = options
  const suffix = `${process.pid}-${randomBytes(6).toString('hex')}`
  const resultPath = join(tmpdir(), `dsh-desktop-blender-${suffix}.json`)
  const wrapperPath = join(tmpdir(), `dsh-desktop-blender-${suffix}.py`)
  // The wrapper goes to a 0600 temp file; only a short loader is typed into
  // Blender. The loader reads it at exec time, so the file must exist until
  // after Return is sent and the result file appears.
  writeFileSync(wrapperPath, buildBlenderWrapper(script, resultPath), { mode: 0o600 })
  const payload = buildBlenderLoader(wrapperPath)
  rmSync(resultPath, { force: true })
  const started = Date.now()
  let shot
  let result
  let verified = false
  let timedOut = false
  let parseError

  try {
    await hypr.focusWindow(target.id, { signal })
    const active = await hypr.waitForActive(target.id, { timeoutMs: 1500, signal })
    if (active === undefined) {
      throw fail('WINDOW_CHANGED', `could not focus Blender window ${target.id}; it may be on another workspace or fullscreen`)
    }
    await sleep(Math.max(150, config.actionDelayMs), signal)
    // Escape closes a menu or pending operation left by an earlier call.
    await input.keyEvent('Escape', 'press', { signal }).catch(error => {
      if (signal?.aborted) throw error
    })
    // Move the pointer to the window centre: Blender's area operators (Shift+F4)
    // act on the area under the pointer, and the relative nudge makes the motion
    // visible to it.
    const centerX = Number(target.x ?? 0) + Number(target.width ?? 0) / 2
    const centerY = Number(target.y ?? 0) + Number(target.height ?? 0) / 2
    await input.moveMouse(centerX, centerY, { signal })
    await input.hotkey(['shift', 'F4'], { signal })
    await sleep(Math.max(200, config.actionDelayMs), signal)
    await input.typeText(payload, { signal })
    await sleep(Math.max(80, config.actionDelayMs), signal)
    await input.keyEvent('Return', 'press', { signal })

    const deadline = Date.now() + (config.blenderTimeoutMs ?? 15000)
    for (;;) {
      if (existsSync(resultPath)) break
      if (Date.now() >= deadline) {
        timedOut = true
        break
      }
      await sleep(120, signal)
    }
    if (!timedOut) {
      try {
        const raw = readFileSync(resultPath, 'utf8')
        const parsed = JSON.parse(raw)
        if (parsed !== null && typeof parsed === 'object') {
          result = parsed
          verified = true
        } else {
          parseError = 'result file did not contain a JSON object'
        }
      } catch (error) {
        parseError = `could not read the result file: ${String(error?.message ?? error).slice(0, 200)}`
      }
    }

    // Screenshot BEFORE restoring focus; this is the only way it shows Blender.
    try {
      shot = await captureWindowShot(target, { signal })
    } catch (error) {
      if (signal?.aborted) throw error
      shot = undefined
    }
    if (restoreArea === true) {
      await input.hotkey(['shift', 'F5'], { signal }).catch(error => {
        if (signal?.aborted) throw error
      })
    }
  } finally {
    rmSync(resultPath, { force: true })
    rmSync(wrapperPath, { force: true })
    if (previous !== undefined && String(previous.id).toLowerCase() !== String(target.id).toLowerCase()) {
      await hypr.focusWindow(previous.id).catch(() => {})
      await hypr.waitForActive(previous.id, { timeoutMs: 800 }).catch(() => {})
    }
  }

  const seconds = ((Date.now() - started) / 1000).toFixed(2)
  const lines = []
  let ok = false
  let noteOk = false
  if (timedOut) {
    lines.push(`BLENDER_TIMEOUT: no result file appeared within ${config.blenderTimeoutMs ?? 15000} ms.`)
    lines.push('The script may not have started: verify the keyboard layout, that Shift+F4 opened the Python console, and that Blender was not busy. The attached capture shows Blender before restoring focus; verification is the result file, not the capture.')
  } else if (parseError !== undefined) {
    lines.push(`BLENDER_ERROR: ${parseError}.`)
    lines.push('The script may have run but its result could not be read; verification failed.')
  } else if (result !== undefined) {
    ok = result.ok === true
    noteOk = ok
    lines.push(
      ok
        ? `BLENDER_OK: script completed in ${seconds} s (verified by result file).`
        : `BLENDER_ERROR: script raised an exception (verified by result file, ${seconds} s).`,
    )
    if (typeof result.stdout === 'string' && result.stdout !== '') lines.push(`stdout:\n${clip(result.stdout)}`)
    if (typeof result.stderr === 'string' && result.stderr !== '') lines.push(`stderr:\n${clip(result.stderr)}`)
    if (typeof result.error === 'string' && result.error !== '') lines.push(`traceback:\n${clip(result.error)}`)
    if (typeof result.stdout === 'string' && result.stdout === '' && typeof result.stderr === 'string' && result.stderr === '') {
      lines.push('(no stdout or stderr)')
    }
  } else {
    lines.push('BLENDER_ERROR: no result could be obtained.')
  }
  lines.push(
    shot === undefined
      ? 'Capture unavailable (model without image input or capture error); verification is the result file only.'
      : 'The attached capture was taken in Blender before restoring the previous focus. Verification is the result file, not the capture.',
  )
  if (result !== undefined) {
    lines.push('Ran in an isolated namespace: console globals are not modified and variables do not persist between calls.')
  }
  if (restoreArea === true) {
    lines.push('Area restored with Shift+F5 (3D viewport). Changing the area marks the Blender file as modified, so closing it may ask to save changes.')
  }
  lines.push(`Script: ${script.length} chars${ok ? '' : '; check the traceback and retry.'}`)

  const text = lines.join('\n')
  const imageBlock = Array.isArray(shot?.content) ? shot.content.find(block => block !== null && typeof block === 'object' && block.type === 'image') : undefined
  return {
    text,
    image: shot?.image,
    // DSH projects `content` to the model; the BLENDER_* verification text must
    // be there, not just the capture's "Screenshot of window…" description.
    content: imageBlock === undefined ? [{ type: 'text', text }] : [{ type: 'text', text }, imageBlock],
    ok,
    verified,
    timedOut,
    noteOk,
    seconds,
    result,
  }
}
