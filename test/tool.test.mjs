import test from 'node:test'
import assert from 'node:assert/strict'
import { makeExec, makeFakeHypr, makeTool, windowFixture } from './helpers.mjs'
import { CLOSE_WAIT_MS } from '../src/tool.js'

const FIREFOX = '0xaaaa00000001'
const BLENDER = '0xbbbb00000002'
const FOOT = '0xcccc00000003'

test('tool: status, windows and apps are reads and never consume or require a capture', async () => {
  const t = makeTool()
  const status = await t.call({ action: 'status' })
  assert.match(status.text, /plugin: dsh-desktop-hyprland test-version/)
  assert.match(status.text, /paused: false/)
  assert.match(status.text, /active window: firefox/)
  assert.match(status.text, /appAccess=autonomous/)
  assert.match(status.text, /capture: none/)
  assert.equal(t.state.history[0].action, 'status')

  const windows = await t.call({ action: 'windows' })
  assert.match(windows.text, /3 window\(s\)/)
  assert.match(windows.text, /\* 0xaaaa00000001 firefox/)
  assert.match(windows.text, /0xbbbb00000002 Blender/)
  const filtered = await t.call({ action: 'windows', app: 'blender' })
  assert.match(filtered.text, /1 window\(s\) matching app="blender"/)
  assert.match(filtered.text, /Blender/)
  const none = await t.call({ action: 'windows', app: 'nope' })
  assert.match(none.text, /no mapped windows match/)
  const byTitle = await t.call({ action: 'windows', title: 'scene' })
  assert.match(byTitle.text, /Blender/)

  const apps = await t.call({ action: 'apps' })
  assert.match(apps.text, /3 application\(s\)/)
  assert.match(apps.text, /\* firefox \[firefox\] windows=1/)
  assert.match(apps.text, /Blender \[blender\] windows=1/)
  assert.match(apps.text, /foot \[foot\] windows=1/)
})

test('tool: screenshot stores a per-session capture, attaches content and reports dimensions', async () => {
  const t = makeTool()
  const result = await t.call({ action: 'screenshot' })
  assert.match(result.text, /Screenshot: screen "eDP-1"/)
  assert.match(result.text, /logical region \(0,0\) 1920x1080; image 1568x882/)
  assert.match(result.text, /Active window: firefox/)
  assert.equal(result.image.width, 1568)
  assert.equal(result.image.height, 882)
  assert.equal(result.image.mediaType, 'image/jpeg')
  const content = t.tool.projectContent(t.exec, { isError: false })
  assert.equal(content.length, 2)
  assert.equal(content[1].type, 'image')
  assert.equal(t.tool.projectContent(t.exec, { isError: false }), undefined)
  const capture = t.state.session('session-1').capture
  assert.equal(capture.kind, 'screen')
  assert.equal(capture.imageWidth, 1568)
  assert.equal(capture.consumed, false)
  assert.equal(capture.activeId, FIREFOX)
  assert.equal(t.state.lastCapture.kind, 'screen')
  assert.equal(t.state.history[0].action, 'screenshot')
  assert.equal(t.state.history[0].detail, 'screen')
})

test('tool: default space is image; click maps through the capture factor and consumes the capture', async () => {
  const t = makeTool()
  await t.call({ action: 'screenshot' })
  const result = await t.call({ action: 'click', x: 784, y: 441 })
  assert.match(result.text, /clicked left x1 at logical \(960, 540\) on firefox/)
  const click = t.input.calls.find(call => call[0] === 'click')[1]
  assert.equal(click.x, 960)
  assert.equal(click.y, 540)
  assert.equal(click.button, 'left')
  assert.equal(click.count, 1)
  assert.equal(click.holdMs, 0)
  assert.equal(t.state.session('session-1').capture.consumed, true)
  await assert.rejects(() => t.call({ action: 'click', x: 10, y: 10 }), error => error.code === 'CAPTURE_REQUIRED')
  assert.equal(t.input.calls.filter(call => call[0] === 'click').length, 1)
})

