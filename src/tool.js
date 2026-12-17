/**
 * The `desktop` tool: the model-facing contract and the action dispatcher.
 *
 * One registration with an `action` enum groups the desktop operations. Each
 * action validates its own arguments (the Harness does not validate arguments
 * of a tool registered directly with `ctx.tools.register`), then resolves an
 * explicit target and a fresh observation where the action needs one.
 *
 * Safety rules enforced here (not only documented):
 *   - an invalid selector is an error, never a silent fallback to the active
 *     window (1.0 closed the active window on a bogus `window_id`);
 *   - pointer actions and target-less keyboard actions need an unconsumed
 *     screenshot from the same session; a capture is consumed by the action;
 *   - the active window and its geometry must still match the capture
 *     (FOREGROUND_CHANGED / WINDOW_CHANGED / CAPTURE_STALE);
 *   - explicit targets focus and verify the window before acting;
 *   - `close`/`focus` require an explicit target;
 *   - `launch` only runs autonomous bare allowlisted binaries; `blender_exec`
 *     verifies through a result file, captures before restoring focus, and
 *     reports BLENDER_OK / BLENDER_ERROR / BLENDER_TIMEOUT.
 *
 * @module dsh-desktop-hyprland/tool
 */
import { readFileSync, readlinkSync } from 'node:fs'
import { runBlenderExec } from './blender.js'
import { fail, combineSignals, pauseError } from './errors.js'
import { geometryChanged, geometryOf, insideWindow, mapPoint } from './geometry.js'
import { planLaunch } from './launch.js'
import { assertConsentTarget, clearConsent, hasConsentRecord } from './pending-consent.js'
import { sleep } from './proc.js'
import { sessionKeyOf } from './state.js'
import { appKeyOf, findWindow, hasSelector, resolveWindow, selectorFromArgs, describeCandidates } from './windows.js'

export const TOOL_NAME = 'desktop'

/** How long `close` waits for the target window to disappear before failing. */
export const CLOSE_WAIT_MS = 700

/** Version reported by `status`; read from package.json so it cannot drift. */
export const PLUGIN_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version ?? '0.0.0'
  } catch {
    return '0.0.0'
  }
})()

export const ACTIONS = [
  'status',
  'screenshot',
  'windows',
  'apps',
  'focus',
  'click',
  'drag',
  'scroll',
  'move',
  'type',
  'key',
  'hotkey',
  'launch',
  'close',
  'clipboard',
  'workspaces',
  'wait',
  'release_all',
  'blender_exec',
]

const SCREENSHOT = {
  type: 'object',
  additionalProperties: false,
  properties: {
    text: { type: 'string' },
    image: {
      type: 'object',
      additionalProperties: false,
      properties: {
        attachmentId: { type: 'string' },
        mediaType: { type: 'string' },
        bytes: { type: 'integer' },
        width: { type: 'integer' },
        height: { type: 'integer' },
        name: { type: 'string' },
      },
    },
  },
  required: ['text'],
}

const DESCRIPTION = `Operate the Hyprland desktop natively: screenshots, windows/apps, focus, pointer, click, drag, scroll, type, keys, hotkeys, clipboard, workspaces, launch/close, and Python in an open Blender console. Screenshots are attached as images. An action result reports what was dispatched, not that the UI changed: observe and verify with a fresh screenshot or an external file.

Coordinates: pointer actions default to space:"image" = pixels of the last attached screenshot; space:"screen" = logical Hyprland layout pixels (window at/size, monitor at/size); space:"window" = local pixels 0..width-1/0..height-1 of the target window (clamped to the last pixel). A screenshot is required before pointer actions and before keyboard actions that do not name a target; the action consumes it, so take a fresh screenshot before the next action. If the focused window or its geometry changed since the screenshot, the action fails (FOREGROUND_CHANGED / WINDOW_CHANGED / CAPTURE_STALE) instead of acting on the wrong app.

Targets: pass window_id (hex address from "windows"), app (window class, exact, case-insensitive) or title (substring). focus and close require an explicit target. Other actions default to the active window; naming a target focuses and verifies that window first. screenshot with a target focuses and captures that window. Take a fresh screenshot after focus, launch, close or a workspace change.

Consent: in the default appAccess:"ask" mode the user must allow each app once per session; the approval offers allow for this session, always allow, deny and always deny. In "autonomous" mode the user watches the Live desktop panel. "launch" is autonomous only for a single bare binary name on the allowlist; arguments, paths and unknown binaries need approval, and the prompt shows the full command. blender_exec needs approval unless blenderExec:"allow". The user can stop the tool from the panel; if it refuses with PAUSED, ask the user to resume it instead of retrying.

Blender: prefer blender_exec over clicking menus. It focuses Blender, opens the Python console (Shift+F4), runs your script with stdout/stderr/traceback captured into a result file, waits for that file, captures Blender before restoring focus, and returns BLENDER_OK, BLENDER_ERROR or BLENDER_TIMEOUT. Verify with the result, not the screenshot.

Actions: status, screenshot, windows, apps, focus, click, drag, scroll, move, type, key (press/down/up), hotkey, clipboard (read/write), workspaces (list/switch/move), wait, release_all, launch, close, blender_exec. Errors start with a stable CODE (CAPTURE_REQUIRED, WINDOW_NOT_FOUND, APP_DENIED, ...): follow the message and re-observe instead of retrying blindly.`

const PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  properties: {
    action: {
      type: 'string',
      enum: ACTIONS,
      description:
        'status: plugin, input and display state. screenshot: capture the screen (or the target window) and attach it. windows: list windows. apps: list applications. focus: focus one window (target required). click/drag/scroll/move: pointer actions (screenshot first). type: type text. key: press, hold or release one key. hotkey: press a combination. launch: start a program. close: close a window (target required). clipboard: read or write the clipboard. workspaces: list, switch or move a window. wait: wait a few ms. release_all: release held keys/buttons. blender_exec: run Python in the open Blender console and verify by result file.',
    },
    x: { type: 'number', description: 'Pointer X (default space:"image": pixels of the last screenshot).' },
    y: { type: 'number', description: 'Pointer Y (default space:"image").' },
    from_x: { type: 'number', description: 'Drag start X.' },
    from_y: { type: 'number', description: 'Drag start Y.' },
    to_x: { type: 'number', description: 'Drag end X.' },
    to_y: { type: 'number', description: 'Drag end Y.' },
    space: {
      type: 'string',
      enum: ['image', 'screen', 'window'],
      description: 'Coordinate space: "image" (default) = pixels of the last screenshot; "screen" = logical layout pixels; "window" = local pixels of the target window (0..width-1, 0..height-1; clamped).',
    },
    button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Mouse button, default left.' },
    count: { type: 'integer', minimum: 1, maximum: 3, description: 'Click count, default 1 (2 for double click).' },
    hold_ms: { type: 'integer', minimum: 0, maximum: 5000, description: 'For click: hold the button this many ms (count must be 1).' },
    duration_ms: { type: 'integer', minimum: 50, maximum: 5000, description: 'For drag: duration in ms, default 350.' },
    dx: { type: 'integer', minimum: -30, maximum: 30, description: 'Horizontal scroll notches; positive scrolls right.' },
    dy: { type: 'integer', minimum: -30, maximum: 30, description: 'Vertical scroll notches; positive scrolls down.' },
    text: { type: 'string', description: 'For type: text to type (max 8000 chars). For clipboard write: payload (max 100000 chars).' },
    key: { type: 'string', description: 'For key: key name, e.g. Return, Escape, Tab, space, F4, g, Page_Up.' },
    event: { type: 'string', enum: ['press', 'down', 'up'], description: 'Key event, default press. down/up hold and release one key; release_all releases held inputs.' },
    keys: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 6, description: 'For hotkey: 2-6 key names, modifiers first, e.g. ["shift","F4"].' },
    submit: { type: 'boolean', description: 'For type: press Return after the text.' },
    command: { type: 'string', description: 'For launch: executable with optional arguments, e.g. "blender" or "firefox --new-window URL". Only a bare allowlisted name runs without approval.' },
    clipboard_action: { type: 'string', enum: ['read', 'write'], description: 'Clipboard operation, default read.' },
    workspace: { type: 'integer', minimum: 1, maximum: 1000, description: 'Workspace id for action "workspaces": switch to it alone, or combine with a target window to move it.' },
    ms: { type: 'integer', minimum: 0, maximum: 10000, description: 'For wait: milliseconds to wait, default 500.' },
    script: { type: 'string', description: 'For blender_exec: Python source (max 20000 chars); runs in the open Blender instance with stdout/stderr/traceback captured to a result file.' },
    restore_area: { type: 'boolean', description: 'For blender_exec: return Blender to the 3D viewport (Shift+F5) after running. Default false.' },
    window_id: { type: 'string', description: 'Target window address from action "windows", e.g. "0x55b547eeba30".' },
    app: { type: 'string', description: 'Target application: exact window class (case-insensitive), e.g. "firefox" or "Blender".' },
    title: { type: 'string', description: 'Target window title substring (case-insensitive).' },
  },
  required: ['action'],
}

