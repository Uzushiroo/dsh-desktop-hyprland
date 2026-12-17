import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveConfig, DEFAULTS } from '../src/config.js'
import { createState, sessionKeyOf } from '../src/state.js'
import { findWindow, resolveWindow, selectorFromArgs, hasSelector, appKeyOf } from '../src/windows.js'
import { mapImagePoint, mapPoint, mapWindowPoint, geometryChanged, geometryOf, insideAnyMonitor } from '../src/geometry.js'
import { planLaunch, resolveOnPath, splitCommand } from '../src/launch.js'
import { validateArgs, ACTIONS, TOOL_NAME } from '../src/tool.js'
import { buildBlenderLoader, buildBlenderWrapper, buildBlenderPayload } from '../src/blender.js'
import { tempDir, makeFakeBin, makeFakeHypr, windowFixture } from './helpers.mjs'

test('config: defaults are safe (no terminals, per-app consent, blender approval)', () => {
  const config = resolveConfig({})
  assert.deepEqual(config.launchAllowlist, ['blender', 'firefox', 'gimp', 'krita', 'inkscape'])
  assert.equal(config.approval, 'mutations')
  assert.equal(config.appAccess, 'ask')
  assert.equal(config.blenderExec, 'ask')
  assert.equal(config.frameIntervalMs, 2000)
  assert.equal(config.actionDelayMs, 40)
  assert.equal(config.blenderTimeoutMs, 15000)
  assert.ok(!config.launchAllowlist.includes('foot'))
  assert.ok(!config.launchAllowlist.includes('kitty'))
})

test('config: bad values fall back per field and never go to the minimum', () => {
  const config = resolveConfig({
    frameIntervalMs: null,
    frameWidth: '',
    modelImageWidth: false,
    jpegQuality: [],
    actionDelayMs: -5,
    frameIntervalMs2: 1,
    approval: 'bogus',
    appAccess: 'open',
    blenderExec: 'maybe',
    launchAllowlist: ['Blender', 'foot', 'bad name', '/usr/bin/rm', 3],
  })
  assert.equal(config.frameIntervalMs, DEFAULTS.frameIntervalMs)
  assert.equal(config.frameWidth, DEFAULTS.frameWidth)
  assert.equal(config.modelImageWidth, DEFAULTS.modelImageWidth)
  assert.equal(config.jpegQuality, DEFAULTS.jpegQuality)
  assert.equal(config.actionDelayMs, 0)
  assert.equal(config.approval, 'mutations')
  assert.equal(config.appAccess, 'ask')
  assert.equal(config.blenderExec, 'ask')
  assert.deepEqual(config.launchAllowlist, ['blender', 'foot'])
})

test('config: numeric strings are accepted and clamped; Symbol does not throw', () => {
  const config = resolveConfig({
    frameIntervalMs: '1500',
    frameWidth: '99999',
    jpegQuality: 1,
    modelImageWidth: Symbol('x'),
    blenderClass: 42,
  })
  assert.equal(config.frameIntervalMs, 1500)
  assert.equal(config.frameWidth, 2560)
  assert.equal(config.jpegQuality, 2)
  assert.equal(config.modelImageWidth, DEFAULTS.modelImageWidth)
  assert.equal(config.blenderClass, DEFAULTS.blenderClass)
})

test('config: an explicit empty allowlist means no autonomous launch', () => {
  assert.deepEqual(resolveConfig({ launchAllowlist: [] }).launchAllowlist, [])
  assert.deepEqual(resolveConfig({ launchAllowlist: ['bad name'] }).launchAllowlist, [])
})