test('tool: click options (button, count, hold_ms, screen space) and out-of-bounds validation', async () => {
  const t = makeTool()
  await t.call({ action: 'screenshot' })
  await t.call({ action: 'click', x: 100, y: 100, button: 'right', count: 2, space: 'screen' })
  let click = t.input.calls.filter(call => call[0] === 'click').at(-1)[1]
  assert.equal(click.x, 100)
  assert.equal(click.y, 100)
  assert.equal(click.button, 'right')
  assert.equal(click.count, 2)

  await t.call({ action: 'screenshot' })
  // Second monitor (1920..3840) while still inside the active window (80..2480).
  await t.call({ action: 'click', x: 2000, y: 500, space: 'screen' })
  click = t.input.calls.filter(call => call[0] === 'click').at(-1)[1]
  assert.equal(click.x, 2000)
  assert.equal(click.y, 500)

  await t.call({ action: 'screenshot' })
  await assert.rejects(() => t.call({ action: 'click', x: 5000, y: 100, space: 'screen' }), error => error.code === 'COORDINATES_OUT_OF_BOUNDS')
  // the failed mapping did not consume the capture
  assert.equal(t.state.session('session-1').capture.consumed, false)

  await t.call({ action: 'click', x: 784, y: 441, hold_ms: 120 })
  click = t.input.calls.filter(call => call[0] === 'click').at(-1)[1]
  assert.equal(click.holdMs, 120)
  assert.equal(click.count, 1)
})

test('tool: explicit target must match the screenshot; stale captures fail before stealing focus', async () => {
  const t = makeTool()
  // Screenshot Blender by target: focuses it and captures its window.
  const shot = await t.call({ action: 'screenshot', window_id: BLENDER })
  assert.match(shot.text, /Screenshot of window Blender "Blender — scene\.blend"/)
  assert.match(shot.text, /image 1200x800/)
  assert.equal(t.hypr.state.windows.find(window => window.focused).id, BLENDER)
  await t.call({ action: 'click', window_id: BLENDER, x: 600, y: 400 })
  let click = t.input.calls.filter(call => call[0] === 'click').at(-1)[1]
  assert.equal(click.x, 700)
  assert.equal(click.y, 450)

  // A capture of Blender cannot be used against foot; focus must not move.
  await t.call({ action: 'screenshot', window_id: BLENDER })
  await assert.rejects(
    () => t.call({ action: 'click', window_id: FOOT, x: 100, y: 100, space: 'screen' }),
    error => error.code === 'CAPTURE_STALE',
  )
  assert.equal(t.hypr.state.windows.find(window => window.focused).id, BLENDER)

  // A screen capture of firefox cannot be used against Blender.
  await t.call({ action: 'screenshot', window_id: FIREFOX })
  await assert.rejects(
    () => t.call({ action: 'click', window_id: BLENDER, x: 100, y: 100, space: 'screen' }),
    error => error.code === 'CAPTURE_STALE',
  )
  assert.equal(t.hypr.state.windows.find(window => window.focused).id, FIREFOX)

  // window-local space works with a matching capture.
  await t.call({ action: 'screenshot', window_id: BLENDER })
  await t.call({ action: 'click', window_id: BLENDER, x: 10, y: 20, space: 'window' })
  click = t.input.calls.filter(call => call[0] === 'click').at(-1)[1]
  assert.equal(click.x, 110)
  assert.equal(click.y, 70)
})

