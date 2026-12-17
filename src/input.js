/**
 * Pointer, keyboard and clipboard input.
 *
 * Keyboard text uses `wtype` (Wayland virtual-keyboard protocol; it respects
 * the active XKB layout, so accents and ñ work where ydotool would send wrong
 * keycodes). Keys and hotkeys use `ydotool` keycodes with explicit down/up
 * events; `wtype` is the fallback for keysyms without a keycode. The pointer
 * uses `hyprctl dispatch hl.dsp.cursor.move` for positioning (Hyprland applies
 * pointer acceleration to absolute uinput events, which made clicks land tens
 * of pixels away) and `ydotool` only for buttons and the wheel, where there is
 * no coordinate mapping.
 *
 * Button and key codes follow the Linux input-event-codes / ydotool 1.0.4
 * semantics: `0x40/0x41/0x42` are left/right/middle DOWN, `0x80/0x81/0x82` are
 * UP, and `0xC0/0xC1/0xC2` are complete CLICKS. The previous implementation
 * sent `0xC0` as the drag release (a click), and had no try/finally, so a failed
 * move could leave the button pressed.
 *
 * Every operation accepts an AbortSignal; children are killed and held inputs
 * are released on cancellation.
 *
 * @module dsh-desktop-hyprland/input
 */