test('launch: only a bare allowlisted binary on PATH is autonomous', () => {
  const { dir, env } = makeFakeBin()
  const config = resolveConfig({})
  assert.ok(resolveOnPath('blender', env)?.startsWith(dir))
  // relative PATH entries are ignored (cwd is not a trusted search path)
  assert.equal(resolveOnPath('blender', { PATH: `relative-bin:${env.PATH}` }), resolveOnPath('blender', env))
  assert.equal(resolveOnPath('blender', { PATH: 'relative-bin' }), undefined)
  assert.equal(planLaunch('blender', config, { env }).autonomous, true)
  assert.equal(planLaunch('blender', config, { env }).executable, `${dir}/blender`)
  // arguments, paths and unknown binaries are never autonomous
  assert.equal(planLaunch('blender --python /tmp/x.py', config, { env }).autonomous, false)
  assert.equal(planLaunch('/usr/bin/blender', config, { env }).autonomous, false)
  assert.equal(planLaunch('/tmp/evil/blender', config, { env }).autonomous, false)
  assert.equal(planLaunch('firefox --new-window', config, { env }).autonomous, false)
  assert.equal(planLaunch('rm -rf /tmp/x', config, { env }).autonomous, false)
  assert.equal(planLaunch('unlisted', config, { env }).autonomous, false)
  // a bare allowlisted name that is not resolvable on PATH also asks
  assert.equal(planLaunch('blender', config, { env: { PATH: '/nonexistent' } }).autonomous, false)
  // shell syntax and empty commands are rejected
  assert.equal(planLaunch('blender; rm -rf /tmp/x', config, { env }).ok, false)
  assert.equal(planLaunch('blender $(id)', config, { env }).ok, false)
  assert.equal(planLaunch('   ', config, { env }).ok, false)
  assert.deepEqual(splitCommand('  blender   --python  x.py '), ['blender', '--python', 'x.py'])
})

test('windows: exact id, app class, title substring, ambiguity and misses', () => {
  const windows = [
    windowFixture({ id: '0xaaaa', app: 'firefox', title: 'Inbox — Firefox' }),
    windowFixture({ id: '0xbbbb', app: 'Blender', title: 'Blender — house.blend' }),
    windowFixture({ id: '0xcccc', app: 'foot', title: 'foot — shell' }),
    windowFixture({ id: '0xdddd', app: 'firefox', title: 'Docs — Firefox' }),
  ]
  assert.equal(findWindow(windows, { window_id: '0xBBBB' }).window.id, '0xbbbb')
  assert.equal(findWindow(windows, { app: 'blender' }).window.id, '0xbbbb')
  assert.equal(findWindow(windows, { app: 'firefox', title: 'docs' }).window.id, '0xdddd')
  const ambiguous = findWindow(windows, { app: 'firefox' })
  assert.equal(ambiguous.error, 'WINDOW_AMBIGUOUS')
  assert.equal(ambiguous.candidates.length, 2)
  assert.equal(findWindow(windows, { app: 'blender', title: 'house' }).window.id, '0xbbbb')
  assert.equal(findWindow(windows, { app: 'firefox', title: 'nomatch' }).error, 'WINDOW_NOT_FOUND')
  assert.equal(findWindow(windows, { window_id: '0xffff' }).error, 'WINDOW_NOT_FOUND')
  assert.equal(findWindow(windows, {}).window, undefined)
  assert.equal(appKeyOf({ app: '  Firefox ' }), 'firefox')
  const selector = selectorFromArgs({ window_id: '0x1', app: 'x', title: 'y', action: 'click' })
  assert.deepEqual(selector, { window_id: '0x1', app: 'x', title: 'y' })
  assert.equal(hasSelector({}), false)
  assert.equal(hasSelector(selector), true)
})

test('windows: resolveWindow never falls back to the active window', async () => {
  const hypr = makeFakeHypr()
  await assert.rejects(() => resolveWindow(hypr, { window_id: '0xdead' }), error => error.code === 'WINDOW_NOT_FOUND')
  await assert.rejects(() => resolveWindow(hypr, { app: 'blender', title: 'nomatch' }), error => error.code === 'WINDOW_NOT_FOUND')
  await assert.rejects(() => resolveWindow(hypr, { title: 'e' }), error => error.code === 'WINDOW_AMBIGUOUS')
  await assert.rejects(() => resolveWindow(hypr, {}, { required: true, action: 'close' }), error => error.code === 'TARGET_REQUIRED')
  assert.equal(await resolveWindow(hypr, {}), undefined)
  assert.equal((await resolveWindow(hypr, { app: 'Blender' })).id, '0xbbbb00000002')
})