test('tool: foreground or geometry changes invalidate the screenshot instead of hitting the wrong app', async () => {
  const t = makeTool()
  await t.call({ action: 'screenshot' })
  await t.hypr.focusWindow(FOOT)
  await assert.rejects(() => t.call({ action: 'click', x: 10, y: 10 }), error => error.code === 'FOREGROUND_CHANGED')
  assert.equal(t.state.session('session-1').capture.consumed, false)
  await t.hypr.focusWindow(FIREFOX)
  const firefoxWindow = t.hypr.state.windows.find(window => window.id === FIREFOX)
  firefoxWindow.x += 50
  await assert.rejects(() => t.call({ action: 'click', x: 10, y: 10 }), error => error.code === 'WINDOW_CHANGED')
  firefoxWindow.x -= 50
  await t.call({ action: 'click', x: 784, y: 441 })
  assert.equal(t.input.calls.filter(call => call[0] === 'click').length, 1)

  // window capture: focus change and geometry change are caught too
  await t.call({ action: 'screenshot', window_id: BLENDER })
  const blenderWindow = t.hypr.state.windows.find(window => window.id === BLENDER)
  blenderWindow.width += 100
  await assert.rejects(() => t.call({ action: 'click', x: 10, y: 10 }), error => error.code === 'WINDOW_CHANGED')
  blenderWindow.width -= 100
  await t.hypr.focusWindow(FOOT)
  await assert.rejects(() => t.call({ action: 'click', x: 10, y: 10 }), error => error.code === 'FOREGROUND_CHANGED')
})

test('tool: hover, drag and scroll map coordinates and consume the capture', async () => {
  const t = makeTool()
  await t.call({ action: 'screenshot' })
  await t.call({ action: 'move', x: 100, y: 100 })
  const move = t.input.calls.find(call => call[0] === 'moveMouse')
  assert.ok(Math.abs(move[1] - 122.449) < 0.01)
  assert.ok(Math.abs(move[2] - 122.449) < 0.01)
  assert.equal(t.state.session('session-1').capture.consumed, true)

  await t.call({ action: 'screenshot' })
  await t.call({ action: 'drag', from_x: 100, from_y: 100, to_x: 200, to_y: 150, button: 'left', duration_ms: 500 })
  const drag = t.input.calls.find(call => call[0] === 'drag')[1]
  assert.ok(Math.abs(drag.fromX - 122.449) < 0.01)
  assert.ok(Math.abs(drag.toX - 244.898) < 0.01)
  assert.equal(drag.durationMs, 500)
  assert.equal(drag.button, 'left')

  await t.call({ action: 'screenshot' })
  await t.call({ action: 'scroll', x: 784, y: 441, dy: 3 })
  let scroll = t.input.calls.filter(call => call[0] === 'scroll').at(-1)[1]
  assert.equal(scroll.x, 960)
  assert.equal(scroll.y, 540)
  assert.equal(scroll.dy, 3)
  assert.equal(scroll.dx, 0)

  await t.call({ action: 'screenshot' })
  t.hypr.state.cursor = { x: 960, y: 540 }
  await t.call({ action: 'scroll', dy: -2 })
  scroll = t.input.calls.filter(call => call[0] === 'scroll').at(-1)[1]
  assert.equal(scroll.x, undefined)
  assert.equal(scroll.y, undefined)
  assert.equal(scroll.dy, -2)

  await t.call({ action: 'screenshot' })
  await assert.rejects(() => t.call({ action: 'scroll', x: 5000, y: 10, dy: 1, space: 'screen' }), error => error.code === 'COORDINATES_OUT_OF_BOUNDS')
  // mapping failed before dispatch; the capture is still fresh for a retry
  await t.call({ action: 'scroll', x: 100, y: 100, dy: 1, space: 'screen' })
})

