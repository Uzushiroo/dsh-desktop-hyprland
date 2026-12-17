import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { chmodSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  BUTTON_CODES,
  KEYCODES,
  SETUP_HINT,
  checkUinputAccess,
  createInput,
  keycodeOf,
  keysymOf,
  normalizeKeyName,
  uinputAvailable,
} from '../src/input.js'
import { resolveConfig } from '../src/config.js'
import { makeFakeBin, makeFakeUinput, tempDir } from './helpers.mjs'

function setupInput(options = {}) {
  const dir = tempDir('dsh-desktop-input-')
  const { env } = makeFakeBin()
  const uinputPath = options.uinputPath ?? makeFakeUinput(dir)
  const socketPath = options.socketPath ?? join(dir, 'daemon.sock')
  if (options.withSocket !== false) writeFileSync(socketPath, '')
  const calls = []
  let cursorPos = { ...(options.cursor ?? { x: 0, y: 0 }) }
  let moveCount = 0
  let failMoveAfter = Infinity
  let luaError = false
  let wtypeError = false
  let ydotoolError = false
  let ydotoolFail
  let debugError = false
  const execute = async (file, args, execOptions = {}) => {
    calls.push({ file, args: [...args], options: execOptions })
    if (file === 'hyprctl' && args[0] === 'dispatch') {
      const expression = args[1] ?? ''
      if (expression.startsWith('hl.dsp.cursor.move')) {
        if (luaError) return 'error: unknown dispatcher'
        moveCount += 1
        if (moveCount > failMoveAfter) throw new Error('move failed')
        const match = /x = (-?\d+(?:\.\d+)?), y = (-?\d+(?:\.\d+)?)/.exec(expression)
        if (match !== null) cursorPos = { x: Math.round(Number(match[1])), y: Math.round(Number(match[2])) }
        return 'ok'
      }
      if (expression === 'movecursor') {
        if (moveCount > failMoveAfter) throw new Error('move failed')
        const match = /^(-?\d+) (-?\d+)$/.exec(args[2] ?? '')
        if (match !== null) cursorPos = { x: Number(match[1]), y: Number(match[2]) }
        return ''
      }
      return 'ok'
    }
    if (file === 'ydotool') {
      if (debugError && args[0] === 'debug') throw new Error('daemon not answering')
      if (ydotoolError) throw new Error('ydotool failed')
      if (ydotoolFail !== undefined && ydotoolFail(args) === true) throw new Error('ydotool failed')
      return ''
    }
    if (file === 'wtype') {
      if (wtypeError) throw new Error('wtype failed')
      return ''
    }
    if (file === 'wl-paste') {
      if (options.pasteError) throw new Error('no selection')
      if (options.pasteEmpty === true) {
        const empty = new Error('wl-paste exited with code 1: Nothing is copied')
        empty.code = 1
        empty.stderr = 'Nothing is copied'
        throw empty
      }
      return options.pasteText ?? 'clipboard text'
    }
    throw new Error(`unexpected binary ${file}`)
  }
  let spawnCalls = []
  let fakeChild
  const spawn = (file, args, spawnOptions) => {
    spawnCalls.push({ file, args: [...args], options: spawnOptions })
    if (options.spawn !== undefined) return options.spawn(file, args, spawnOptions)
    // Default: a ydotoold that creates the socket and stays alive.
    writeFileSync(socketPath, '')
    fakeChild = { on() {}, kill() {}, unref() {} }
    return fakeChild
  }
  const input = createInput(resolveConfig({ actionDelayMs: 0, ...(options.config ?? {}) }), {
    env: options.env ?? env,
    execute,
    cursorPosition: async () => ({ ...cursorPos }),
    spawn,
    uinputPath,
    socketPath,
    runtimeDirectory: dir,
  })
  return {
    input,
    calls,
    dir,
    env,
    uinputPath,
    socketPath,
    spawnCalls,
    get cursor() { return cursorPos },
    setCursor(pos) { cursorPos = { ...pos } },
    setLuaError(value) { luaError = value },
    setWtypeError(value) { wtypeError = value },
    setYdotoolError(value) { ydotoolError = value },
    setDebugError(value) { debugError = value },
    setFailYdotool(fn) { ydotoolFail = fn },
    setFailMoveAfter(value) { failMoveAfter = value },
    get fakeChild() { return fakeChild },
  }
}

function ydotoolCalls(calls) {
  return calls.filter(call => call.file === 'ydotool').map(call => call.args)
}
function hyprCalls(calls) {
  return calls.filter(call => call.file === 'hyprctl').map(call => call.args)
}