test('geometry: image pixels map through the capture factor to logical screen pixels', () => {
  const capture = { x: 0, y: 0, width: 1920, height: 1080, imageWidth: 1568, imageHeight: 882 }
  const center = mapImagePoint(capture, 784, 441)
  assert.ok(Math.abs(center.x - 960) < 0.01)
  assert.ok(Math.abs(center.y - 540) < 0.01)
  // out-of-image coordinates are clamped to the image's last pixel (w-1/h-1),
  // never sent to the far edge or beyond the captured window
  const bottom = mapImagePoint(capture, -100, 9999)
  assert.equal(bottom.x, 0)
  assert.ok(Math.abs(bottom.y - (881 * (1080 / 882))) < 1e-9, String(bottom.y))
  // window capture offset and downscale
  const windowCapture = { x: 100, y: 50, width: 1200, height: 800, imageWidth: 1200, imageHeight: 800 }
  const inWindow = mapImagePoint(windowCapture, 600, 400)
  assert.equal(inWindow.x, 700)
  assert.equal(inWindow.y, 450)
  // window-local space
  const win = windowFixture({ x: 80, y: 30, width: 2400, height: 1350 })
  assert.deepEqual({ x: mapWindowPoint(win, 10, 20).x, y: mapWindowPoint(win, 10, 20).y }, { x: 90, y: 50 })
  assert.equal(mapWindowPoint(win, 99999, 99999).x, 2479)
  // screen space is validated against every monitor
  const monitors = [
    { name: 'left', x: -1920, y: 0, width: 1920, height: 1080 },
    { name: 'right', x: 0, y: 0, width: 1920, height: 1080 },
  ]
  assert.equal(insideAnyMonitor({ x: -10, y: 100 }, monitors), true)
  assert.equal(insideAnyMonitor({ x: 2000, y: 100 }, monitors), false)
  assert.equal(mapPoint('screen', { x: -10, y: 100 }, { monitors }).x, -10)
  assert.throws(() => mapPoint('screen', { x: 2000, y: 100 }, { monitors }), error => error.code === 'COORDINATES_OUT_OF_BOUNDS')
  assert.throws(() => mapPoint('image', { x: 1, y: 1 }, {}), error => error.code === 'CAPTURE_REQUIRED')
  assert.throws(() => mapPoint('window', { x: 1, y: 1 }, {}), error => error.code === 'TARGET_REQUIRED')
})

test('geometry: movement and resize are detected beyond one pixel', () => {
  const a = geometryOf(windowFixture({ x: 10, y: 20, width: 800, height: 600 }))
  assert.equal(geometryChanged(a, windowFixture({ x: 11, y: 20, width: 800, height: 600 })), false)
  assert.equal(geometryChanged(a, windowFixture({ x: 20, y: 20, width: 800, height: 600 })), true)
  assert.equal(geometryChanged(a, windowFixture({ x: 10, y: 20, width: 900, height: 600 })), true)
  assert.equal(geometryChanged(undefined, a), false)
})

test('state: captures are per session; history and pause are global and bounded', () => {
  const state = createState(resolveConfig({}), { version: '9.9.9' })
  assert.equal(state.version, '9.9.9')
  const a = state.session('session-a')
  const b = state.session('session-b')
  a.capture = { id: 'a' }
  assert.equal(b.capture, undefined)
  assert.equal(state.session('session-a').capture.id, 'a')
  for (let index = 0; index < 30; index += 1) state.note('click', `action ${index}`, index % 2 === 0)
  assert.equal(state.history.length, 12)
  assert.equal(state.history[0].detail, 'action 29')
  assert.equal(state.lastAction.detail, 'action 29')
  assert.equal(state.setPaused(true, 'panel'), true)
  assert.equal(state.paused, true)
  assert.equal(state.pausedBy, 'panel')
  assert.equal(state.pauseSignal.aborted, true)
  const firstSignal = state.pauseSignal
  assert.equal(state.setPaused(false, 'panel'), true)
  assert.equal(state.paused, false)
  assert.equal(state.pausedBy, null)
  assert.notEqual(state.pauseSignal, firstSignal)
  assert.equal(state.pauseSignal.aborted, false)
  assert.equal(sessionKeyOf({ agent: { id: 'agent-1', session: { id: 'sess-x' } } }), 'agent-1')
  assert.equal(sessionKeyOf({ agent: { session: { id: 'sess-x' } } }), 'sess-x')
  assert.equal(sessionKeyOf({ sessionId: 'legacy' }), 'legacy')
  assert.equal(sessionKeyOf({}), 'default')
})