test('tool: type requires a fresh capture unless a target is named; sensitive text never reaches history', async () => {
  const t = makeTool()
  await assert.rejects(() => t.call({ action: 'type', text: 'secret' }), error => error.code === 'CAPTURE_REQUIRED')
  await t.call({ action: 'screenshot' })
  const typed = await t.call({ action: 'type', text: 'hola ñandú' })
  assert.match(typed.text, /typed 10 chars to firefox/)
  assert.equal(t.input.calls.find(call => call[0] === 'typeText')[1], 'hola ñandú')
  assert.equal(t.state.session('session-1').capture.consumed, true)
  assert.equal(t.state.history[0].detail, 'text 10 chars')
  assert.ok(!JSON.stringify(t.state.history).includes('ñandú'))

  await t.call({ action: 'screenshot' })
  await t.call({ action: 'type', text: 'ok', submit: true })
  const kinds = t.input.calls.map(call => call[0])
  assert.equal(kinds.filter(kind => kind === 'typeText').at(-1), 'typeText')
  assert.equal(t.input.calls.filter(call => call[0] === 'keyEvent').at(-1)[1], 'Return')
  assert.equal(t.state.history[0].detail, 'text 2 chars + Return')

  // explicit target: no screenshot required, target is focused and verified
  const fresh = makeTool()
  const explicit = await fresh.call({ action: 'type', window_id: BLENDER, text: 'x' })
  assert.match(explicit.text, /to Blender "Blender — scene\.blend"/)
  assert.equal(fresh.hypr.state.windows.find(window => window.focused).id, BLENDER)
  assert.equal(fresh.input.calls.find(call => call[0] === 'typeText')[1], 'x')
})

test('tool: key press/down/up and hotkey use the target and consume the capture', async () => {
  const t = makeTool()
  await assert.rejects(() => t.call({ action: 'key', key: 'Return' }), error => error.code === 'CAPTURE_REQUIRED')
  await t.call({ action: 'screenshot' })
  await t.call({ action: 'key', key: 'Return' })
  assert.deepEqual(t.input.calls.filter(call => call[0] === 'keyEvent').at(-1).slice(1, 3), ['Return', 'press'])
  assert.equal(t.state.session('session-1').capture.consumed, true)

  await t.call({ action: 'screenshot' })
  await t.call({ action: 'key', key: 'a', event: 'down' })
  assert.deepEqual(t.input.calls.filter(call => call[0] === 'keyEvent').at(-1).slice(1, 3), ['a', 'down'])
  await t.call({ action: 'screenshot' })
  await t.call({ action: 'key', key: 'a', event: 'up' })
  assert.deepEqual(t.input.calls.filter(call => call[0] === 'keyEvent').at(-1).slice(1, 3), ['a', 'up'])

  await t.call({ action: 'screenshot' })
  await t.call({ action: 'hotkey', keys: ['shift', 'F4'] })
  assert.deepEqual(t.input.calls.find(call => call[0] === 'hotkey')[1], ['shift', 'F4'])
  assert.equal(t.state.history[0].detail, 'shift+F4')

  const fresh = makeTool()
  await fresh.call({ action: 'hotkey', window_id: BLENDER, keys: ['ctrl', 'v'] })
  assert.equal(fresh.hypr.state.windows.find(window => window.focused).id, BLENDER)
  assert.deepEqual(fresh.input.calls.find(call => call[0] === 'hotkey')[1], ['ctrl', 'v'])
})

test('tool: focus requires a target, confirms it and consumes the capture', async () => {
  const t = makeTool()
  await t.call({ action: 'screenshot' })
  await assert.rejects(() => t.call({ action: 'focus' }), error => error.code === 'TARGET_REQUIRED')
  const result = await t.call({ action: 'focus', app: 'Blender' })
  assert.match(result.text, /focus: Blender "Blender — scene\.blend"/)
  assert.match(result.text, /confirmed active/)
  assert.equal(t.hypr.state.windows.find(window => window.focused).id, BLENDER)
  assert.equal(t.state.session('session-1').capture.consumed, true)
  await assert.rejects(() => t.call({ action: 'focus', app: 'nope' }), error => error.code === 'WINDOW_NOT_FOUND')
  assert.equal(t.hypr.state.windows.find(window => window.focused).id, BLENDER)
})