test('input: uinput detection checks real access, not only existence', () => {
  const dir = tempDir()
  const path = join(dir, 'uinput')
  writeFileSync(path, '')
  assert.deepEqual(checkUinputAccess(path), { ok: true })
  assert.equal(uinputAvailable(path), true)
  chmodSync(path, 0o000)
  const denied = checkUinputAccess(path)
  assert.equal(denied.ok, false)
  assert.match(denied.reason, /no read\/write access/)
  assert.equal(uinputAvailable(path), false)
  chmodSync(path, 0o600)
  const missing = checkUinputAccess(join(dir, 'nope'))
  assert.equal(missing.ok, false)
  assert.match(missing.reason, /missing/)
})

test('input: key names and aliases normalize for wtype and ydotool', () => {
  assert.equal(normalizeKeyName('Return'), 'return')
  assert.equal(normalizeKeyName('F4'), 'f4')
  assert.equal(keycodeOf('enter'), KEYCODES.enter)
  assert.equal(keycodeOf('Return'), 28)
  assert.equal(keycodeOf('Page_Up'), KEYCODES.pageup)
  assert.equal(keycodeOf('unknown'), undefined)
  assert.equal(keysymOf('enter'), 'Return')
  assert.equal(keysymOf('esc'), 'Escape')
  assert.equal(keysymOf('pageup'), 'Page_Up')
  assert.equal(keysymOf('f4'), 'F4')
  assert.equal(keysymOf('a'), 'a')
  assert.equal(keysymOf('A'), 'a')
  assert.equal(keysymOf('F13'), 'F13')
  assert.deepEqual(BUTTON_CODES.left, { click: '0xc0', down: '0x40', up: '0x80' })
  assert.deepEqual(BUTTON_CODES.right, { click: '0xc1', down: '0x41', up: '0x81' })
  assert.deepEqual(BUTTON_CODES.middle, { click: '0xc2', down: '0x42', up: '0x82' })
})

test('input: click moves with hyprctl, clicks with ydotool and releases held buttons', async () => {
  const env = setupInput()
  await env.input.click({ x: 100, y: 200, button: 'left', count: 1, holdMs: 0 })
  const y = ydotoolCalls(env.calls)
  assert.ok(y.some(args => args[0] === 'debug'))
  assert.deepEqual(y.at(-1), ['click', '0xc0'])
  assert.match(hyprCalls(env.calls)[0][1], /hl\.dsp\.cursor\.move\(\{ x = 100, y = 200 \}\)/)
  assert.deepEqual(env.cursor, { x: 100, y: 200 })

  await env.input.click({ x: 1, y: 2, button: 'right', count: 2 })
  assert.deepEqual(ydotoolCalls(env.calls).at(-1), ['click', '-r', '2', '0xc1'])
  await env.input.click({ x: 3, y: 4, button: 'middle', count: 1 })
  assert.deepEqual(ydotoolCalls(env.calls).at(-1), ['click', '0xc2'])
  assert.deepEqual(env.input._held(), { buttons: [], keys: [] })
})

test('input: hold_ms presses 0x40/0x80, and a click does not start when the pointer cannot reach the point', async () => {
  const env = setupInput()
  await env.input.click({ x: 50, y: 60, button: 'left', count: 1, holdMs: 30 })
  const y = ydotoolCalls(env.calls).filter(args => args[0] === 'click')
  assert.deepEqual(y, [['click', '0x40'], ['click', '0x80']])
  assert.deepEqual(env.input._held(), { buttons: [], keys: [] })

  const bad = setupInput()
  bad.setFailMoveAfter(0)
  await assert.rejects(() => bad.input.click({ x: 50, y: 60 }), error => error.code === 'INPUT_UNAVAILABLE')
  assert.equal(ydotoolCalls(bad.calls).filter(args => args[0] === 'click').length, 0)

  await assert.rejects(() => env.input.click({ x: 1, y: 2, button: 'nope' }), error => error.code === 'INVALID_ARGS')
  await assert.rejects(() => env.input.click({ x: 1, y: 2, count: 2, holdMs: 10 }), error => error.code === 'INVALID_ARGS')
})

test('input: moveMouse falls back to the classic dispatcher when the Lua dispatcher reports an error', async () => {
  const env = setupInput()
  env.setLuaError(true)
  await env.input.moveMouse(321, 123)
  const hypr = hyprCalls(env.calls)
  assert.match(hypr[0][1], /hl\.dsp\.cursor\.move/)
  assert.deepEqual(hypr[1], ['dispatch', 'movecursor', '321 123'])
  assert.deepEqual(env.cursor, { x: 321, y: 123 })
})