const ACTION_KEYS = {
  status: [],
  screenshot: ['window_id', 'app', 'title'],
  windows: ['app', 'title'],
  apps: [],
  focus: ['window_id', 'app', 'title'],
  click: ['x', 'y', 'space', 'button', 'count', 'hold_ms', 'window_id', 'app', 'title'],
  drag: ['from_x', 'from_y', 'to_x', 'to_y', 'space', 'button', 'duration_ms', 'window_id', 'app', 'title'],
  scroll: ['x', 'y', 'dx', 'dy', 'space', 'window_id', 'app', 'title'],
  move: ['x', 'y', 'space', 'window_id', 'app', 'title'],
  type: ['text', 'submit', 'window_id', 'app', 'title'],
  key: ['key', 'event', 'window_id', 'app', 'title'],
  hotkey: ['keys', 'window_id', 'app', 'title'],
  launch: ['command'],
  close: ['window_id', 'app', 'title'],
  clipboard: ['clipboard_action', 'text'],
  workspaces: ['workspace', 'window_id', 'app', 'title'],
  wait: ['ms'],
  release_all: [],
  blender_exec: ['script', 'restore_area', 'window_id', 'app', 'title'],
}

function truncate(value, limit = 80) {
  const text = String(value ?? '')
  return text.length > limit ? `${text.slice(0, Math.max(0, limit - 1))}…` : text
}

/**
 * Validate and normalize raw model arguments. Throws INVALID_ARGS / TARGET_REQUIRED.
 * @param {unknown} raw
 * @returns {object} normalized args with defaults.
 */
export function validateArgs(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw fail('INVALID_ARGS', 'arguments must be an object')
  const action = raw.action
  if (typeof action !== 'string' || action === '') throw fail('INVALID_ARGS', 'action is required (a string)')
  if (!ACTIONS.includes(action)) throw fail('UNKNOWN_ACTION', `unknown action ${JSON.stringify(action)}; valid actions: ${ACTIONS.join(', ')}`)
  const allowed = new Set(ACTION_KEYS[action])
  const unknown = Object.keys(raw).filter(key => key !== 'action' && !allowed.has(key))
  if (unknown.length > 0) {
    throw fail('INVALID_ARGS', `unknown argument${unknown.length > 1 ? 's' : ''} ${unknown.map(key => JSON.stringify(key)).join(', ')} for action "${action}" (allowed besides action: ${[...allowed].join(', ') || 'none'})`)
  }
  const args = { action }

  const number = (key, options = {}) => {
    const value = raw[key]
    if (value === undefined) {
      if (options.required === true) throw fail('INVALID_ARGS', `${key} is required for action "${action}"`)
      return undefined
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) throw fail('INVALID_ARGS', `${key} must be a finite number`)
    if (options.integer === true && !Number.isInteger(value)) throw fail('INVALID_ARGS', `${key} must be an integer`)
    if (options.min !== undefined && value < options.min) throw fail('INVALID_ARGS', `${key} must be >= ${options.min}`)
    if (options.max !== undefined && value > options.max) throw fail('INVALID_ARGS', `${key} must be <= ${options.max}`)
    return value
  }
  const string = (key, options = {}) => {
    const value = raw[key]
    if (value === undefined) {
      if (options.required === true) throw fail('INVALID_ARGS', `${key} is required for action "${action}"`)
      return undefined
    }
    if (typeof value !== 'string') throw fail('INVALID_ARGS', `${key} must be a string`)
    const trimmed = options.trim === true ? value.trim() : value
    if (options.nonEmpty === true && trimmed === '') throw fail('INVALID_ARGS', `${key} must not be empty`)
    if (options.max !== undefined && value.length > options.max) throw fail('INVALID_ARGS', `${key} must be at most ${options.max} characters`)
    return trimmed
  }
  const bool = (key, fallback) => {
    const value = raw[key]
    if (value === undefined) return fallback
    if (typeof value !== 'boolean') throw fail('INVALID_ARGS', `${key} must be true or false`)
    return value
  }
  const oneOf = (key, allowedValues, fallback) => {
    const value = raw[key]
    if (value === undefined) return fallback
    if (!allowedValues.includes(value)) throw fail('INVALID_ARGS', `${key} must be one of ${allowedValues.join(', ')}`)
    return value
  }

  // Selectors: strict types; window_id is a hex address string, never a number.
  if (raw.window_id !== undefined) {
    if (typeof raw.window_id !== 'string' || !/^0x[0-9a-fA-F]+$/.test(raw.window_id)) {
      const hint = typeof raw.window_id === 'number'
        ? 'window_id must be a hexadecimal address string such as "0x55b547eeba30", not a number; list windows with action "windows"'
        : 'window_id must be a hexadecimal address string such as "0x55b547eeba30"; list windows with action "windows"'
      throw fail('INVALID_ARGS', hint)
    }
    args.window_id = raw.window_id
  }
  if (raw.app !== undefined) args.app = string('app', { required: true, nonEmpty: true, trim: true, max: 200 })
  if (raw.title !== undefined) args.title = string('title', { required: true, nonEmpty: true, trim: true, max: 500 })
  if (args.window_id !== undefined && (args.app !== undefined || args.title !== undefined)) {
    throw fail('INVALID_ARGS', 'use either window_id or app/title, not both')
  }

  if (action === 'focus' || action === 'close') {
    if (!hasSelector(args)) {
      throw fail('TARGET_REQUIRED', `${action} needs an explicit target: pass window_id, app or title (see action "windows")`)
    }
  }

  switch (action) {
    case 'screenshot':
    case 'windows':
    case 'apps':
    case 'status':
    case 'release_all':
      break
    case 'focus':
    case 'close':
      break
    case 'click':
      args.x = number('x', { required: true })
      args.y = number('y', { required: true })
      args.space = oneOf('space', ['image', 'screen', 'window'], 'image')
      args.button = oneOf('button', ['left', 'right', 'middle'], 'left')
      args.count = number('count', { integer: true, min: 1, max: 3 }) ?? 1
      args.hold_ms = number('hold_ms', { integer: true, min: 0, max: 5000 }) ?? 0
      if (args.hold_ms > 0 && args.count !== 1) throw fail('INVALID_ARGS', 'hold_ms only applies to a single click (count=1)')
      break
    case 'drag':
      args.from_x = number('from_x', { required: true })
      args.from_y = number('from_y', { required: true })
      args.to_x = number('to_x', { required: true })
      args.to_y = number('to_y', { required: true })
      args.space = oneOf('space', ['image', 'screen', 'window'], 'image')
      args.button = oneOf('button', ['left', 'right', 'middle'], 'left')
      args.duration_ms = number('duration_ms', { integer: true, min: 50, max: 5000 }) ?? 350
      break
    case 'scroll': {
      const hasX = raw.x !== undefined
      const hasY = raw.y !== undefined
      if (hasX !== hasY) throw fail('INVALID_ARGS', 'scroll takes both x and y, or neither (scroll at the current pointer)')
      if (hasX) {
        args.x = number('x', { required: true })
        args.y = number('y', { required: true })
      }
      args.dx = number('dx', { integer: true, min: -30, max: 30 }) ?? 0
      args.dy = number('dy', { integer: true, min: -30, max: 30 }) ?? 0
      if (args.dx === 0 && args.dy === 0) throw fail('INVALID_ARGS', 'scroll needs dx or dy different from 0')
      args.space = oneOf('space', ['image', 'screen', 'window'], 'image')
      break
    }
    case 'move':
      args.x = number('x', { required: true })
      args.y = number('y', { required: true })
      args.space = oneOf('space', ['image', 'screen', 'window'], 'image')
      break
    case 'type':
      args.text = string('text', { required: true, nonEmpty: true, max: 8000 })
      args.submit = bool('submit', false)
      break
    case 'key':
      args.key = string('key', { required: true, nonEmpty: true, trim: true, max: 40 })
      args.event = oneOf('event', ['press', 'down', 'up'], 'press')
      break
    case 'hotkey': {
      if (!Array.isArray(raw.keys) || raw.keys.length < 2 || raw.keys.length > 6) {
        throw fail('INVALID_ARGS', 'hotkey needs keys: an array of 2 to 6 key names, modifiers first, e.g. ["shift","F4"]')
      }
      for (const entry of raw.keys) {
        if (typeof entry !== 'string' || entry.trim() === '' || entry.length > 40) throw fail('INVALID_ARGS', 'every hotkey entry must be a non-empty string')
      }
      args.keys = raw.keys.map(entry => entry.trim())
      break
    }
    case 'launch':
      args.command = string('command', { required: true, nonEmpty: true, trim: true, max: 512 })
      break
    case 'clipboard':
      args.clipboard_action = oneOf('clipboard_action', ['read', 'write'], 'read')
      if (args.clipboard_action === 'write') {
        args.text = string('text', { required: true, max: 100000 })
      } else if (raw.text !== undefined) {
        throw fail('INVALID_ARGS', 'clipboard read does not take text; use clipboard_action:"write"')
      }
      break
    case 'workspaces': {
      const hasTarget = hasSelector(args)
      if (raw.workspace !== undefined) args.workspace = number('workspace', { integer: true, min: 1, max: 1000 })
      if (hasTarget && args.workspace === undefined) {
        throw fail('INVALID_ARGS', 'workspaces: pass workspace alone to switch, or a target plus workspace to move a window; pass neither to list')
      }
      break
    }
    case 'wait':
      args.ms = number('ms', { integer: true, min: 0, max: 10000 }) ?? 500
      break
    case 'blender_exec':
      args.script = string('script', { required: true, nonEmpty: true, max: 20000 })
      args.restore_area = bool('restore_area', false)
      break
    default:
      throw fail('UNKNOWN_ACTION', `unknown action ${JSON.stringify(action)}`)
  }
  return args
}