test('tool: close with an invalid selector never closes the active window', async () => {
  const t = makeTool()
  await assert.rejects(() => t.call({ action: 'close' }), error => error.code === 'TARGET_REQUIRED')
  await assert.rejects(() => t.call({ action: 'close', window_id: '0xdead' }), error => error.code === 'WINDOW_NOT_FOUND')
  await assert.rejects(() => t.call({ action: 'close', window_id: 2 }), error => error.code === 'INVALID_ARGS')
  await assert.rejects(() => t.call({ action: 'close', window_id: '0xaaaa', app: 'firefox' }), error => error.code === 'INVALID_ARGS')
  assert.equal(t.hypr.state.windows.length, 3)
  assert.equal(t.hypr.state.windows.find(window => window.focused).id, FIREFOX)
  assert.equal(t.hypr.state.calls.filter(call => call[0] === 'close').length, 0)
})

test('tool: close focuses the target, verifies it is gone and restores the previous focus', async () => {
  const t = makeTool()
  const result = await t.call({ action: 'close', app: 'Blender' })
  assert.match(result.text, /closed Blender "Blender — scene\.blend"/)
  assert.match(result.text, /focus restored to firefox/)
  assert.equal(t.hypr.state.windows.length, 2)
  assert.equal(t.hypr.state.windows.find(window => window.focused).id, FIREFOX)
  const calls = t.hypr.state.calls.map(call => call[0])
  assert.equal(calls.filter(kind => kind === 'focus').length >= 2, true)
  assert.equal(calls.includes('close'), true)

  // closing the active window itself
  await t.call({ action: 'focus', app: 'foot' })
  const active = await t.call({ action: 'close', window_id: FOOT })
  assert.match(active.text, /closed foot/)
  assert.equal(t.hypr.state.windows.length, 1)
  assert.equal(t.hypr.state.windows[0].id, FIREFOX)
})

test('tool: close waits CLOSE_WAIT_MS (700 ms) at most and fails CLOSE_FAILED when the window stays open', async () => {
  assert.equal(CLOSE_WAIT_MS, 700)
  const base = makeFakeHypr()
  const seen = {}
  const stuck = {
    ...base,
    waitForGone: async (id, options = {}) => {
      seen.id = id
      seen.timeoutMs = options.timeoutMs
      return false
    },
  }
  const t = makeTool({ hypr: stuck, config: { actionDelayMs: 0 } })
  await assert.rejects(
    () => t.call({ action: 'close', app: 'Blender' }),
    error => error.code === 'CLOSE_FAILED' && /still open after 700 ms/.test(error.message) && /asking to save/.test(error.message),
  )
  assert.equal(seen.id, BLENDER)
  assert.equal(seen.timeoutMs, 700)
  assert.equal(t.state.history[0].ok, false)

  // A window that closes normally resolves as soon as it disappears: the full
  // wait budget is only for the failure path.
  const quick = makeFakeHypr()
  quick.waitForGone = async () => {
    await new Promise(resolve => setTimeout(resolve, 30))
    return true
  }
  const fast = makeTool({ hypr: quick, config: { actionDelayMs: 0 } })
  const started = Date.now()
  const closed = await fast.call({ action: 'close', app: 'Blender' })
  const elapsed = Date.now() - started
  assert.match(closed.text, /closed Blender/)
  assert.ok(elapsed < 500, `close took ${elapsed} ms; it should not sleep the full ${CLOSE_WAIT_MS} ms budget`)
})