test('input: moveMouse verifies the cursor position and fails clearly when something grabbed the pointer', async () => {
  const env = setupInput()
  // The execute fake moves the cursor, so normal verification passes. Now
  // report a different position to simulate a compositor that ignored the move.
  const input = createInput(resolveConfig({ actionDelayMs: 0 }), {
    env: env.env,
    execute: async () => 'ok',
    cursorPosition: async () => ({ x: 999, y: 999 }),
    uinputPath: env.uinputPath,
    socketPath: env.socketPath,
    runtimeDirectory: env.dir,
  })
  await assert.rejects(() => input.moveMouse(10, 10), error => error.code === 'INPUT_UNAVAILABLE' && /pointer did not reach \(10, 10\)/.test(error.message))
})

test('input: drag uses 0x40 down, real moves and 0x80 up (never 0xC0) and releases on failure', async () => {
  const env = setupInput()
  await env.input.drag({ fromX: 0, fromY: 0, toX: 100, toY: 80, button: 'left', durationMs: 100 })
  const y = ydotoolCalls(env.calls)
  const clicks = y.filter(args => args[0] === 'click').map(args => args[1])
  assert.equal(clicks[0], '0x40')
  assert.equal(clicks.at(-1), '0x80')
  assert.equal(clicks.includes('0xc0'), false)
  assert.deepEqual(env.input._held(), { buttons: [], keys: [] })
  // Drag does not use the hover nudge: it already emits real relative motion.
  assert.equal(ydotoolCalls(env.calls).filter(args => args[0] === 'mousemove').length, 0)
  const moves = hyprCalls(env.calls).filter(args => String(args[1]).startsWith('hl.dsp.cursor.move'))
  assert.equal(moves.length >= 12, true)
  assert.deepEqual(env.cursor, { x: 100, y: 80 })
  assert.equal(env.cursor.x, 100)

  const failing = setupInput()
  failing.setFailMoveAfter(3)
  await assert.rejects(() => failing.input.drag({ fromX: 0, fromY: 0, toX: 100, toY: 100, durationMs: 50 }), /move failed/)
  const failClicks = ydotoolCalls(failing.calls).filter(args => args[0] === 'click').map(args => args[1])
  assert.equal(failClicks[0], '0x40')
  assert.equal(failClicks.includes('0x80'), true)
  assert.deepEqual(failing.input._held(), { buttons: [], keys: [] })
})

test('input: scroll sends wheel deltas with the documented sign (dy>0 scrolls content down)', async () => {
  const env = setupInput()
  await env.input.scroll({ x: 10, y: 20, dx: 0, dy: 3 })
  let wheel = ydotoolCalls(env.calls).find(args => args[0] === 'mousemove' && args[1] === '--wheel')
  assert.deepEqual(wheel, ['mousemove', '--wheel', '-x', '0', '-y', '-3'])
  assert.deepEqual(env.cursor, { x: 10, y: 20 })

  const movesAfterFirst = hyprCalls(env.calls).filter(args => String(args[1]).startsWith('hl.dsp.cursor.move')).length
  assert.ok(movesAfterFirst >= 1)
  await env.input.scroll({ dx: 2, dy: -1 })
  wheel = ydotoolCalls(env.calls).filter(args => args[0] === 'mousemove' && args[1] === '--wheel').at(-1)
  assert.deepEqual(wheel, ['mousemove', '--wheel', '-x', '2', '-y', '1'])
  assert.equal(
    hyprCalls(env.calls).filter(args => String(args[1]).startsWith('hl.dsp.cursor.move')).length,
    movesAfterFirst,
    'scroll at the pointer must not move it',
  )

  await assert.rejects(() => env.input.scroll({ dx: 0, dy: 0 }), error => error.code === 'INVALID_ARGS')
  await assert.rejects(() => env.input.scroll({ dx: 99, dy: 0 }), error => error.code === 'INVALID_ARGS')
})

test('input: typeText types text, splits newlines/tabs, supports leading dashes and reports wtype errors', async () => {
  const env = setupInput()
  await env.input.typeText('hola ñandú')
  assert.deepEqual(env.calls.filter(call => call.file === 'wtype').map(call => call.args), [['hola ñandú']])

  await env.input.typeText('-x --flag')
  assert.deepEqual(env.calls.filter(call => call.file === 'wtype').at(-1).args, ['--', '-x --flag'])

  env.calls.length = 0
  await env.input.typeText('a\nb\tc\r\nd')
  const args = env.calls.filter(call => call.file === 'wtype').map(call => call.args)
  assert.deepEqual(args, [['a'], ['-k', 'Return'], ['b'], ['-k', 'Tab'], ['c'], ['-k', 'Return'], ['d']])

  env.setWtypeError(true)
  await assert.rejects(() => env.input.typeText('x'), error => error.code === 'TYPE_FAILED')
  await assert.rejects(() => env.input.typeText(''), error => error.code === 'INVALID_ARGS')
  const aborted = new AbortController()
  aborted.abort()
  await assert.rejects(() => env.input.typeText('x', { signal: aborted.signal }), error => error.code === 'ABORTED')
})