test('args: strict validation catches the 1.0 selectors and unsafe shapes', () => {
  assert.equal(TOOL_NAME, 'desktop')
  assert.equal(ACTIONS.length, 19)
  assert.equal(validateArgs({ action: 'click', x: 10, y: 20 }).space, 'image')
  assert.equal(validateArgs({ action: 'click', x: 10, y: 20, space: 'window' }).space, 'window')
  const cases = [
    [{ action: 'close', window_id: 2 }, 'INVALID_ARGS'],
    [{ action: 'close', app: 'blender', window_id: '0x1' }, 'INVALID_ARGS'],
    [{ action: 'close' }, 'TARGET_REQUIRED'],
    [{ action: 'focus' }, 'TARGET_REQUIRED'],
    [{ action: 'click', x: 1, y: 2, app: 'x', space: 'screen', extra: 1 }, 'INVALID_ARGS'],
    [{ action: 'click', x: 1 }, 'INVALID_ARGS'],
    [{ action: 'click', x: 1, y: 2, count: 2, hold_ms: 10 }, 'INVALID_ARGS'],
    [{ action: 'click', x: 1, y: 2, count: 9 }, 'INVALID_ARGS'],
    [{ action: 'scroll', dy: 0 }, 'INVALID_ARGS'],
    [{ action: 'scroll', x: 1, dy: 2 }, 'INVALID_ARGS'],
    [{ action: 'workspaces', app: 'blender' }, 'INVALID_ARGS'],
    [{ action: 'workspaces', app: 'blender', workspace: 0 }, 'INVALID_ARGS'],
    [{ action: 'clipboard', text: 'x' }, 'INVALID_ARGS'],
    [{ action: 'clipboard', clipboard_action: 'write' }, 'INVALID_ARGS'],
    [{ action: 'type' }, 'INVALID_ARGS'],
    [{ action: 'type', text: '' }, 'INVALID_ARGS'],
    [{ action: 'hotkey', keys: ['ctrl'] }, 'INVALID_ARGS'],
    [{ action: 'key', key: 'x', event: 'tap' }, 'INVALID_ARGS'],
    [{ action: 'wait', ms: 10001 }, 'INVALID_ARGS'],
    [{ action: 'nope' }, 'UNKNOWN_ACTION'],
    [{ action: 'status', window_id: '0x1' }, 'INVALID_ARGS'],
    [null, 'INVALID_ARGS'],
  ]
  for (const [args, code] of cases) {
    assert.throws(() => validateArgs(args), error => error.code === code, `expected ${code} for ${JSON.stringify(args)}`)
  }
  const args = validateArgs({ action: 'workspaces', app: 'Blender', workspace: 3 })
  assert.equal(args.workspace, 3)
  assert.equal(args.app, 'Blender')
})

test('blender: wrapper embeds the script and result path safely and writes JSON', () => {
  const wrapper = buildBlenderWrapper('x = "ñ"\nprint(x)', '/tmp/result.json')
  assert.match(wrapper, /redirect_stdout/)
  // The result file is created 0600 in one os.open call (no 0644 window) and
  // written through fdopen; there is no separate path-based chmod afterwards.
  assert.ok(wrapper.includes('os.open("/tmp/result.json", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)'))
  assert.match(wrapper, /os\.fchmod\(_dsh_fd, 0o600\)/)
  assert.match(wrapper, /os\.fdopen\(_dsh_fd, "w", encoding="utf-8"\)/)
  assert.equal(wrapper.includes('os.chmod('), false)
  assert.match(wrapper, /exec\("x = \\"ñ\\"\\nprint\(x\)", globals\(\)\)/)
  const payload = buildBlenderPayload('x = 1', '/tmp/result.json')
  assert.match(payload, /^exec\("/)
  const suffix = ', {"__name__": "__main__"})'
  assert.ok(payload.endsWith(suffix))
  // round-trip the JSON string: it must be valid Python string content
  const inner = JSON.parse(payload.slice('exec('.length, payload.length - suffix.length))
  assert.equal(inner, buildBlenderWrapper('x = 1', '/tmp/result.json'))
  // the wrapper must not contain a raw newline inside the outer exec string
  assert.equal(wrapper.includes('\n'), true)
  assert.equal(payload.includes('\n'), false)
  // The file-based loader is short, contains no script text, and reads the
  // wrapper with an explicit encoding.
  const loader = buildBlenderLoader('/tmp/wrapper.py')
  assert.match(loader, /^exec\(compile\(open\("\/tmp\/wrapper\.py",encoding="utf-8"\)\.read\(\),\(?"b"/)
  assert.ok(loader.length < 160)
  assert.ok(!loader.includes('x = 1'))
})
