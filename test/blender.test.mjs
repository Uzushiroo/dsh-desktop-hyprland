import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildBlenderWrapper } from '../src/blender.js'
import { makeFakeHypr, makeTool, tempDir, windowFixture } from './helpers.mjs'

const BLENDER = '0xbbbb00000002'

function fakeBlender(t, { result, onType } = {}) {
  const seen = { payload: undefined, wrapper: undefined, wrapperPath: undefined, captureActive: undefined, resultPath: undefined }
  const originalCaptureWindow = t.capture.captureWindow.bind(t.capture)
  t.capture.captureWindow = async (window, options) => {
    seen.captureActive = t.hypr.state.windows.find(entry => entry.focused)?.id
    return await originalCaptureWindow(window, options)
  }
  t.input.typeText = async (text, options) => {
    seen.payload = text
    t.input.calls.push(['typeText', text, options])
    // The payload is a short loader that reads the wrapper file; the wrapper
    // in turn names the result file. Read the wrapper at type time, like
    // Blender does, and keep a copy to inspect after the call.
    const loader = /open\("([^"]+\.py)"/.exec(text)
    if (loader !== null) {
      seen.wrapperPath = loader[1]
      seen.wrapper = readFileSync(loader[1], 'utf8')
      const match = /\/tmp\/dsh-desktop-blender-[A-Za-z0-9-]+\.json/.exec(seen.wrapper)
      if (match !== null) {
        seen.resultPath = match[0]
        if (onType !== undefined) await onType(match[0], text)
        else if (result !== undefined) writeFileSync(match[0], JSON.stringify(result))
      }
    }
    return `typed ${text.length} chars`
  }
  return seen
}

test('blender wrapper: the generated Python really runs and writes a verifiable result', () => {
  const dir = tempDir()
  const path = join(dir, 'result.json')
  execFileSync('python3', ['-c', buildBlenderWrapper('print("hola", 2 + 3)\nimport sys\nsys.stderr.write("warn")', path)], { encoding: 'utf8' })
  const ok = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(ok.ok, true)
  assert.equal(ok.stdout.trim(), 'hola 5')
  assert.equal(ok.stderr, 'warn')
  assert.equal(ok.error, '')
  // The result file is born 0600 (os.open mode + fchmod on the fd), with no
  // interval during which it is group/world readable.
  assert.equal(statSync(path).mode & 0o777, 0o600)

  // A pre-existing file with looser permissions is tightened on the fd.
  const loosePath = join(dir, 'loose.json')
  writeFileSync(loosePath, 'old')
  chmodSync(loosePath, 0o644)
  execFileSync('python3', ['-c', buildBlenderWrapper('print("tightened")', loosePath)], { encoding: 'utf8' })
  assert.equal(statSync(loosePath).mode & 0o777, 0o600)
  assert.equal(JSON.parse(readFileSync(loosePath, 'utf8')).stdout.trim(), 'tightened')

  const badPath = join(dir, 'bad.json')
  execFileSync('python3', ['-c', buildBlenderWrapper('print("before")\n1 / 0', badPath)], { encoding: 'utf8' })
  const bad = JSON.parse(readFileSync(badPath, 'utf8'))
  assert.equal(bad.ok, false)
  assert.match(bad.error, /ZeroDivisionError/)
  assert.equal(bad.stdout.trim(), 'before')
})