test('input: key press/down/up, fallbacks, held keys and release_all', async () => {
  const env = setupInput()
  await env.input.keyEvent('enter', 'press')
  assert.deepEqual(ydotoolCalls(env.calls).at(-1), ['key', '28:1', '28:0'])

  await env.input.keyEvent('a', 'down')
  assert.deepEqual(ydotoolCalls(env.calls).at(-1), ['key', '30:1'])
  assert.deepEqual(env.input._held().keys, [30])
  await env.input.keyEvent('a', 'up')
  assert.deepEqual(ydotoolCalls(env.calls).at(-1), ['key', '30:0'])
  assert.deepEqual(env.input._held().keys, [])

  env.calls.length = 0
  await env.input.keyEvent('a', 'down')
  const released = await env.input.releaseAll({ quiet: true })
  assert.deepEqual(released.released, ['key:30'])
  assert.deepEqual(ydotoolCalls(env.calls).at(-1), ['key', '30:0'])
  assert.deepEqual(env.input._held().keys, [])
  assert.deepEqual((await env.input.releaseAll({ quiet: true })).released, [])

  // keys without a keycode use wtype; a wtype failure is reported
  await env.input.keyEvent('F13', 'press')
  assert.deepEqual(env.calls.filter(call => call.file === 'wtype').at(-1).args, ['-k', 'F13'])
  const fallback = setupInput()
  fallback.setWtypeError(true)
  await assert.rejects(() => fallback.input.keyEvent('F13', 'press'), error => error.code === 'TYPE_FAILED')

  await assert.rejects(() => env.input.keyEvent('nope', 'down'), error => error.code === 'INVALID_ARGS')
  await assert.rejects(() => env.input.keyEvent('a', 'tap'), error => error.code === 'INVALID_ARGS')
  await assert.rejects(() => env.input.keyEvent('', 'press'), error => error.code === 'INVALID_ARGS')
})

test('input: hotkey presses modifiers down, main key, then releases in reverse; wtype fallback for unknown keysyms', async () => {
  const env = setupInput()
  await env.input.hotkey(['ctrl', 'shift', 'k'])
  assert.deepEqual(ydotoolCalls(env.calls).at(-1), ['key', '-d', '30', '29:1', '42:1', '37:1', '37:0', '42:0', '29:0'])
  assert.deepEqual(env.input._held(), { buttons: [], keys: [] })

  await env.input.hotkey(['alt', 'F4'])
  assert.deepEqual(ydotoolCalls(env.calls).at(-1), ['key', '-d', '30', '56:1', '62:1', '62:0', '56:0'])

  const wtype = setupInput()
  await wtype.input.hotkey(['ctrl', 'F13'])
  assert.deepEqual(wtype.calls.filter(call => call.file === 'wtype').at(-1).args, ['-M', 'ctrl', '-k', 'F13', '-m', 'ctrl'])

  await assert.rejects(() => env.input.hotkey(['ctrl']), error => error.code === 'INVALID_ARGS')
  await assert.rejects(() => env.input.hotkey(['hyper', 'a']), error => error.code === 'INVALID_ARGS')
  await assert.rejects(() => env.input.hotkey(['ctrl', 'a', 'b', 'c', 'd', 'e', 'f']), error => error.code === 'INVALID_ARGS')
})

test('input: clipboard read and write handle wl-clipboard success, early failure and missing binary', async () => {
  const env = setupInput({ pasteText: 'from clipboard' })
  assert.equal(await env.input.clipboardRead(), 'from clipboard')
  await assert.rejects(() => setupInput({ pasteError: true }).input.clipboardRead(), error => error.code === 'CLIPBOARD_ERROR')

  let unrefed = false
  const live = setupInput({
    spawn: () => {
      const child = new EventEmitter()
      child.stdin = { on() {}, end() {} }
      child.stderr = new EventEmitter()
      child.unref = () => { unrefed = true }
      child.kill = () => {}
      return child
    },
  })
  assert.equal(await live.input.clipboardWrite('hola'), true)
  assert.equal(unrefed, true)
  assert.equal(live.spawnCalls[0].file, 'wl-copy')

  const failing = setupInput({
    spawn: () => {
      const child = new EventEmitter()
      child.stdin = { on() {}, end() { setImmediate(() => child.emit('exit', 1, null)) } }
      child.stderr = new EventEmitter()
      child.unref = () => {}
      child.kill = () => {}
      return child
    },
  })
  await assert.rejects(() => failing.input.clipboardWrite('x'), error => error.code === 'CLIPBOARD_ERROR')

  const missing = setupInput({
    spawn: () => {
      const child = new EventEmitter()
      child.stdin = { on() {}, end() {} }
      child.stderr = new EventEmitter()
      child.unref = () => {}
      child.kill = () => {}
      setImmediate(() => child.emit('error', Object.assign(new Error('not found'), { code: 'ENOENT' })))
      return child
    },
  })
  await assert.rejects(() => missing.input.clipboardWrite('x'), error => error.code === 'CLIPBOARD_ERROR' && /wl-copy is not installed/.test(error.message))
})