import { accessSync, constants, existsSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { cursorPosition } from './hypr.js'
import { resolveOnPath } from './launch.js'

/**
 * Daemons started by this process, for synchronous cleanup on normal exit.
 * One process-level listener is registered lazily for all of them (instead of
 * one listener per createInput, which accumulates across plugin reloads).
 */
const ownedDaemons = new Map()
let exitHookInstalled = false

function trackOwnedDaemon(daemon, socketPath) {
  if (daemon === undefined || daemon === null) return
  ownedDaemons.set(daemon, socketPath)
  if (!exitHookInstalled && typeof process?.once === 'function') {
    exitHookInstalled = true
    process.once('exit', () => {
      for (const [child, path] of ownedDaemons) {
        try {
          child.kill('SIGKILL')
        } catch {
          // already gone
        }
        try {
          if (path !== undefined && existsSync(path)) rmSync(path, { force: true })
        } catch {
          // best effort on exit
        }
      }
      ownedDaemons.clear()
    })
  }
}

function untrackOwnedDaemon(daemon) {
  if (daemon !== undefined && daemon !== null) ownedDaemons.delete(daemon)
}
import { fail, throwIfAborted } from './errors.js'
import { run, runWithInput, sleep } from './proc.js'

/** Linux input-event-codes for keydown/keyup and hotkeys. */
export const KEYCODES = Object.freeze({
  ctrl: 29, control: 29, shift: 42, alt: 56, super: 125, meta: 125, logo: 125,
  enter: 28, return: 28, escape: 1, esc: 1, tab: 15, space: 57, backspace: 14, delete: 111,
  insert: 110, ins: 110, home: 102, end: 107, pageup: 104, pagedown: 109, page_up: 104, page_down: 109,
  pgup: 104, pgdn: 109, del: 111,
  up: 103, down: 108, left: 105, right: 106,
  a: 30, b: 48, c: 46, d: 32, e: 18, f: 33, g: 34, h: 35, i: 23, j: 36, k: 37, l: 38,
  m: 50, n: 49, o: 24, p: 25, q: 16, r: 19, s: 31, t: 20, u: 22, v: 47, w: 17, x: 45,
  y: 21, z: 44,
  1: 2, 2: 3, 3: 4, 4: 5, 5: 6, 6: 7, 7: 8, 8: 9, 9: 10, 0: 11,
  f1: 59, f2: 60, f3: 61, f4: 62, f5: 63, f6: 64, f7: 65, f8: 66, f9: 67, f10: 68,
  f11: 87, f12: 88,
  minus: 12, equal: 13, bracketleft: 26, bracketright: 27, backslash: 43,
  semicolon: 39, apostrophe: 40, grave: 41, comma: 51, period: 52, slash: 53,
})

/** Alias -> keysym name for wtype -k / xkb keysyms. */
const KEY_ALIASES = Object.freeze({
  enter: 'Return', return: 'Return', esc: 'Escape', escape: 'Escape', tab: 'Tab', space: 'space',
  backspace: 'BackSpace', del: 'Delete', delete: 'Delete', insert: 'Insert', ins: 'Insert',
  home: 'Home', end: 'End', pageup: 'Page_Up', pgup: 'Page_Up', pagedown: 'Page_Down', pgdn: 'Page_Down',
  up: 'Up', down: 'Down', left: 'Left', right: 'Right', menu: 'Menu', print: 'Print',
  minus: 'minus', equal: 'equal', bracketleft: 'bracketleft', bracketright: 'bracketright',
  backslash: 'backslash', semicolon: 'semicolon', apostrophe: 'apostrophe', grave: 'grave',
  comma: 'comma', period: 'period', slash: 'slash',
})

/** Modifier name -> wtype modifier flag. */
const WTYPE_MODIFIERS = { ctrl: 'ctrl', control: 'ctrl', shift: 'shift', alt: 'alt', super: 'logo', meta: 'logo', logo: 'logo' }

/** Button codes: Linux input-event-codes used by ydotool 1.0.4. */
export const BUTTON_CODES = Object.freeze({
  left: { click: '0xc0', down: '0x40', up: '0x80' },
  right: { click: '0xc1', down: '0x41', up: '0x81' },
  middle: { click: '0xc2', down: '0x42', up: '0x82' },
})

/** Command the user runs once with sudo when /dev/uinput is not accessible. */
export const SETUP_HINT =
  'Pointer buttons need write access to /dev/uinput. Run once: sudo ./setup/setup-uinput.sh (inside the plugin folder). Without it the plugin can still type text with wtype and operate windows.'

/** Check /dev/uinput existence AND real read/write access (not just existsSync). */
export function checkUinputAccess(path = '/dev/uinput') {
  if (!existsSync(path)) {
    return { ok: false, reason: `missing ${path} (uinput kernel module not loaded or device not present)` }
  }
  try {
    accessSync(path, constants.R_OK | constants.W_OK)
    return { ok: true }
  } catch (error) {
    return {
      ok: false,
      reason: `no read/write access to ${path} (${error?.code ?? 'EACCES'}); check the udev rule/ACL/group input for this user`,
    }
  }
}

/** Legacy boolean helper used by older tests/tools. */
export function uinputAvailable(path = '/dev/uinput') {
  return checkUinputAccess(path).ok
}

/**
 * Normalize a key name to its lowercase keycode name when possible.
 * @param {string} name
 */
export function normalizeKeyName(name) {
  const raw = String(name ?? '').trim()
  if (raw === '') return ''
  const lower = raw.toLowerCase()
  if (KEYCODES[lower] !== undefined) return lower
  return raw
}

/** Keysym for wtype -k. */
export function keysymOf(name) {
  const raw = String(name ?? '').trim()
  if (raw === '') return ''
  const lower = raw.toLowerCase()
  if (KEY_ALIASES[lower] !== undefined) return KEY_ALIASES[lower]
  if (/^f([1-9]|1[0-2])$/.test(lower)) return `F${lower.slice(1)}`
  if (/^[a-z0-9]$/.test(lower)) return lower
  // An explicit keysym such as F4, Return or Page_Up is passed through.
  return raw
}

/** Keycode for ydotool key events. */
export function keycodeOf(name) {
  const lower = String(name ?? '').trim().toLowerCase()
  return KEYCODES[lower]
}

function buttonOf(name) {
  return BUTTON_CODES[String(name ?? 'left')] ?? BUTTON_CODES.left
}

function abortOrPause(error, signal, message) {
  if (signal?.aborted && !(error?.name === 'AbortError')) {
    const aborted = new Error('operation cancelled')
    aborted.name = 'AbortError'
    aborted.code = 'ABORTED'
    return aborted
  }
  if (message !== undefined && typeof error?.code !== 'string') {
    return fail('INPUT_UNAVAILABLE', `${message}: ${String(error?.message ?? error).slice(0, 200)}`)
  }
  return error
}

/**
 * Create the input handler.
 * @param {object} config - normalized config.
 * @param {object} [deps] - injectable dependencies for tests.
 */
export function createInput(config, deps = {}) {
  const env = deps.env ?? process.env
  const exec = deps.execute ?? run
  const execWithInput = deps.executeWithInput ?? runWithInput
  const spawnImpl = deps.spawn ?? spawn
  const cursorAt = deps.cursorPosition ?? cursorPosition
  const runtimeDirectory = deps.runtimeDirectory ?? env.XDG_RUNTIME_DIR ?? '/tmp'
  const socketPath = deps.socketPath ?? join(runtimeDirectory, 'dsh-desktop-ydotool.sock')
  const uinputPath = deps.uinputPath ?? '/dev/uinput'
  const daemonEnvironment = { ...env, YDOTOOL_SOCKET: socketPath }

  /** Held inputs we must release on abort/error/shutdown. */
  const heldButtons = new Set()
  const heldKeys = new Set()
  let daemon
  let daemonOwned = false
  let starting
  let statusCache

  const ydotool = (args, options = {}) =>
    exec('ydotool', args, { timeoutMs: options.timeoutMs ?? 8000, env: daemonEnvironment, signal: options.signal })

  async function daemonAlive(timeoutMs = 1200, signal) {
    if (!existsSync(socketPath)) return false
    try {
      await ydotool(['debug'], { timeoutMs, signal })
      return true
    } catch {
      return false
    }
  }

  /** Describe why pointer input is unavailable, for errors and status. */
  function inputProblem() {
    const uinput = checkUinputAccess(uinputPath)
    if (!uinput.ok) return { code: 'UINPUT_PERMISSION', message: `${uinput.reason}. ${SETUP_HINT}` }
    if (resolveOnPath('ydotool', env) === undefined) {
      return { code: 'DAEMON_UNAVAILABLE', message: 'ydotool is not installed or not on PATH; install ydotool (1.0.4+) to use pointer buttons and key holds' }
    }
    if (resolveOnPath('ydotoold', env) === undefined) {
      return { code: 'DAEMON_UNAVAILABLE', message: 'ydotoold is not installed or not on PATH; it ships with ydotool on most distributions' }
    }
    return undefined
  }

  /** Start the plugin's own daemon when needed and wait for its socket. */
  async function ensureDaemon(signal) {
    throwIfAborted(signal)
    const problem = inputProblem()
    if (problem !== undefined) throw fail(problem.code, problem.message)
    if (await daemonAlive(1200, signal)) return
    if (starting !== undefined) return await starting
    starting = (async () => {
      throwIfAborted(signal)
      // A leftover socket from a dead daemon (or a plugin reload) does not
      // answer; remove it before binding a fresh daemon.
      if (existsSync(socketPath)) {
        try {
          rmSync(socketPath, { force: true })
        } catch {
          // the new daemon will report the bind failure below
        }
      }
      daemon = spawnImpl('ydotoold', [`--socket-path=${socketPath}`], { env: daemonEnvironment, stdio: 'ignore' })
      daemonOwned = true
      trackOwnedDaemon(daemon, socketPath)
      daemon.on('error', () => {})
      daemon.on('exit', () => {
        untrackOwnedDaemon(daemon)
        daemon = undefined
        daemonOwned = false
      })
      const deadline = Date.now() + 4000
      while (Date.now() < deadline) {
        throwIfAborted(signal)
        if (existsSync(socketPath) && (await daemonAlive(400, signal))) {
          // The socket answers before the virtual uinput devices are ready;
          // give udev/libinput a moment so the first events are not lost.
          await sleep(150, signal)
          return
        }
        await sleep(50, signal)
      }
      try {
        daemon?.kill('SIGKILL')
      } catch {
        // already gone
      }
      untrackOwnedDaemon(daemon)
      daemon = undefined
      daemonOwned = false
      throw fail(
        'DAEMON_UNAVAILABLE',
        `ydotoold did not create a working socket at ${socketPath}; check whether ydotoold can run as this user and whether /dev/uinput is accessible. ${SETUP_HINT}`,
      )
    })()
    try {
      await starting
    } finally {
      starting = undefined
    }
  }

  /** Position the cursor in logical screen coordinates and verify it moved. */
  async function moveMouse(x, y, options = {}) {
    const targetX = Math.round(Number(x))
    const targetY = Math.round(Number(y))
    if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) throw fail('INVALID_ARGS', 'pointer coordinates must be finite numbers')
    throwIfAborted(options.signal)
    let moved = false
    try {
      const out = await exec('hyprctl', ['dispatch', `hl.dsp.cursor.move({ x = ${targetX}, y = ${targetY} })`], {
        timeoutMs: 3000,
        signal: options.signal,
      })
      const text = String(out).trim()
      if (text !== '' && !/^ok$/i.test(text)) throw new Error(text.slice(0, 200))
      moved = true
    } catch (error) {
      if (options.signal?.aborted) throw error
    }
    if (!moved) {
      try {
        await exec('hyprctl', ['dispatch', 'movecursor', `${targetX} ${targetY}`], { timeoutMs: 3000, signal: options.signal })
      } catch (error) {
        throw fail('INPUT_UNAVAILABLE', `could not move the pointer with hyprctl: ${String(error?.message ?? error).slice(0, 200)}`)
      }
    }
    const readCursor = async () => {
      const position = await cursorAt({ signal: options.signal }).catch(error => {
        if (options.signal?.aborted) throw error
        return undefined
      })
      if (position !== undefined) {
        const dx = Math.abs(position.x - targetX)
        const dy = Math.abs(position.y - targetY)
        if (dx > 3 || dy > 3) {
          throw fail(
            'INPUT_UNAVAILABLE',
            `pointer did not reach (${targetX}, ${targetY}); it is at (${Math.round(position.x)}, ${Math.round(position.y)}). A fullscreen/focused surface may be grabbing the pointer.`,
          )
        }
      }
      return position
    }
    if (options.verify !== false) await readCursor()
    // A pure warp (hl.dsp.cursor.move) updates the compositor's cursor position
    // but Firefox/GTK do not always receive a wl_pointer.motion from it, so a
    // standalone `move` (hover) could be invisible to the app. A tiny relative
    // uinput nudge (+1 then -1) emits a real motion event at the target; a final
    // warp corrects any acceleration drift. Best effort: without uinput the
    // pointer still moves and clicks still work.
    if (options.nudge !== false) {
      try {
        const problem = inputProblem()
        if (problem === undefined && (await daemonAlive(500, options.signal))) {
          await ydotool(['mousemove', '-x', '1', '-y', '0'], { timeoutMs: 1500, signal: options.signal })
          await sleep(25, options.signal)
          await ydotool(['mousemove', '-x', '-1', '-y', '0'], { timeoutMs: 1500, signal: options.signal })
          await sleep(15, options.signal)
          try {
            await exec('hyprctl', ['dispatch', `hl.dsp.cursor.move({ x = ${targetX}, y = ${targetY} })`], { timeoutMs: 3000, signal: options.signal })
          } catch (error) {
            if (options.signal?.aborted) throw error
          }
          await readCursor()
        }
      } catch (error) {
        if (options.signal?.aborted) throw error
        // hover nudge is best effort; the warp itself already succeeded
      }
    }
    return { x: targetX, y: targetY }
  }

  /** Press or release one mouse button. */
  async function buttonState(button, down, options = {}) {
    const codes = buttonOf(button)
    const name = String(button ?? 'left')
    await ensureDaemon(options.signal)
    if (down) {
      try {
        await ydotool(['click', codes.down], { signal: options.signal })
      } catch (error) {
        throw abortOrPause(error, options.signal, `could not press button ${name}`)
      }
      heldButtons.add(name)
    } else {
      try {
        await ydotool(['click', codes.up], { timeoutMs: 3000 })
      } catch (error) {
        // Keep tracking the button: the compositor may still consider it down,
        // and release_all must be able to retry the release.
        throw fail('INPUT_UNAVAILABLE', `could not release button ${name}: ${String(error?.message ?? error).slice(0, 200)}; it may still be held, use release_all after fixing the input daemon`)
      }
      heldButtons.delete(name)
    }
  }

  /** Click at a position; holdMs > 0 keeps the button down between down and up. */
  async function click({ x, y, button = 'left', count = 1, holdMs = 0, signal }) {
    const codes = buttonOf(button)
    const b = String(button ?? 'left')
    if (!Object.prototype.hasOwnProperty.call(BUTTON_CODES, b)) throw fail('INVALID_ARGS', `unknown button ${JSON.stringify(button)}`)
    const n = Math.round(Number(count ?? 1))
    if (!Number.isFinite(n) || n < 1 || n > 3) throw fail('INVALID_ARGS', 'count must be 1, 2 or 3')
    const hold = Math.round(Number(holdMs ?? 0))
    if (!Number.isFinite(hold) || hold < 0 || hold > 5000) throw fail('INVALID_ARGS', 'hold_ms must be between 0 and 5000')
    if (hold > 0 && n !== 1) throw fail('INVALID_ARGS', 'hold_ms only applies to a single click (count=1)')
    throwIfAborted(signal)
    await ensureDaemon(signal)
    if (x !== undefined && y !== undefined) await moveMouse(x, y, { signal })
    if (hold > 0) {
      await buttonState(b, true, { signal })
      let failure
      try {
        await sleep(hold, signal)
      } catch (error) {
        failure = error
      }
      try {
        await buttonState(b, false)
      } catch (error) {
        if (failure === undefined) failure = error
      }
      if (failure !== undefined) throw failure
      return `click ${b} at (${Math.round(x ?? 0)}, ${Math.round(y ?? 0)}) held ${hold} ms`
    }
    const args = ['click']
    if (n > 1) args.push('-r', String(n))
    args.push(codes.click)
    await ydotool(args, { signal })
    return `click ${b} x${n} at (${Math.round(x ?? 0)}, ${Math.round(y ?? 0)})`
  }

  /** Drag with the given button; always releases in finally. */
  async function drag({ fromX, fromY, toX, toY, button = 'left', durationMs = 350, signal }) {
    const b = String(button ?? 'left')
    if (!Object.prototype.hasOwnProperty.call(BUTTON_CODES, b)) throw fail('INVALID_ARGS', `unknown button ${JSON.stringify(button)}`)
    const duration = Math.max(50, Math.round(Number(durationMs ?? 350)))
    throwIfAborted(signal)
    await ensureDaemon(signal)
    await moveMouse(fromX, fromY, { signal, nudge: false, verify: false })
    const steps = 12
    let failure
    try {
      await buttonState(b, true, { signal })
      for (let step = 1; step <= steps; step += 1) {
        throwIfAborted(signal)
        const t = step / steps
        // Nudge is for hover; a drag already emits real motion through the
        // relative pointer path. Verify the final position only, saving one
        // cursorpos per intermediate step.
        await moveMouse(fromX + (toX - fromX) * t, fromY + (toY - fromY) * t, { signal, nudge: false, verify: step === steps })
        await sleep(Math.max(8, Math.round(duration / steps)), signal)
      }
    } catch (error) {
      failure = error
    }
    try {
      await buttonState(b, false)
    } catch (error) {
      if (failure === undefined) failure = error
    }
    if (failure !== undefined) throw failure
    return `drag ${b} (${Math.round(fromX)}, ${Math.round(fromY)}) -> (${Math.round(toX)}, ${Math.round(toY)}) in ${duration} ms`
  }

  /** Scroll at a point (or at the current pointer position when omitted). */
  async function scroll({ x, y, dx = 0, dy = 0, signal }) {
    const wheel = (value, name) => {
      const number = Number(value ?? 0)
      if (!Number.isFinite(number) || number < -30 || number > 30) throw fail('INVALID_ARGS', `${name} must be an integer between -30 and 30`)
      return Math.round(number)
    }
    const wheelX = wheel(dx, 'dx')
    const wheelY = wheel(dy, 'dy')
    if (wheelX === 0 && wheelY === 0) throw fail('INVALID_ARGS', 'scroll needs dx or dy different from 0')
    throwIfAborted(signal)
    await ensureDaemon(signal)
    if (x !== undefined || y !== undefined) await moveMouse(x, y, { signal })
    // Semantic: dy > 0 scrolls the content down (like a wheel rolled toward the
    // user), dx > 0 scrolls right. Linux REL_WHEEL/REL_HWHEEL are positive up /
    // right in the kernel, and ydotool forwards the value as the relative axis,
    // so vertical is negated here. Verified end-to-end against test/e2e.
    await ydotool(['mousemove', '--wheel', '-x', String(wheelX), '-y', String(-wheelY)], { signal })
    return `scroll dx=${wheelX} dy=${wheelY}${x !== undefined ? ` at (${Math.round(x)}, ${Math.round(y)})` : ' at pointer'}`
  }

  /** Type text through wtype; newlines and tabs become key presses. */
  async function typeText(text, options = {}) {
    const payload = String(text ?? '')
    if (payload === '') throw fail('INVALID_ARGS', 'type needs non-empty text')
    throwIfAborted(options.signal)
    // Split keeping separators: each newline/tab is sent as a key, so multi-line
    // text works even though wtype types text literally.
    const parts = payload.replace(/\r\n?/g, '\n').split(/([\n\t])/)
    let count = 0
    for (const part of parts) {
      if (part === '') continue
      throwIfAborted(options.signal)
      if (part === '\n' || part === '\t') {
        await runWtype(['-k', part === '\n' ? 'Return' : 'Tab'], 8000, options.signal)
        count += 1
        continue
      }
      const args = part.startsWith('-') ? ['--', part] : [part]
      const timeoutMs = Math.min(240000, 30000 + part.length * 25)
      await runWtype(args, timeoutMs, options.signal)
      count += part.length
    }
    return `typed ${count} chars`
  }

  async function runWtype(args, timeoutMs, signal) {
    try {
      await exec('wtype', args, { timeoutMs, signal })
    } catch (error) {
      if (signal?.aborted) throw abortOrPause(error, signal)
      throw fail('TYPE_FAILED', `wtype failed: ${String(error?.message ?? error).slice(0, 300)}`)
    }
  }

  /** Press, hold or release one key. */
  async function keyEvent(rawName, event = 'press', options = {}) {
    const name = normalizeKeyName(rawName)
    if (name === '') throw fail('INVALID_ARGS', 'key needs a key name')
    const kind = event ?? 'press'
    if (!['press', 'down', 'up'].includes(kind)) throw fail('INVALID_ARGS', 'event must be press, down or up')
    throwIfAborted(options.signal)
    if (kind === 'press') {
      // Prefer the uinput name->keycode table: wtype synthesizes its own minimal
      // keymap and reports misleading KeyboardEvent.code values for letters and
      // special keys (e.g. "a" arrives with code "Escape"). ydotool presses the
      // real keycode, so apps that match on code behave. wtype stays as fallback
      // (and for names without a keycode, like F13).
      const code = keycodeOf(name)
      if (code !== undefined) {
        try {
          await ensureDaemon(options.signal)
          await ydotool(['key', `${code}:1`, `${code}:0`], { timeoutMs: 5000, signal: options.signal })
          return `key ${keysymOf(name)} press`
        } catch (error) {
          if (options.signal?.aborted) throw error
          // No uinput/daemon: fall back to wtype below.
        }
      }
      await runWtype(['-k', keysymOf(name)], 8000, options.signal)
      return `key ${keysymOf(name)} press`
    }
    const code = keycodeOf(name)
    if (code === undefined) {
      throw fail('INVALID_ARGS', `no keycode for ${JSON.stringify(rawName)}; supported names are letters, digits, F1-F12, arrows, enter/return, escape/esc, tab, space, backspace, delete, insert, home, end, pageup, pagedown, minus, equal, brackets, backslash, semicolon, apostrophe, grave, comma, period, slash`)
    }
    await ensureDaemon(options.signal)
    if (kind === 'down') {
      await ydotool(['key', `${code}:1`], { signal: options.signal })
      heldKeys.add(code)
      return `key ${name} down`
    }
    try {
      await ydotool(['key', `${code}:0`], { timeoutMs: 3000 })
    } catch (error) {
      throw fail('INPUT_UNAVAILABLE', `could not release key ${name}: ${String(error?.message ?? error).slice(0, 200)}; it may still be held, use release_all after fixing the input daemon`)
    }
    heldKeys.delete(code)
    return `key ${name} up`
  }

  /** Press a combination of keys, e.g. ["shift", "F4"]. */
  async function hotkey(keys, options = {}) {
    const list = Array.isArray(keys) ? keys.map(entry => String(entry)) : []
    if (list.length < 2 || list.length > 6) throw fail('INVALID_ARGS', 'hotkey needs between 2 and 6 keys, for example ["ctrl", "shift", "k"]')
    throwIfAborted(options.signal)
    const normalized = list.map(normalizeKeyName)
    const codes = normalized.map(keycodeOf)
    if (codes.every(code => code !== undefined)) {
      await ensureDaemon(options.signal)
      const args = ['key', '-d', '30']
      for (const code of codes) args.push(`${code}:1`)
      for (const code of [...codes].reverse()) args.push(`${code}:0`)
      for (const code of codes) heldKeys.add(code)
      try {
        await ydotool(args, { timeoutMs: 10000, signal: options.signal })
      } catch (error) {
        await releaseAll({ quiet: true, signal: undefined })
        throw abortOrPause(error, options.signal)
      }
      for (const code of codes) heldKeys.delete(code)
      return `hotkey ${normalized.join('+')}`
    }
    const main = normalized[normalized.length - 1]
    const modifiers = normalized.slice(0, -1).map(entry => WTYPE_MODIFIERS[entry.toLowerCase()])
    if (modifiers.some(modifier => modifier === undefined)) {
      throw fail('INVALID_ARGS', `hotkey: unknown modifier in ${JSON.stringify(list)}; use ctrl, shift, alt or super`)
    }
    const args = []
    for (const modifier of modifiers) args.push('-M', modifier)
    args.push('-k', keysymOf(main))
    for (const modifier of [...modifiers].reverse()) args.push('-m', modifier)
    try {
      await exec('wtype', args, { timeoutMs: 8000, signal: options.signal })
    } catch (error) {
      if (options.signal?.aborted) throw abortOrPause(error, options.signal)
      throw fail('INPUT_UNAVAILABLE', `hotkey failed: ${String(error?.message ?? error).slice(0, 240)}`)
    }
    return `hotkey ${normalized.join('+')}`
  }

  /** Read text from the clipboard. */
  async function clipboardRead(options = {}) {
    throwIfAborted(options.signal)
    let text
    try {
      text = await exec('wl-paste', ['--no-newline'], { timeoutMs: 5000, signal: options.signal })
    } catch (error) {
      const message = String(error?.message ?? error)
      const stderr = String(error?.stderr ?? '')
      // wl-paste exits 1 with "Nothing is copied" when the clipboard is empty;
      // that is an empty clipboard, not a backend failure.
      if ((error?.code === 1 || /exited with code 1/.test(message)) && /Nothing is copied/i.test(`${message} ${stderr}`)) return ''
      throw fail('CLIPBOARD_ERROR', `wl-paste failed: ${message.slice(0, 240)}`)
    }
    const limit = 100000
    if (typeof text === 'string' && text.length > limit) {
      return `${text.slice(0, limit)}\n...[truncated ${text.length - limit} chars]`
    }
    return text
  }

  /**
   * Write text to the clipboard. wl-copy stays alive as the selection owner, so
   * we do not wait for it to exit; we only detect an early failure.
   */
  async function clipboardWrite(text, options = {}) {
    const payload = Buffer.from(String(text ?? ''), 'utf8')
    throwIfAborted(options.signal)
    const result = await new Promise((resolve, reject) => {
      let settled = false
      let stderr = ''
      let child
      try {
        child = spawnImpl('wl-copy', [], { stdio: ['pipe', 'ignore', 'pipe'], detached: true })
      } catch (error) {
        reject(error)
        return
      }
      const done = (error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (error === undefined) resolve(true)
        else reject(error)
      }
      const timer = setTimeout(() => {
        if (settled) return
        done(undefined)
        child.unref?.()
      }, 200)
      child.stderr?.on('data', chunk => {
        stderr += String(chunk)
      })
      child.on('error', error => {
        const missing = error?.code === 'ENOENT'
        done(fail('CLIPBOARD_ERROR', missing ? 'wl-copy is not installed or not on PATH (install wl-clipboard)' : `wl-copy failed: ${error.message}`))
      })
      child.on('exit', (code, signal) => {
        if (settled) return
        child.unref?.()
        if (code === 0) done(undefined)
        else done(fail('CLIPBOARD_ERROR', `wl-copy exited with ${code ?? signal}${stderr.trim() === '' ? '' : `: ${stderr.trim().slice(0, 200)}`}`))
      })
      child.stdin?.on('error', () => {})
      child.stdin?.end(payload)
      options.signal?.addEventListener('abort', () => {
        try {
          child.kill('SIGKILL')
        } catch {
          // already gone
        }
        done(fail('ABORTED', 'clipboard write cancelled'))
      }, { once: true })
    })
    return result
  }

  /**
   * Release every held button/key. Never throws; returns what was released.
   * @param {{quiet?: boolean, signal?: AbortSignal}} [options]
   */
  async function releaseAll(options = {}) {
    const buttons = [...heldButtons]
    const keys = [...heldKeys]
    const released = []
    let error
    if (buttons.length > 0 || keys.length > 0) {
      try {
        const problem = inputProblem()
        if (problem !== undefined) throw fail(problem.code, problem.message)
        if (!(await daemonAlive(800))) await ensureDaemon(options.signal)
        for (const button of buttons) {
          await ydotool(['click', buttonOf(button).up], { timeoutMs: 3000 })
          heldButtons.delete(button)
          released.push(`button:${button}`)
        }
        for (const code of keys) {
          await ydotool(['key', `${code}:0`], { timeoutMs: 3000 })
          heldKeys.delete(code)
          released.push(`key:${code}`)
        }
      } catch (failure) {
        // Do not clear the sets: entries are removed one by one as their
        // release succeeds, so a retry can release whatever is still stuck.
        error = typeof failure?.code === 'string'
          ? failure
          : fail('INPUT_UNAVAILABLE', `could not release held input: ${String(failure?.message ?? failure).slice(0, 240)}`)
      }
    }
    if (error !== undefined && options.quiet !== true) {
      throw fail('INPUT_UNAVAILABLE', `could not release held input: ${String(error?.message ?? error).slice(0, 240)}`)
    }
    return { released, error: error === undefined ? undefined : String(error?.message ?? error) }
  }

  /** Input state for status and the panel. */
  async function status() {
    const now = Date.now()
    if (statusCache !== undefined && now - statusCache.ts < 2500) return statusCache.value
    const uinput = checkUinputAccess(uinputPath)
    let daemonState = 'unavailable'
    if (uinput.ok) daemonState = (await daemonAlive(700).catch(() => false)) ? 'running' : 'stopped'
    let hint = SETUP_HINT
    if (!uinput.ok) hint = `${uinput.reason}. ${SETUP_HINT}`
    else if (resolveOnPath('ydotoold', env) === undefined || resolveOnPath('ydotool', env) === undefined) {
      daemonState = 'unavailable'
      hint = 'ydotool/ydotoold are not installed or not on PATH; pointer buttons and key holds are unavailable. Install ydotool (1.0.4+).'
    } else if (daemonState === 'stopped') {
      hint = 'Pointer input is available; the private ydotoold starts on the first click, drag, scroll or key hold.'
    } else hint = undefined
    const value = { uinput: uinput.ok, daemon: daemonState, hint }
    statusCache = { ts: now, value }
    return value
  }

  /** Release inputs and close the daemon we started. */
  async function shutdown() {
    try {
      await releaseAll({ quiet: true })
    } catch {
      // best effort
    }
    const owned = daemonOwned
    if (owned && daemon !== undefined) {
      untrackOwnedDaemon(daemon)
      try {
        daemon.kill('SIGTERM')
      } catch {
        // already gone
      }
    }
    daemon = undefined
    daemonOwned = false
    if (owned && existsSync(socketPath)) {
      try {
        rmSync(socketPath, { force: true })
      } catch {
        // socket may already be gone
      }
    }
    statusCache = undefined
  }

  return {
    status,
    click,
    drag,
    scroll,
    typeText,
    keyEvent,
    hotkey,
    clipboardRead,
    clipboardWrite,
    moveMouse,
    releaseAll,
    shutdown,
    ensureDaemon,
    daemonAlive,
    /** test hook: current held inputs */
    _held: () => ({ buttons: [...heldButtons], keys: [...heldKeys] }),
  }
}