test('blender_exec: focuses Blender, verifies by result file, captures before restoring focus', async () => {
  const t = makeTool()
  const seen = fakeBlender(t, { result: { ok: true, stdout: 'hello from blender', stderr: '', error: '' } })
  const result = await t.call({ action: 'blender_exec', script: 'print("hello from blender")' })
  assert.match(result.text, /^BLENDER_OK: script completed/)
  assert.match(result.text, /verified by result file/)
  assert.match(result.text, /stdout:\nhello from blender/)
  assert.match(result.text, /taken in Blender before restoring the previous focus/)
  assert.equal(result.image.width, 1200)
  assert.equal(result.image.height, 800)
  // What DSH projects to the model must carry the BLENDER_* verification text
  // plus the capture, not the capture's own "Screenshot of window…" text.
  const projected = t.tool.projectContent(t.exec, { isError: false })
  assert.equal(projected.length, 2)
  assert.match(projected[0].text, /^BLENDER_OK: script completed/)
  assert.match(projected[0].text, /stdout:\nhello from blender/)
  assert.equal(projected[1].type, 'image')
  assert.equal(t.state.history[0].action, 'blender_exec')
  assert.equal(t.state.history[0].ok, true)
  assert.match(t.state.history[0].detail, /^script \d+ chars$/)
  assert.ok(!JSON.stringify(t.state.history).includes('hello from blender'))

  // Only a short loader was typed into the console; the wrapper (which embeds
  // the script) lives in a 0600 temp file removed in finally.
  assert.match(seen.payload, /^exec\(compile\(open\("/)
  assert.ok(seen.payload.length < 250)
  assert.match(seen.wrapper, /redirect_stdout/)
  assert.match(seen.wrapper, /os\.open\(/)
  assert.match(seen.wrapper, /os\.fchmod\(_dsh_fd, 0o600\)/)
  assert.match(seen.wrapper, /os\.fdopen\(_dsh_fd, /)
  assert.equal(seen.wrapper.includes('os.chmod('), false)
  assert.ok(seen.wrapper.includes('hello from blender'))
  assert.ok(!seen.payload.includes('print("hello from blender")'))
  assert.equal(existsSync(seen.wrapperPath), false)
  assert.equal(existsSync(seen.resultPath), false)
  // capture happened while Blender was the focused window
  assert.equal(seen.captureActive, BLENDER)
  // the console was opened with Shift+F4 and submitted with Return
  const hotkeys = t.input.calls.filter(call => call[0] === 'hotkey').map(call => call[1])
  assert.deepEqual(hotkeys, [['shift', 'F4']])
  assert.equal(t.input.calls.filter(call => call[0] === 'keyEvent' && call[1] === 'Return').length, 1)
  assert.equal(t.input.calls.filter(call => call[0] === 'keyEvent' && call[1] === 'Escape').length, 1)
  // focus went to Blender and came back to firefox
  assert.equal(t.hypr.state.windows.find(window => window.focused).id, '0xaaaa00000001')
  assert.deepEqual(t.hypr.state.calls.filter(call => call[0] === 'focus').map(call => call[1]), [BLENDER, '0xaaaa00000001'])
})

test('blender_exec: a script exception reports BLENDER_ERROR, keeps the image and marks the history failed', async () => {
  const t = makeTool()
  fakeBlender(t, { result: { ok: false, stdout: 'before', stderr: '', error: 'Traceback (most recent call last):\nZeroDivisionError: division by zero' } })
  const result = await t.call({ action: 'blender_exec', script: '1 / 0' })
  assert.match(result.text, /^BLENDER_ERROR: script raised an exception/)
  assert.match(result.text, /traceback:\nTraceback/)
  assert.match(result.text, /ZeroDivisionError/)
  assert.match(result.text, /before/)
  assert.ok(result.image)
  assert.equal(t.state.history[0].ok, false)
  assert.equal(t.hypr.state.windows.find(window => window.focused).id, '0xaaaa00000001')
})

test('blender_exec: no result file within the timeout reports BLENDER_TIMEOUT and still restores focus', async () => {
  const t = makeTool({ config: { blenderTimeoutMs: 1000 } })
  fakeBlender(t, { onType: async () => {} })
  const started = Date.now()
  const result = await t.call({ action: 'blender_exec', script: 'x = 1' })
  assert.match(result.text, /^BLENDER_TIMEOUT: no result file appeared within 1000 ms/)
  assert.ok(Date.now() - started >= 900)
  assert.ok(result.image)
  assert.equal(t.state.history[0].ok, false)
  assert.equal(t.hypr.state.windows.find(window => window.focused).id, '0xaaaa00000001')
})

test('blender_exec: restore_area sends Shift+F5 after the capture, and explicit targets are respected', async () => {
  const t = makeTool()
  const order = []
  const seen = fakeBlender(t, { result: { ok: true, stdout: '', stderr: '', error: '' } })
  const originalCapture = t.capture.captureWindow.bind(t.capture)
  t.capture.captureWindow = async (window, options) => {
    seen.captureActive = t.hypr.state.windows.find(entry => entry.focused)?.id
    order.push('capture')
    return await originalCapture(window, options)
  }
  const originalHotkey = t.input.hotkey
  t.input.hotkey = async (keys, options) => {
    order.push(`hotkey:${keys.join('+')}`)
    return await originalHotkey(keys, options)
  }
  const originalFocus = t.hypr.focusWindow
  t.hypr.focusWindow = async (id, options) => {
    order.push(`focus:${id}`)
    return await originalFocus(id, options)
  }
  const result = await t.call({ action: 'blender_exec', script: 'x = 1', restore_area: true })
  assert.match(result.text, /BLENDER_OK/)
  assert.equal(seen.captureActive, BLENDER)
  assert.deepEqual(order.slice(-2), ['hotkey:shift+F5', 'focus:0xaaaa00000001'])
  // capture precedes restore-area and focus restore
  assert.ok(order.indexOf('capture') < order.indexOf('hotkey:shift+F5'))
  assert.ok(order.indexOf('capture') < order.lastIndexOf('focus:0xaaaa00000001'))
  // explicit selector still works
  const explicit = await t.call({ action: 'blender_exec', window_id: BLENDER, script: 'y = 2' })
  assert.match(explicit.text, /BLENDER_OK/)
})

test('blender_exec: with no Blender open it fails clearly and does not touch input', async () => {
  const hypr = makeFakeHypr({
    windows: [windowFixture({ id: '0xaaaa00000001', app: 'firefox', title: 'Firefox — Test', workspace: 1, focused: true })],
  })
  const t = makeTool({ hypr })
  await assert.rejects(() => t.call({ action: 'blender_exec', script: 'x = 1' }), error => error.code === 'WINDOW_NOT_FOUND')
  assert.equal(t.input.calls.filter(call => call[0] !== 'releaseAll').length, 0)
})

test('blender_exec: an explicit selector that is not a Blender window is rejected before touching it', async () => {
  const t = makeTool()
  const seen = fakeBlender(t)
  await assert.rejects(
    () => t.call({ action: 'blender_exec', window_id: '0xaaaa00000001', script: 'print("burn")' }),
    error => error.code === 'WINDOW_NOT_FOUND' && /only targets "Blender" windows/.test(error.message) && /firefox/.test(error.message),
  )
  // Nothing was typed, focused or captured on Firefox.
  assert.equal(seen.payload, undefined)
  assert.equal(t.input.calls.filter(call => call[0] !== 'releaseAll').length, 0)
  assert.equal(t.hypr.state.windows.find(window => window.id === '0xaaaa00000001').focused, true)
  assert.equal(t.state.history[0].action, 'blender_exec')
  assert.equal(t.state.history[0].ok, false)
})