/**
 * Build the tool definition.
 * @param {{ctx: object, config: object, state: object, capture: object, input: object, hypr: object}} deps
 */
export function createTool({ ctx, config, state, capture, input, hypr, env }) {
  const launchEnv = env ?? process.env
  /** Rich content (attached image) per execution, applied only if the result survives. */
  const pendingContent = new WeakMap()
  let captureCounter = 0

  function sessionOf(exec) {
    return state.session(sessionKeyOf(exec))
  }

  function consumeCapture(session) {
    if (session.capture !== undefined) session.capture.consumed = true
  }

  function selectorOf(args) {
    return selectorFromArgs(args)
  }

  async function activeOrFail(signal) {
    const active = await hypr.activeWindow({ signal }).catch(error => {
      if (signal?.aborted) throw error
      return undefined
    })
    if (active === undefined) throw fail('WINDOW_NOT_FOUND', 'no active window; list windows with action "windows" and pass window_id, app or title')
    return active
  }

  /** Put the pointer back after an operation whose focus change warped it. */
  async function restorePointer(position, signal) {
    if (position === undefined) return
    try {
      await input.moveMouse(position.x, position.y, { signal, nudge: false })
    } catch (error) {
      if (signal?.aborted) throw error
      // Restoring the pointer is a courtesy; the focus change already happened.
    }
  }

  async function focusAndVerify(id, signal) {
    // If the target is already active, do not dispatch focus: that would warp
    // the pointer and pay a waitForActive poll for nothing (the common case
    // when the agent uses the active window or repeats a selector).
    const current = await hypr.activeWindow({ signal }).catch(error => {
      if (signal?.aborted) throw error
      return undefined
    })
    if (current !== undefined && String(current.id).toLowerCase() === String(id).toLowerCase()) return current
    // Hyprland's Lua focus dispatcher warps the pointer to the centre of the
    // focused window. Save the user's pointer and put it back so focusing (or
    // taking a window screenshot) does not move the mouse.
    const pointerBefore = await hypr.cursorPosition({ signal }).catch(error => {
      if (signal?.aborted) throw error
      return undefined
    })
    try {
      await hypr.focusWindow(id, { signal })
    } catch (error) {
      if (signal?.aborted) throw error
      throw fail('WINDOW_CHANGED', `could not focus window ${id}: ${String(error?.message ?? error).slice(0, 200)}`)
    }
    const active = await hypr.waitForActive(id, { timeoutMs: 1500, signal })
    if (active === undefined) {
      throw fail('WINDOW_CHANGED', `window ${id} did not become active (it may be on another workspace or fullscreen); list windows and retry`)
    }
    await restorePointer(pointerBefore, signal)
    return active
  }

  /** Verify that a capture belongs to the target (or the still-active window). */
  function assertCaptureFor(cap, target, explicit) {
    if (cap.kind === 'window') {
      if (cap.targetId !== target.id) {
        if (explicit) {
          throw fail('CAPTURE_STALE', `the last screenshot was of ${cap.targetApp ?? 'another window'} (${cap.targetId}); take a screenshot of ${target.app} "${truncate(target.title, 60)}" first`)
        }
        throw fail('FOREGROUND_CHANGED', `the active window is now ${target.app} "${truncate(target.title, 60)}", not the window in the last screenshot (${cap.targetApp ?? 'unknown'}); take a new screenshot`)
      }
      if (geometryChanged(cap.targetGeom, target)) {
        if (explicit) throw fail('CAPTURE_STALE', 'the target window moved or resized since the screenshot; take a new screenshot')
        throw fail('WINDOW_CHANGED', 'the window moved or resized since the screenshot; take a new screenshot')
      }
      return
    }
    if (cap.activeId !== target.id) {
      if (explicit) {
        throw fail('CAPTURE_STALE', `the last screenshot was of ${cap.activeApp ?? 'another window'} (${cap.activeId ?? 'none'}); take a screenshot of ${target.app} "${truncate(target.title, 60)}" first`)
      }
      throw fail('FOREGROUND_CHANGED', `the active window changed from ${cap.activeApp ?? 'unknown'} to ${target.app} "${truncate(target.title, 60)}" since the screenshot; take a new screenshot`)
    }
    if (geometryChanged(cap.activeGeom, target)) {
      if (explicit) throw fail('CAPTURE_STALE', 'the target window moved or resized since the screenshot; take a new screenshot')
      throw fail('WINDOW_CHANGED', 'the active window moved or resized since the screenshot; take a new screenshot')
    }
  }

  /** Monitors used to validate space:"screen"; empty/failed listing fails closed. */
  async function screenMonitors(args, signal) {
    if (args.space !== 'screen') return []
    const monitors = await hypr.listMonitors({ signal }).catch(error => {
      if (signal?.aborted) throw error
      return []
    })
    if (monitors.length === 0) {
      throw fail('COORDINATES_OUT_OF_BOUNDS', 'screen coordinates need at least one active monitor; Hyprland reported none')
    }
    return monitors
  }

  /**
   * Pointer actions must land inside the target window's rectangle that consent
   * was given for. This is a geometric guard, not hit-testing: an overlay,
   * popup or layer surface on top of the target (or a floating window covering
   * part of it) can still receive the event; see docs/SECURITY-MODEL.md.
   */
  function assertPointInTarget(point, target, space) {
    if (insideWindow(point, target)) return
    const where = `${target.app} "${truncate(target.title, 60)}" [${target.id}] (${target.x},${target.y} ${target.width}x${target.height})`
    throw fail(
      'COORDINATES_OUTSIDE_TARGET',
      `logical (${Math.round(point.x)}, ${Math.round(point.y)}) is outside the target window ${where}; take a screenshot of that window and use space:"image" or space:"window", or select the window you mean to act on (space was "${space ?? 'image'}")`,
    )
  }

  /** Validate capture + target for pointer actions; explicit targets are focused. */
  async function pointerContext(args, exec, signal) {
    const selector = selectorOf(args)
    const explicit = hasSelector(selector)
    const session = sessionOf(exec)
    const cap = session.capture
    if (cap === undefined || cap.consumed === true) {
      throw fail('CAPTURE_REQUIRED', 'take a fresh screenshot before a pointer action; the last capture is missing or was already consumed by an earlier action')
    }
    if (explicit) {
      let target = await resolveWindow(hypr, selector, { action: args.action })
      // The approval hook approved an app for this execution; if the selector
      // now resolves to a different app, refuse before touching focus/input.
      assertConsentTarget(exec, target, args.action)
      // Check the capture BEFORE focusing the target: a stale capture should not
      // steal focus.
      assertCaptureFor(cap, target, true)
      target = await focusAndVerify(target.id, signal)
      assertConsentTarget(exec, target, args.action)
      assertCaptureFor(cap, target, true)
      return { session, cap, target }
    }
    const target = await activeOrFail(signal)
    assertConsentTarget(exec, target, args.action)
    assertCaptureFor(cap, target, false)
    return { session, cap, target }
  }

  /** Validate capture + target for keyboard actions; explicit targets are focused. */
  async function keyboardContext(args, exec, signal) {
    const selector = selectorOf(args)
    const explicit = hasSelector(selector)
    const session = sessionOf(exec)
    const cap = session.capture
    let target
    if (explicit) {
      target = await resolveWindow(hypr, selector, { action: args.action })
      assertConsentTarget(exec, target, args.action)
      target = await focusAndVerify(target.id, signal)
      assertConsentTarget(exec, target, args.action)
      consumeCapture(session)
      return { session, target }
    }
    if (cap === undefined || cap.consumed === true) {
      throw fail('CAPTURE_REQUIRED', 'take a fresh screenshot before typing or pressing keys without an explicit target; the last capture is missing or was already consumed')
    }
    target = await activeOrFail(signal)
    assertConsentTarget(exec, target, args.action)
    assertCaptureFor(cap, target, false)
    consumeCapture(session)
    return { session, target }
  }

  async function assertImagesUsable(exec) {
    const llm = ctx.get('llm')
    if (llm === undefined || typeof llm.resolveModelInfo !== 'function') return
    const routed = exec?.agent?.session?.requestHeader?.()?.config
    const provider = routed?.provider ?? exec?.agent?.options?.provider
    const model = routed?.model ?? exec?.agent?.options?.model
    if (provider === undefined || model === undefined) return
    try {
      const info = await llm.resolveModelInfo(provider, model, exec.signal)
      if (Array.isArray(info?.inputModalities) && !info.inputModalities.includes('image')) {
        throw fail('MODEL_DOES_NOT_SUPPORT_IMAGES', `the model ${provider}/${model} does not accept images; cannot return a screenshot here`)
      }
    } catch (error) {
      if (error?.code === 'MODEL_DOES_NOT_SUPPORT_IMAGES') throw error
      // A failure to resolve model info does not block the capture.
    }
  }

  async function attachmentsService() {
    const attachments = ctx.get('attachments')
    if (attachments === undefined || typeof attachments.saveImage !== 'function') {
      throw fail('SCREENSHOT_FAILED', 'the attachments service is not mounted; cannot deliver the screenshot')
    }
    return attachments
  }

  function imageValueOf(ref) {
    return {
      attachmentId: ref.attachmentId,
      mediaType: ref.mediaType,
      bytes: ref.bytes,
      width: ref.width,
      height: ref.height,
      ...(ref.name === undefined ? {} : { name: ref.name }),
    }
  }

  function coordinateHint(cap, ref) {
    const fx = cap.width / ref.width
    const fy = cap.height / ref.height
    const factor = Math.abs(fx - fy) < 0.02 ? `factor ${fx.toFixed(2)}` : `factor x${fx.toFixed(2)}, y${fy.toFixed(2)}`
    return `logical region (${Math.round(cap.x)},${Math.round(cap.y)}) ${Math.round(cap.width)}x${Math.round(cap.height)}; image ${ref.width}x${ref.height} (${factor})`
  }

  /** Capture the focused monitor (or all outputs) and attach it. */
  async function captureScreenShot(exec, { signal, store = true }) {
    await assertImagesUsable(exec)
    let monitors
    try {
      monitors = await hypr.listMonitors({ signal })
    } catch (error) {
      if (signal?.aborted) throw error
      throw fail('SCREENSHOT_FAILED', `could not list monitors: ${String(error?.message ?? error).slice(0, 200)}`)
    }
    if (!Array.isArray(monitors) || monitors.length === 0) {
      throw fail('SCREENSHOT_FAILED', 'Hyprland reported no active monitors; cannot take a screen capture or map logical coordinates. Check the compositor and retry.')
    }
    const monitor = monitors.find(entry => entry.focused === true) ?? monitors[0]
    const data = await capture.captureScreen({ monitor, monitors, width: config.modelImageWidth, signal })
    const attachments = await attachmentsService()
    const ref = await attachments.saveImage({ data: data.jpeg, mediaType: 'image/jpeg', name: `dsh-desktop-${Date.now()}.jpg` })
    const active = await hypr.activeWindow({ signal }).catch(error => {
      if (signal?.aborted) throw error
      return undefined
    })
    const region = data.region ?? { x: 0, y: 0, width: ref.width, height: ref.height }
    const cap = {
      id: `${Date.now().toString(36)}-${++captureCounter}`,
      ts: Date.now(),
      kind: 'screen',
      x: Number(region.x ?? 0),
      y: Number(region.y ?? 0),
      width: Number(region.width ?? ref.width),
      height: Number(region.height ?? ref.height),
      imageWidth: ref.width,
      imageHeight: ref.height,
      monitor: data.monitor?.name,
      activeId: active?.id,
      activeApp: active?.app,
      activeTitle: active?.title,
      activeGeom: geometryOf(active),
      targetId: undefined,
      targetApp: undefined,
      targetTitle: undefined,
      targetGeom: undefined,
      consumed: false,
    }
    const session = sessionOf(exec)
    if (store) {
      session.capture = cap
      state.lastCapture = { id: cap.id, ts: cap.ts, kind: cap.kind, imageWidth: ref.width, imageHeight: ref.height, activeApp: cap.activeApp ?? null }
    }
    const activeText = active === undefined
      ? 'no active window'
      : `${active.app} "${truncate(active.title, 80)}" [${active.id}] ws ${active.workspace}`
    const text = [
      `Screenshot: screen ${cap.monitor === undefined ? 'all outputs' : `"${cap.monitor}"`} — ${coordinateHint(cap, ref)}.`,
      `Active window: ${activeText}.`,
      'Coordinates: space:"image" (default) = pixels of this image; space:"screen" = logical layout pixels; space:"window" = local pixels of a target window.',
      'The next pointer or keyboard action consumes this screenshot; take a new one before acting again.',
      'Read the "image" field of the result if your client shows it; the text above is enough to locate things.',
    ].join('\n')
    return { text, image: imageValueOf(ref), content: [{ type: 'text', text }, { type: 'image', attachment: ref }], capture: cap }
  }

  /** Capture one focused window's logical rectangle and attach it. */
  async function captureWindowShot(exec, target, { signal, store = true }) {
    await assertImagesUsable(exec)
    const data = await capture.captureWindow(target, { width: config.modelImageWidth, signal })
    const attachments = await attachmentsService()
    const ref = await attachments.saveImage({ data: data.jpeg, mediaType: 'image/jpeg', name: `dsh-desktop-${Date.now()}.jpg` })
    const active = await hypr.activeWindow({ signal }).catch(error => {
      if (signal?.aborted) throw error
      return undefined
    })
    const region = data.region
    const current = active !== undefined && active.id === target.id ? active : target
    const cap = {
      id: `${Date.now().toString(36)}-${++captureCounter}`,
      ts: Date.now(),
      kind: 'window',
      x: Number(region.x ?? target.x ?? 0),
      y: Number(region.y ?? target.y ?? 0),
      width: Number(region.width ?? target.width ?? 0),
      height: Number(region.height ?? target.height ?? 0),
      imageWidth: ref.width,
      imageHeight: ref.height,
      monitor: undefined,
      activeId: active?.id,
      activeApp: active?.app,
      activeTitle: active?.title,
      activeGeom: geometryOf(active),
      targetId: target.id,
      targetApp: target.app,
      targetTitle: target.title,
      targetGeom: geometryOf(target),
      consumed: false,
    }
    const session = sessionOf(exec)
    if (store) {
      session.capture = cap
      state.lastCapture = { id: cap.id, ts: cap.ts, kind: cap.kind, imageWidth: ref.width, imageHeight: ref.height, activeApp: cap.activeApp ?? null, targetApp: cap.targetApp ?? null }
    }
    const activeText = active === undefined
      ? 'no active window'
      : `${active.app} "${truncate(active.title, 80)}" [${active.id}] ws ${active.workspace}`
    const text = [
      `Screenshot of window ${target.app} "${truncate(target.title, 80)}" [${target.id}] — ${coordinateHint(cap, ref)}.`,
      `Active window: ${activeText}.`,
      'Coordinates: space:"image" (default) = pixels of this image; space:"window" = local pixels of the same window; space:"screen" = logical layout pixels.',
      'The next pointer or keyboard action consumes this screenshot; take a new one before acting again.',
      'Read the "image" field of the result if your client shows it; the text above is enough to locate things.',
    ].join('\n')
    return { text, image: imageValueOf(ref), content: [{ type: 'text', text }, { type: 'image', attachment: ref }], capture: cap }
  }

  async function screenshotAction(args, exec, signal) {
    const selector = selectorOf(args)
    if (hasSelector(selector)) {
      let target = await resolveWindow(hypr, selector, { action: 'screenshot' })
      assertConsentTarget(exec, target, 'screenshot')
      target = await focusAndVerify(target.id, signal)
      assertConsentTarget(exec, target, 'screenshot')
      return await captureWindowShot(exec, target, { signal, store: true })
    }
    // A full-screen capture is approved for the app that was active when the
    // user consented; refuse if the foreground changed before the capture.
    if (hasConsentRecord(exec)) {
      const active = await hypr.activeWindow({ signal }).catch(error => {
        if (signal?.aborted) throw error
        return undefined
      })
      assertConsentTarget(exec, active, 'screenshot')
    }
    return await captureScreenShot(exec, { signal, store: true })
  }

  async function focusAction(args, exec, signal) {
    const target = await resolveWindow(hypr, selectorOf(args), { required: true, action: 'focus' })
    assertConsentTarget(exec, target, 'focus')
    const active = await focusAndVerify(target.id, signal)
    assertConsentTarget(exec, active, 'focus')
    consumeCapture(sessionOf(exec))
    await sleep(config.actionDelayMs, signal)
    return { text: `focus: ${active.app} "${truncate(active.title, 80)}" [${active.id}] ws ${active.workspace} (confirmed active)` }
  }

  async function closeAction(args, exec, signal) {
    const target = await resolveWindow(hypr, selectorOf(args), { required: true, action: 'close' })
    assertConsentTarget(exec, target, 'close')
    const previous = await hypr.activeWindow({ signal }).catch(() => undefined)
    const pointerBefore = await hypr.cursorPosition({ signal }).catch(() => undefined)
    const active = await focusAndVerify(target.id, signal)
    assertConsentTarget(exec, active, 'close')
    consumeCapture(sessionOf(exec))
    try {
      await hypr.closeWindow(active.id, { signal })
    } catch (error) {
      if (signal?.aborted) throw error
      throw fail('CLOSE_FAILED', `could not close ${target.app} "${truncate(target.title, 60)}" [${target.id}]: ${String(error?.message ?? error).slice(0, 200)}`)
    }
    const gone = await hypr.waitForGone(target.id, { timeoutMs: CLOSE_WAIT_MS, signal })
    if (!gone) {
      throw fail('CLOSE_FAILED', `${target.app} "${truncate(target.title, 60)}" [${target.id}] is still open after ${CLOSE_WAIT_MS} ms; it may be asking to save changes. Take a screenshot and answer the dialog or ask the user.`)
    }
    let restored
    if (previous !== undefined && previous.id !== target.id) {
      const windows = await hypr.listWindows({ signal }).catch(() => [])
      if (windows.some(window => window.id === previous.id)) {
        await hypr.focusWindow(previous.id).catch(() => {})
        const back = await hypr.waitForActive(previous.id, { timeoutMs: 800 }).catch(() => undefined)
        if (back !== undefined) restored = back
      }
    }
    await restorePointer(pointerBefore, signal)
    return {
      text: `closed ${target.app} "${truncate(target.title, 80)}" [${target.id}]${restored === undefined ? '' : `; focus restored to ${restored.app} "${truncate(restored.title, 60)}"`}`,
    }
  }

  async function launchAction(args, exec, signal) {
    const plan = planLaunch(args.command, config, { env: launchEnv })
    if (!plan.ok) throw fail('INVALID_ARGS', `launch: ${plan.reason}`)
    try {
      await hypr.launch(plan.executable, { signal })
    } catch (error) {
      if (signal?.aborted) throw error
      throw fail('LAUNCH_FAILED', `could not launch ${plan.raw}: ${String(error?.message ?? error).slice(0, 200)}`)
    }
    consumeCapture(sessionOf(exec))
    await sleep(config.actionDelayMs, signal)
    return {
      text: `launched: ${plan.raw}${plan.autonomous ? '' : ' (explicitly approved)'}. The application may need a moment to open; use action "windows" or "wait", then take a fresh screenshot before acting.`,
    }
  }

  async function clickAction(args, exec, signal) {
    const { session, cap, target } = await pointerContext(args, exec, signal)
    const monitors = await screenMonitors(args, signal)
    const point = mapPoint(args.space, { x: args.x, y: args.y }, { capture: cap, target, monitors })
    assertPointInTarget(point, target, args.space)
    consumeCapture(session)
    await input.click({ x: point.x, y: point.y, button: args.button, count: args.count, holdMs: args.hold_ms, signal })
    await sleep(config.actionDelayMs, signal)
    return { text: `clicked ${args.button} x${args.count}${args.hold_ms > 0 ? ` hold ${args.hold_ms} ms` : ''} at logical (${Math.round(point.x)}, ${Math.round(point.y)}) on ${target.app} "${truncate(target.title, 60)}" [${target.id}]. Dispatched; verify the result with a fresh screenshot.` }
  }

  async function dragAction(args, exec, signal) {
    const { session, cap, target } = await pointerContext(args, exec, signal)
    const monitors = await screenMonitors(args, signal)
    const from = mapPoint(args.space, { x: args.from_x, y: args.from_y }, { capture: cap, target, monitors })
    const to = mapPoint(args.space, { x: args.to_x, y: args.to_y }, { capture: cap, target, monitors })
    assertPointInTarget(from, target, args.space)
    assertPointInTarget(to, target, args.space)
    consumeCapture(session)
    await input.drag({ fromX: from.x, fromY: from.y, toX: to.x, toY: to.y, button: args.button, durationMs: args.duration_ms, signal })
    await sleep(config.actionDelayMs, signal)
    return { text: `dragged ${args.button} from logical (${Math.round(from.x)}, ${Math.round(from.y)}) to (${Math.round(to.x)}, ${Math.round(to.y)}) on ${target.app} [${target.id}]. Dispatched and released; verify with a fresh screenshot.` }
  }

  async function scrollAction(args, exec, signal) {
    const { session, cap, target } = await pointerContext(args, exec, signal)
    let point
    if (args.x !== undefined) {
      const monitors = await screenMonitors(args, signal)
      point = mapPoint(args.space, { x: args.x, y: args.y }, { capture: cap, target, monitors })
      assertPointInTarget(point, target, args.space)
    } else {
      // Wheel without coordinates goes to whatever is under the pointer; only
      // allow it when that position is inside the consented target window.
      const cursor = await hypr.cursorPosition({ signal }).catch(error => {
        if (signal?.aborted) throw error
        return undefined
      })
      if (cursor === undefined) {
        throw fail('COORDINATES_OUTSIDE_TARGET', 'scroll without x/y needs the current pointer position to confirm it is inside the target window; pass x/y or take a screenshot of the target and pass coordinates')
      }
      assertPointInTarget(cursor, target, args.space)
    }
    consumeCapture(session)
    await input.scroll({ x: point?.x, y: point?.y, dx: args.dx, dy: args.dy, signal })
    await sleep(config.actionDelayMs, signal)
    return { text: `scrolled dx=${args.dx} dy=${args.dy}${point === undefined ? ' at the current pointer' : ` at logical (${Math.round(point.x)}, ${Math.round(point.y)})`} on ${target.app} [${target.id}]. dy>0 scrolls content down. Dispatched; verify with a fresh screenshot.` }
  }

  async function moveAction(args, exec, signal) {
    const { session, cap, target } = await pointerContext(args, exec, signal)
    const monitors = await screenMonitors(args, signal)
    const point = mapPoint(args.space, { x: args.x, y: args.y }, { capture: cap, target, monitors })
    assertPointInTarget(point, target, args.space)
    consumeCapture(session)
    await input.moveMouse(point.x, point.y, { signal })
    await sleep(config.actionDelayMs, signal)
    return { text: `pointer moved to logical (${Math.round(point.x)}, ${Math.round(point.y)}) on ${target.app} [${target.id}].` }
  }

  async function typeAction(args, exec, signal) {
    const { target } = await keyboardContext(args, exec, signal)
    const detail = await input.typeText(args.text, { signal })
    if (args.submit === true) {
      await sleep(config.actionDelayMs, signal)
      await input.keyEvent('Return', 'press', { signal })
    }
    await sleep(config.actionDelayMs, signal)
    return { text: `${detail}${args.submit === true ? ' + Return' : ''} to ${target.app} "${truncate(target.title, 60)}" [${target.id}]. Dispatched; verify with a fresh screenshot or the app's own output.` }
  }

  async function keyAction(args, exec, signal) {
    const { target } = await keyboardContext(args, exec, signal)
    const detail = await input.keyEvent(args.key, args.event, { signal })
    await sleep(config.actionDelayMs, signal)
    return { text: `${detail} to ${target.app} "${truncate(target.title, 60)}" [${target.id}].${args.event === 'down' ? ' The key stays held; use event:"up" or release_all.' : ''}` }
  }

  async function hotkeyAction(args, exec, signal) {
    const { target } = await keyboardContext(args, exec, signal)
    const detail = await input.hotkey(args.keys, { signal })
    await sleep(config.actionDelayMs, signal)
    return { text: `${detail} to ${target.app} "${truncate(target.title, 60)}" [${target.id}]. Dispatched; verify with a fresh screenshot.` }
  }

  async function clipboardAction(args, exec, signal) {
    if (args.clipboard_action === 'write') {
      await input.clipboardWrite(args.text, { signal })
      return { text: `clipboard written (${args.text.length} chars)` }
    }
    const text = await input.clipboardRead({ signal })
    return { text: text === '' ? 'the clipboard is empty or holds no text' : text }
  }

  async function workspacesAction(args, exec, signal) {
    const selector = selectorOf(args)
    const hasTarget = hasSelector(selector)
    if (args.workspace === undefined) {
      const [list, active] = await Promise.all([
        hypr.listWorkspaces({ signal }).catch(() => []),
        hypr.activeWorkspace({ signal }).catch(() => undefined),
      ])
      const text = list.length === 0
        ? 'no workspaces reported'
        : list
            .map(workspace => `${active?.id === workspace.id ? '*' : ' '} ws ${workspace.id} (${workspace.name ?? ''}) windows=${workspace.windows} monitor=${workspace.monitor}`)
            .join('\n')
      return { text: `${list.length} workspace(s), * is active${active === undefined ? '' : ` (ws ${active.id})`}:\n${text}` }
    }
    if (!hasTarget) {
      const pointerBefore = await hypr.cursorPosition({ signal }).catch(() => undefined)
      await hypr.switchWorkspace(args.workspace, { signal })
      await restorePointer(pointerBefore, signal)
      consumeCapture(sessionOf(exec))
      await sleep(config.actionDelayMs, signal)
      const active = await hypr.activeWorkspace({ signal }).catch(() => undefined)
      if (active !== undefined && Number(active.id) !== Number(args.workspace)) {
        throw fail('WINDOW_CHANGED', `workspace did not switch to ${args.workspace} (active is ${active.id})`)
      }
      return { text: `workspace ${args.workspace}${active === undefined ? '' : ' (confirmed active)'}` }
    }
    let target = await resolveWindow(hypr, selector, { required: true, action: 'workspaces' })
    assertConsentTarget(exec, target, 'workspaces')
    const previous = await hypr.activeWindow({ signal }).catch(() => undefined)
    const pointerBefore = await hypr.cursorPosition({ signal }).catch(() => undefined)
    target = await focusAndVerify(target.id, signal)
    assertConsentTarget(exec, target, 'workspaces')
    consumeCapture(sessionOf(exec))
    try {
      await hypr.moveWindowToWorkspace(target.id, args.workspace, { signal })
    } catch (error) {
      if (signal?.aborted) throw error
      throw fail('MOVE_FAILED', `could not move ${target.app} "${truncate(target.title, 60)}" to workspace ${args.workspace}: ${String(error?.message ?? error).slice(0, 200)}`)
    }
    await sleep(Math.max(80, config.actionDelayMs), signal)
    const windows = await hypr.listWindows({ signal }).catch(() => [])
    const moved = windows.find(window => window.id === target.id)
    if (moved !== undefined && Number(moved.workspace) !== Number(args.workspace)) {
      throw fail('MOVE_FAILED', `${target.app} [${target.id}] is still on workspace ${moved.workspace} after asking to move it to ${args.workspace}`)
    }
    let restored
    if (previous !== undefined && previous.id !== target.id) {
      if (windows.some(window => window.id === previous.id)) {
        await hypr.focusWindow(previous.id).catch(() => {})
        const back = await hypr.waitForActive(previous.id, { timeoutMs: 800 }).catch(() => undefined)
        if (back !== undefined) restored = back
      }
    }
    await restorePointer(pointerBefore, signal)
    return { text: `moved ${target.app} "${truncate(target.title, 60)}" [${target.id}] to workspace ${args.workspace}${restored === undefined ? '' : `; focus restored to ${restored.app}`}` }
  }

  async function windowsAction(args, signal) {
    let windows = await hypr.listWindows({ signal })
    const appFilter = args.app === undefined ? undefined : String(args.app).toLowerCase()
    const titleFilter = args.title === undefined ? undefined : String(args.title).toLowerCase()
    if (appFilter !== undefined) windows = windows.filter(window => appKeyOf(window) === appFilter)
    if (titleFilter !== undefined) windows = windows.filter(window => String(window.title ?? '').toLowerCase().includes(titleFilter))
    const shown = windows.slice(0, 60)
    const lines = shown.map(window =>
      `${window.focused ? '*' : ' '} ${window.id} ${window.app} "${truncate(window.title, 60)}" [ws ${window.workspace}] (${window.x},${window.y}) ${window.width}x${window.height}`,
    )
    const filterText = [appFilter === undefined ? '' : `app="${args.app}"`, titleFilter === undefined ? '' : `title~"${args.title}"`].filter(Boolean).join(' ')
    return {
      text: windows.length === 0
        ? `no mapped windows match${filterText === '' ? '' : ` ${filterText}`}.`
        : `${windows.length} window(s)${filterText === '' ? '' : ` matching ${filterText}`}; * is the active one:\n${lines.join('\n')}${windows.length > shown.length ? `\n... ${windows.length - shown.length} more` : ''}`,
    }
  }

  async function appsAction(signal) {
    const windows = await hypr.listWindows({ signal })
    const groups = new Map()
    for (const window of windows) {
      const key = appKeyOf(window)
      let group = groups.get(key)
      if (group === undefined) {
        group = { app: window.app || key, key, windows: [], active: false, exe: undefined }
        groups.set(key, group)
      }
      group.windows.push({ id: window.id, title: window.title, workspace: window.workspace })
      if (window.focused) group.active = true
      if (group.exe === undefined && window.pid !== undefined) {
        try {
          group.exe = readlinkSync(`/proc/${window.pid}/exe`)
        } catch {
          // /proc may be unreadable for another user's process
        }
      }
    }
    const groupsList = [...groups.values()].sort((a, b) => a.key.localeCompare(b.key))
    const lines = groupsList.map(group =>
      `${group.active ? '*' : ' '} ${group.app} [${group.key}] windows=${group.windows.length}${group.exe === undefined ? '' : ` exe=${group.exe}`}\n    ${group.windows.map(window => `${window.id} "${truncate(window.title, 50)}" ws ${window.workspace}`).join('\n    ')}`,
    )
    return {
      text: groupsList.length === 0
        ? 'no applications with mapped windows.'
        : `${groupsList.length} application(s), * has the active window:\n${lines.join('\n')}`,
    }
  }

  async function statusAction(exec, signal) {
    const [inputState, server, active, workspace, monitors] = await Promise.all([
      input.status().catch(error => ({ uinput: false, daemon: 'unavailable', hint: String(error?.message ?? error) })),
      hypr.serverInfo({ signal }).catch(error => ({ error: String(error?.message ?? error), monitors: [] })),
      hypr.activeWindow({ signal }).catch(() => undefined),
      hypr.activeWorkspace({ signal }).catch(() => undefined),
      hypr.listMonitors({ signal }).catch(() => []),
    ])
    const monText = monitors.length === 0
      ? 'no monitors reported'
      : monitors
          .map(monitor => `${monitor.focused ? '*' : ' '} ${monitor.name} ${monitor.width}x${monitor.height} logical at (${monitor.x},${monitor.y})${monitor.scale === 1 ? '' : ` scale ${monitor.scale}`}`)
          .join('; ')
    const capture = sessionOf(exec).capture
    const lines = [
      `plugin: dsh-desktop-hyprland ${state.version}`,
      `paused: ${state.paused}${state.pausedBy === null ? '' : ` (by ${state.pausedBy})`}`,
      `input: uinput=${inputState.uinput} daemon=${inputState.daemon}`,
      ...(inputState.hint === undefined ? [] : [`input hint: ${inputState.hint}`]),
      `hyprland: ${server?.hyprland ?? 'unknown'}`,
      `monitors: ${monText}`,
      `active workspace: ${workspace === undefined ? 'unknown' : workspace.id}`,
      `active window: ${active === undefined ? 'none' : `${active.app} "${truncate(active.title, 80)}" [${active.id}] ws ${active.workspace}`}`,
      `config: approval=${config.approval} appAccess=${config.appAccess} blenderExec=${config.blenderExec} blenderClass=${config.blenderClass} allowlist=[${config.launchAllowlist.join(', ')}]`,
      `capture: ${capture === undefined ? 'none' : `${capture.kind} ${capture.imageWidth}x${capture.imageHeight}${capture.consumed === true ? ' (consumed)' : ''}${capture.targetApp === undefined ? '' : ` target=${capture.targetApp}`}`}`,
      `panel: every ${config.frameIntervalMs} ms at ${config.frameWidth} px; model image width ${config.modelImageWidth}`,
    ]
    return { text: lines.join('\n') }
  }

  async function waitAction(args, signal) {
    await sleep(args.ms, signal)
    return { text: `waited ${args.ms} ms` }
  }

  async function releaseAllAction(signal) {
    const result = await input.releaseAll({ quiet: true, signal })
    if (result.error !== undefined) throw fail('INPUT_UNAVAILABLE', `could not release held inputs: ${result.error}`)
    const released = result.released
    return { text: released.length === 0 ? 'no held inputs to release' : `released: ${released.join(', ')}` }
  }

  async function blenderAction(args, exec, signal) {
    const selector = selectorOf(args)
    let target
    if (hasSelector(selector)) {
      target = await resolveWindow(hypr, selector, { action: 'blender_exec' })
      assertConsentTarget(exec, target, 'blender_exec')
      const wanted = String(config.blenderClass).toLowerCase()
      if (appKeyOf(target) !== wanted) {
        throw fail('WINDOW_NOT_FOUND', `blender_exec only targets "${config.blenderClass}" windows; the selector resolved to ${target.app} "${truncate(target.title, 60)}" [${target.id}]. Pass a "${config.blenderClass}" window_id, app or title, or omit the selector`)
      }
    } else {
      const wanted = String(config.blenderClass).toLowerCase()
      const active = await hypr.activeWindow({ signal }).catch(() => undefined)
      if (active !== undefined && appKeyOf(active) === wanted) {
        target = active
      } else {
        const windows = await hypr.listWindows({ signal })
        const matches = windows.filter(window => appKeyOf(window) === wanted)
        if (matches.length === 0) {
          throw fail('WINDOW_NOT_FOUND', `no window of "${config.blenderClass}" is open; launch it with action "launch" or ask the user to open it`)
        }
        if (matches.length > 1) {
          throw fail('WINDOW_AMBIGUOUS', `${matches.length} "${config.blenderClass}" windows match (${describeCandidates(matches)}); pass window_id`)
        }
        target = matches[0]
      }
    }
    assertConsentTarget(exec, target, 'blender_exec')
    const previous = await hypr.activeWindow({ signal }).catch(() => undefined)
    const pointerBefore = await hypr.cursorPosition({ signal }).catch(() => undefined)
    consumeCapture(sessionOf(exec))
    try {
      const result = await runBlenderExec({
        script: args.script,
        restoreArea: args.restore_area === true,
        target,
        previous,
        config,
        hypr,
        input,
        signal,
        captureWindowShot: async (window, options) => await captureWindowShot(exec, window, { signal: options.signal, store: false }),
      })
      return { text: result.text, image: result.image, content: result.content, noteOk: result.noteOk, verified: result.verified }
    } finally {
      if (signal?.aborted !== true) await restorePointer(pointerBefore, signal)
    }
  }

  async function runAction(args, exec, signal) {
    switch (args.action) {
      case 'status':
        return await statusAction(exec, signal)
      case 'screenshot':
        return await screenshotAction(args, exec, signal)
      case 'windows':
        return await windowsAction(args, signal)
      case 'apps':
        return await appsAction(signal)
      case 'focus':
        return await focusAction(args, exec, signal)
      case 'click':
        return await clickAction(args, exec, signal)
      case 'drag':
        return await dragAction(args, exec, signal)
      case 'scroll':
        return await scrollAction(args, exec, signal)
      case 'move':
        return await moveAction(args, exec, signal)
      case 'type':
        return await typeAction(args, exec, signal)
      case 'key':
        return await keyAction(args, exec, signal)
      case 'hotkey':
        return await hotkeyAction(args, exec, signal)
      case 'launch':
        return await launchAction(args, exec, signal)
      case 'close':
        return await closeAction(args, exec, signal)
      case 'clipboard':
        return await clipboardAction(args, exec, signal)
      case 'workspaces':
        return await workspacesAction(args, exec, signal)
      case 'wait':
        return await waitAction(args, signal)
      case 'release_all':
        return await releaseAllAction(signal)
      case 'blender_exec':
        return await blenderAction(args, exec, signal)
      default:
        throw fail('UNKNOWN_ACTION', `unknown action ${JSON.stringify(args.action)}`)
    }
  }

  /** Short, non-sensitive summary for the panel history. */
  function summarize(args) {
    if (args === undefined) return ''
    const action = String(args.action ?? '')
    switch (action) {
      case 'status':
        return 'state'
      case 'screenshot':
        return args.window_id !== undefined || args.app !== undefined || args.title !== undefined
          ? `window ${args.app ?? args.title ?? args.window_id}`
          : 'screen'
      case 'windows':
      case 'apps':
        return args.app === undefined && args.title === undefined ? 'list' : `filter ${args.app ?? args.title}`
      case 'focus':
      case 'close':
        return String(args.window_id ?? args.app ?? args.title ?? '')
      case 'click':
        return `${args.button ?? 'left'} x${args.count ?? 1}${args.hold_ms > 0 ? ` hold ${args.hold_ms}ms` : ''} (${args.space ?? 'image'})`
      case 'drag':
        return `${args.button ?? 'left'} (${args.space ?? 'image'}) ${args.duration_ms ?? 350}ms`
      case 'scroll':
        return `dx=${args.dx ?? 0} dy=${args.dy ?? 0}`
      case 'move':
        return `${args.space ?? 'image'} (${args.x}, ${args.y})`
      case 'type':
        return `text ${args.text?.length ?? 0} chars${args.submit === true ? ' + Return' : ''}`
      case 'key':
        return `${args.key} ${args.event ?? 'press'}`
      case 'hotkey':
        return Array.isArray(args.keys) ? args.keys.join('+') : 'hotkey'
      case 'launch':
        return String(args.command ?? '').slice(0, 80)
      case 'clipboard':
        return args.clipboard_action === 'write' ? `write ${args.text?.length ?? 0} chars` : 'read'
      case 'workspaces':
        if (args.workspace === undefined) return 'list'
        if (args.window_id !== undefined || args.app !== undefined || args.title !== undefined) return `move ${args.app ?? args.title ?? args.window_id} -> ws ${args.workspace}`
        return `switch to ws ${args.workspace}`
      case 'wait':
        return `${args.ms ?? 500} ms`
      case 'release_all':
        return 'release held inputs'
      case 'blender_exec':
        return `script ${args.script?.length ?? 0} chars${args.restore_area === true ? ' + restore area' : ''}`
      default:
        return action
    }
  }

  const definition = {
    name: TOOL_NAME,
    description: DESCRIPTION,
    parameters: PARAMETERS,
    timeoutMs: 600000,
    output: {
      schema: SCREENSHOT,
      render: (args, value) => {
        const text = value?.image === undefined ? String(value?.text ?? '') : `${String(value?.text ?? '')}\n\n[desktop capture attached]`
        return [{ type: 'text', text }]
      },
      presentationMeta: (args, value) => ({ action: args?.action, image: value?.image !== undefined }),
    },
    presentCall(args) {
      const action = typeof args?.action === 'string' ? args.action : 'status'
      const kind = ['screenshot', 'windows', 'apps', 'status', 'workspaces', 'wait', 'release_all', 'clipboard'].includes(action)
        ? 'read'
        : action === 'close'
          ? 'delete'
          : 'execute'
      return {
        card: 'generic',
        title: `Desktop · ${action}`,
        kind,
        rawInput: JSON.stringify(args ?? {}, null, 2),
      }
    },
    projectContent(exec, result) {
      const content = pendingContent.get(exec)
      if (content === undefined || result.isError) return undefined
      pendingContent.delete(exec)
      return content
    },
    async execute(rawArgs, exec) {
      let action = typeof rawArgs?.action === 'string' ? rawArgs.action : 'unknown'
      let args
      try {
        args = validateArgs(rawArgs)
        action = args.action
        if (state.paused && action !== 'status') throw pauseError()
        // The human stop aborts in-flight work, but `status` must stay readable
        // while paused (the panel and the model both use it).
        const signal = action === 'status' ? exec?.signal : combineSignals(exec?.signal, state.pauseSignal)
        if (signal?.aborted) throw state.paused ? pauseError() : Object.assign(new Error('ABORTED: operation cancelled'), { code: 'ABORTED', name: 'AbortError' })
        const result = await runAction(args, exec, signal)
        if (result.content !== undefined) pendingContent.set(exec, result.content)
        state.note(action, summarize(args), result.noteOk !== false)
        const value = result.image === undefined ? { text: result.text } : { text: result.text, image: result.image }
        return value
      } catch (error) {
        const aborted = error?.name === 'AbortError' || error?.code === 'ABORTED' || error?.code === 'PAUSED'
        if (aborted) {
          await input.releaseAll({ quiet: true }).catch(() => {})
          const wasPaused = state.paused === true || error?.code === 'PAUSED'
          state.note(action, wasPaused ? 'paused by user' : 'aborted', false)
          if (wasPaused) throw pauseError()
          throw fail('ABORTED', 'operation cancelled')
        }
        if (typeof error?.code === 'string' && /^E[A-Z0-9]{2,}$/.test(error.code)) {
          // System errors (ENOENT, EACCES, ...) arrive with errno codes; map them
          // to a plugin code instead of leaking a raw errno to the model.
          const code = action === 'screenshot' ? 'SCREENSHOT_FAILED' : 'INTERNAL_ERROR'
          const detail = error.code === 'ENOENT'
            ? 'a required system binary is missing from PATH'
            : `a system call failed (${error.code})`
          const wrapped = fail(code, `${String(error?.message ?? error).slice(0, 400)} (${detail})`)
          state.note(action, String(wrapped.message), false)
          throw wrapped
        }
        if (typeof error?.code !== 'string') {
          const wrapped = fail('INTERNAL_ERROR', `${String(error?.message ?? error).slice(0, 400)} (unexpected failure; state may be partially changed, re-observe before retrying)`)
          state.note(action, String(wrapped.message), false)
          throw wrapped
        }
        state.note(action, String(error?.message ?? error), false)
        throw error
      } finally {
        // The consent record belongs to this execution only; never let it leak
        // into a later call that reuses the same execution object.
        clearConsent(exec)
      }
    },
  }

  return definition
}