test('tool: launch runs allowlisted bare commands autonomously and reports paths; bad commands are rejected', async () => {
  const t = makeTool()
  await t.call({ action: 'screenshot' })
  const result = await t.call({ action: 'launch', command: 'blender' })
  assert.match(result.text, /launched: blender/)
  assert.equal(t.hypr.state.launched.length, 1)
  assert.ok(t.hypr.state.launched[0].endsWith('/blender'))
  assert.equal(t.state.session('session-1').capture.consumed, true)
  assert.equal(t.state.history[0].detail, 'blender')

  const withArgs = await t.call({ action: 'launch', command: 'blender --python /tmp/x.py' })
  assert.match(withArgs.text, /launched: blender --python \/tmp\/x\.py \(explicitly approved\)/)
  assert.equal(t.hypr.state.launched.at(-1), 'blender --python /tmp/x.py')

  const firefox = await t.call({ action: 'launch', command: 'firefox --new-window' })
  assert.match(firefox.text, /firefox --new-window/)
  await assert.rejects(() => t.call({ action: 'launch', command: 'blender; rm -rf /tmp/x' }), error => error.code === 'INVALID_ARGS')
  await assert.rejects(() => t.call({ action: 'launch', command: 'blender $(id)' }), error => error.code === 'INVALID_ARGS')
  await assert.rejects(() => t.call({ action: 'launch', command: '' }), error => error.code === 'INVALID_ARGS')
})

test('tool: workspaces list, switch and move with focus restoration', async () => {
  const t = makeTool()
  const list = await t.call({ action: 'workspaces' })
  assert.match(list.text, /2 workspace\(s\)/)
  assert.match(list.text, /\* ws 1/)

  await t.call({ action: 'screenshot' })
  const switched = await t.call({ action: 'workspaces', workspace: 2 })
  assert.match(switched.text, /workspace 2 \(confirmed active\)/)
  assert.equal(t.hypr.state.activeWorkspaceId, 2)
  assert.equal(t.hypr.state.windows.find(window => window.focused).id, BLENDER)
  assert.equal(t.state.session('session-1').capture.consumed, true)

  const fresh = makeTool()
  const moved = await fresh.call({ action: 'workspaces', window_id: FOOT, workspace: 2 })
  assert.match(moved.text, /moved foot "foot — shell" \[0xcccc00000003\] to workspace 2/)
  assert.match(moved.text, /focus restored to firefox/)
  assert.equal(fresh.hypr.state.windows.find(window => window.id === FOOT).workspace, 2)
  assert.equal(fresh.hypr.state.windows.find(window => window.focused).id, FIREFOX)
  await assert.rejects(() => fresh.call({ action: 'workspaces', app: 'nope', workspace: 2 }), error => error.code === 'WINDOW_NOT_FOUND')
})

test('tool: clipboard read/write never leaks text and does not consume a capture', async () => {
  const t = makeTool()
  const read = await t.call({ action: 'clipboard' })
  assert.equal(read.text, 'clipboard text')
  const write = await t.call({ action: 'clipboard', clipboard_action: 'write', text: 'secreto' })
  assert.match(write.text, /clipboard written \(7 chars\)/)
  assert.equal(t.input.calls.find(call => call[0] === 'clipboardWrite')[1], 'secreto')
  assert.equal(t.state.history[0].detail, 'write 7 chars')
  assert.ok(!JSON.stringify(t.state.history).includes('secreto'))
  await t.call({ action: 'screenshot' })
  await t.call({ action: 'clipboard' })
  await t.call({ action: 'click', x: 784, y: 441 })
  assert.equal(t.input.calls.filter(call => call[0] === 'click').length, 1)
})

test('tool: wait and release_all work and do not consume captures', async () => {
  const t = makeTool()
  await t.call({ action: 'screenshot' })
  const waited = await t.call({ action: 'wait', ms: 5 })
  assert.match(waited.text, /waited 5 ms/)
  t.input.releaseAll = async options => {
    t.input.calls.push(['releaseAll', options])
    return { released: ['button:left'], error: undefined }
  }
  const released = await t.call({ action: 'release_all' })
  assert.match(released.text, /released: button:left/)
  await t.call({ action: 'click', x: 784, y: 441 })
  assert.equal(t.input.calls.filter(call => call[0] === 'click').length, 1)
})