test('input: status is honest about uinput and the daemon, and shutdown closes an owned daemon', async () => {
  const env = setupInput()
  const status = await env.input.status()
  assert.deepEqual(status, { uinput: true, daemon: 'running', hint: undefined })

  const noUinput = setupInput()
  chmodSync(noUinput.uinputPath, 0o000)
  const missing = await noUinput.input.status()
  assert.equal(missing.uinput, false)
  assert.equal(missing.daemon, 'unavailable')
  assert.match(missing.hint, /no read\/write access/)
  assert.equal(missing.hint.includes('setup-uinput.sh'), true)
  chmodSync(noUinput.uinputPath, 0o600)

  const noBin = setupInput({ env: { PATH: '/nonexistent' } })
  const unavailable = await noBin.input.status()
  assert.equal(unavailable.uinput, true)
  assert.equal(unavailable.daemon, 'unavailable')
  assert.match(unavailable.hint, /ydotool/)

  // First use with no socket: the plugin starts its own ydotoold.
  const starting = setupInput({ withSocket: false })
  const started = await starting.input.ensureDaemon()
  assert.equal(started, undefined)
  assert.equal(starting.spawnCalls[0].file, 'ydotoold')
  assert.match(starting.spawnCalls[0].args[0], /^--socket-path=/)
  assert.equal(starting.spawnCalls[0].options.env.YDOTOOL_SOCKET, starting.socketPath)
  await starting.input.shutdown()
  assert.equal(existsSync(starting.socketPath), false)
  assert.deepEqual(SETUP_HINT.includes('setup-uinput.sh'), true)
})

test('input: a failed release keeps the input tracked so release_all can retry', async () => {
  const env = setupInput()
  env.setFailYdotool(args => args[0] === 'click' && args[1] === '0x80')
  await assert.rejects(
    () => env.input.click({ x: 10, y: 10, holdMs: 20 }),
    error => error.code === 'INPUT_UNAVAILABLE' && /could not release button left/.test(error.message),
  )
  assert.deepEqual(env.input._held().buttons, ['left'])
  // The retry also fails while the daemon is broken: nothing is forgotten.
  const failed = await env.input.releaseAll({ quiet: true })
  assert.match(failed.error, /could not release/)
  assert.deepEqual(env.input._held().buttons, ['left'])
  // Once the daemon answers again, release_all releases the tracked button.
  env.setFailYdotool(undefined)
  const released = await env.input.releaseAll({ quiet: true })
  assert.deepEqual(released.released, ['button:left'])
  assert.deepEqual(env.input._held().buttons, [])

  const keys = setupInput()
  keys.setFailYdotool(args => args[0] === 'key' && String(args[1]).endsWith(':0'))
  await keys.input.keyEvent('a', 'down')
  await assert.rejects(() => keys.input.keyEvent('a', 'up'), error => error.code === 'INPUT_UNAVAILABLE')
  assert.deepEqual(keys.input._held().keys, [30])
  keys.setFailYdotool(undefined)
  assert.deepEqual((await keys.input.releaseAll({ quiet: true })).released, ['key:30'])
})

test('input: an empty clipboard is empty, not an error, and huge reads are capped', async () => {
  const empty = setupInput({ pasteEmpty: true })
  assert.equal(await empty.input.clipboardRead(), '')
  const huge = setupInput({ pasteText: 'x'.repeat(150000) })
  const text = await huge.input.clipboardRead()
  assert.equal(text.startsWith('x'.repeat(1000)), true)
  assert.match(text, /truncated 50000 chars/)
})

test('input: shutdown does not remove a socket owned by another daemon', async () => {
  const external = setupInput({ withSocket: true })
  await external.input.shutdown()
  assert.equal(existsSync(external.socketPath), true)
})