test('tool: captures are isolated per session', async () => {
  const t = makeTool()
  const a = makeExec('session-a')
  const b = makeExec('session-b')
  await t.call({ action: 'screenshot' }, a)
  await assert.rejects(() => t.call({ action: 'click', x: 10, y: 10 }, b), error => error.code === 'CAPTURE_REQUIRED')
  await t.call({ action: 'screenshot' }, b)
  await t.call({ action: 'click', x: 784, y: 441 }, b)
  await t.call({ action: 'click', x: 784, y: 441 }, a)
  assert.equal(t.input.calls.filter(call => call[0] === 'click').length, 2)
})

test('tool: pause blocks actions (status still works), abort reports ABORTED and releases inputs', async () => {
  const t = makeTool()
  await t.call({ action: 'screenshot' })
  t.state.setPaused(true, 'panel')
  const status = await t.call({ action: 'status' })
  assert.match(status.text, /paused: true \(by panel\)/)
  await assert.rejects(() => t.call({ action: 'click', x: 784, y: 441 }), error => error.code === 'PAUSED')
  assert.equal(t.input.calls.filter(call => call[0] === 'click').length, 0)
  assert.equal(t.state.history[0].ok, false)
  t.state.setPaused(false, 'panel')
  await t.call({ action: 'click', x: 784, y: 441 })

  const fresh = makeTool()
  await fresh.call({ action: 'screenshot' })
  const controller = new AbortController()
  controller.abort()
  const abortedExec = { ...fresh.exec, signal: controller.signal }
  await assert.rejects(() => fresh.call({ action: 'click', x: 784, y: 441 }, abortedExec), error => error.code === 'ABORTED')
  assert.equal(fresh.input.calls.filter(call => call[0] === 'releaseAll').length, 1)
  assert.equal(fresh.input.calls.filter(call => call[0] === 'click').length, 0)
  assert.equal(fresh.state.history[0].ok, false)
  // the capture is not consumed by an aborted call
  assert.equal(fresh.state.session('session-1').capture.consumed, false)
})

test('tool: a model without image input fails screenshots with a clear code', async () => {
  const t = makeTool({
    llm: {
      async resolveModelInfo() {
        return { inputModalities: ['text'] }
      },
    },
  })
  await assert.rejects(() => t.call({ action: 'screenshot' }), error => error.code === 'MODEL_DOES_NOT_SUPPORT_IMAGES')
  assert.equal(t.state.history[0].ok, false)
  assert.match(t.state.history[0].detail, /does not accept images/)

  const imageModel = makeTool({
    llm: {
      async resolveModelInfo() {
        return { inputModalities: ['text', 'image'] }
      },
    },
  })
  const shot = await imageModel.call({ action: 'screenshot' })
  assert.equal(shot.image.width, 1568)
})

test('tool: invalid arguments and unknown actions are recorded in history but never reach the desktop', async () => {
  const t = makeTool()
  await assert.rejects(() => t.call({ action: 'close', window_id: 7 }), error => error.code === 'INVALID_ARGS')
  assert.equal(t.state.history[0].action, 'close')
  assert.equal(t.state.history[0].ok, false)
  await assert.rejects(() => t.call({ action: 'explode' }), error => error.code === 'UNKNOWN_ACTION')
  assert.equal(t.state.history[0].action, 'explode')
  assert.equal(t.input.calls.length, 0)
  assert.equal(t.hypr.state.calls.length, 0)
})

test('tool: multiple Blender windows need an explicit id for blender_exec', async () => {
  const secondBlender = windowFixture({ id: '0xdddd00000004', app: 'Blender', title: 'Blender — other.blend', workspace: 1, x: 0, y: 0, width: 900, height: 700, pid: 4004 })
  const hypr = makeFakeHypr()
  hypr.state.windows.push(secondBlender)
  const t = makeTool({ hypr })
  await assert.rejects(() => t.call({ action: 'blender_exec', script: 'x = 1' }), error => error.code === 'WINDOW_AMBIGUOUS')
})

test('tool: pointer actions must land inside the target window (consent containment)', async () => {
  const t = makeTool()
  await t.call({ action: 'screenshot' })
  // Image (10,10) maps to logical (12,12), above/left of the active firefox
  // window at (80,30): that click could reach another app, so it is rejected
  // before consuming the capture or injecting input.
  await assert.rejects(() => t.call({ action: 'click', x: 10, y: 10 }), error => error.code === 'COORDINATES_OUTSIDE_TARGET')
  assert.equal(t.state.session('session-1').capture.consumed, false)
  assert.equal(t.input.calls.filter(call => call[0] === 'click').length, 0)
  // Screen coordinates also cannot reach a window the user did not consent to.
  await assert.rejects(() => t.call({ action: 'click', x: 3000, y: 500, space: 'screen' }), error => error.code === 'COORDINATES_OUTSIDE_TARGET')
  await assert.rejects(() => t.call({ action: 'move', x: 10, y: 10, space: 'screen' }), error => error.code === 'COORDINATES_OUTSIDE_TARGET')
  await assert.rejects(() => t.call({ action: 'drag', from_x: 784, from_y: 441, to_x: 10, to_y: 10, space: 'screen' }), error => error.code === 'COORDINATES_OUTSIDE_TARGET')
  // Wheel without coordinates checks the current pointer position too.
  t.hypr.state.cursor = { x: 10, y: 10 }
  await assert.rejects(() => t.call({ action: 'scroll', dy: 1 }), error => error.code === 'COORDINATES_OUTSIDE_TARGET')
  // The capture is still fresh; an inside click works.
  await t.call({ action: 'click', x: 784, y: 441 })
  assert.equal(t.input.calls.filter(call => call[0] === 'click').length, 1)
})

test('tool: a screen capture without monitors fails instead of inventing a logical region', async () => {
  const t = makeTool({ hypr: makeFakeHypr({ monitors: [] }) })
  await assert.rejects(() => t.call({ action: 'screenshot' }), error => error.code === 'SCREENSHOT_FAILED' && /no active monitors/.test(error.message))
  assert.equal(t.state.history[0].ok, false)
})

test('tool: unexpected backend failures are wrapped as INTERNAL_ERROR', async () => {
  const base = makeFakeHypr()
  const broken = { ...base, listWindows: async () => { throw new Error('hyprctl exploded') } }
  const t = makeTool({ hypr: broken })
  await assert.rejects(() => t.call({ action: 'windows' }), error => error.code === 'INTERNAL_ERROR' && /hyprctl exploded/.test(error.message))
  assert.equal(t.state.history[0].ok, false)
  assert.match(t.state.history[0].detail, /INTERNAL_ERROR/)
})

test('tool: a missing system binary surfaces a plugin code, not raw ENOENT', async () => {
  const t = makeTool()
  t.capture.captureScreen = async () => {
    throw Object.assign(new Error('grim is not installed or not on PATH'), { code: 'ENOENT' })
  }
  await assert.rejects(() => t.call({ action: 'screenshot' }), error => error.code === 'SCREENSHOT_FAILED' && /grim is not installed/.test(error.message))

  // Other errno codes are mapped too (EACCES: present but not executable).
  const t3 = makeTool()
  t3.capture.captureScreen = async () => {
    throw Object.assign(new Error('spawn grim EACCES'), { code: 'EACCES' })
  }
  await assert.rejects(() => t3.call({ action: 'screenshot' }), error => error.code === 'SCREENSHOT_FAILED' && /system call failed \(EACCES\)/.test(error.message))

  const base = makeFakeHypr()
  const broken = { ...base, listWindows: async () => { throw Object.assign(new Error('hyprctl is not installed or not on PATH'), { code: 'ENOENT' }) } }
  const t2 = makeTool({ hypr: broken })
  await assert.rejects(() => t2.call({ action: 'windows' }), error => error.code === 'INTERNAL_ERROR' && /hyprctl is not installed/.test(error.message))
})
