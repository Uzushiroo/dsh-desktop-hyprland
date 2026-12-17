/**
 * `hyprctl` wrapper: windows, monitors and dispatchers.
 *
 * Hyprland is the only source of truth for the active window, focus and
 * workspace layout, so the plugin keeps no window state of its own: every query
 * reads the compositor.
 *
 * This machine's Hyprland 0.57 configuration uses the Lua dialect: dispatchers
 * are passed as `hl.dsp.*` expressions through `hyprctl dispatch <expr>`. To
 * avoid tying the plugin to one dialect, every operation tries the Lua form
 * first and falls back to the classic dispatcher (`.conf` config) when Hyprland
 * rejects it.
 *
 * Monitor geometry: `hyprctl monitors -j` reports `width`/`height` in physical
 * pixels and `x`/`y` in logical layout coordinates. Windows (`at`/`size`) use
 * logical layout coordinates, and captures use `grim -s 1` (logical pixels), so
 * `listMonitors` exposes logical `width`/`height` and keeps the physical size
 * separately.
 *
 * @module dsh-desktop-hyprland/hypr
 */
import { run, sleep } from './proc.js'

const HYPRCTL_TIMEOUT_MS = 5000

/** Safe single-quoted Lua string. */
function luaString(value) {
  return `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'`
}

async function hyprctl(args, options = {}) {
  return run('hyprctl', args, { timeoutMs: HYPRCTL_TIMEOUT_MS, signal: options.signal })
}

async function hyprctlJson(args, options = {}) {
  const stdout = await hyprctl(args, options)
  try {
    return JSON.parse(stdout)
  } catch {
    return undefined
  }
}

/** Normalize a `hyprctl clients -j` window to the tool vocabulary. */
export function normalizeWindow(window) {
  return {
    id: window.address,
    pid: window.pid,
    app: window.class ?? window.initialClass ?? '',
    title: typeof window.title === 'string' ? window.title : '',
    workspace: window.workspace?.id ?? null,
    workspace_name: window.workspace?.name ?? '',
    focused: window.focusHistoryID === 0,
    hidden: window.hidden === true,
    mapped: window.mapped !== false,
    floating: window.floating === true,
    x: Array.isArray(window.at) ? window.at[0] : 0,
    y: Array.isArray(window.at) ? window.at[1] : 0,
    width: Array.isArray(window.size) ? window.size[0] : 0,
    height: Array.isArray(window.size) ? window.size[1] : 0,
    monitor: window.monitor,
  }
}

/** Mapped windows in compositor order. */
export async function listWindows(options = {}) {
  const clients = await hyprctlJson(['clients', '-j'], options)
  if (!Array.isArray(clients)) return []
  return clients.filter(window => window.mapped !== false).map(normalizeWindow)
}

/** Active window, or undefined when there is none. */
export async function activeWindow(options = {}) {
  const window = await hyprctlJson(['activewindow', '-j'], options)
  if (window === undefined || window === null || typeof window !== 'object') return undefined
  if (typeof window.address !== 'string' || window.address === '') return undefined
  return normalizeWindow(window)
}

/**
 * All monitors with logical sizes and layout position.
 * @param {{signal?: AbortSignal}} [options]
 */
export async function listMonitors(options = {}) {
  const monitors = await hyprctlJson(['monitors', '-j'], options)
  if (!Array.isArray(monitors)) return []
  return monitors
    .filter(monitor => monitor && monitor.dpmsStatus !== false)
    .map(monitor => {
      const scale = Number(monitor.scale) > 0 ? Number(monitor.scale) : 1
      const physicalWidth = Number(monitor.width) || 0
      const physicalHeight = Number(monitor.height) || 0
      return {
        id: monitor.id,
        name: monitor.name,
        x: Number(monitor.x) || 0,
        y: Number(monitor.y) || 0,
        width: Math.round(physicalWidth / scale),
        height: Math.round(physicalHeight / scale),
        physicalWidth,
        physicalHeight,
        scale,
        transform: monitor.transform ?? 0,
        focused: monitor.focused === true,
        activeWorkspace: monitor.activeWorkspace?.id ?? undefined,
      }
    })
}

/** Focused monitor (falls back to the first when none reports focus). */
export async function focusedMonitor(options = {}) {
  const monitors = await listMonitors(options)
  return monitors.find(monitor => monitor.focused === true) ?? monitors[0]
}

/** Workspaces with their window count and monitor. */
export async function listWorkspaces(options = {}) {
  const workspaces = await hyprctlJson(['workspaces', '-j'], options)
  if (!Array.isArray(workspaces)) return []
  return workspaces.map(workspace => ({
    id: workspace.id,
    name: workspace.name,
    windows: workspace.windows,
    monitor: workspace.monitor,
  }))
}

/** Active workspace. */
export async function activeWorkspace(options = {}) {
  const workspace = await hyprctlJson(['activeworkspace', '-j'], options)
  if (workspace === undefined || workspace === null) return undefined
  return { id: workspace.id, name: workspace.name }
}

/** Current pointer position in logical layout pixels. */
export async function cursorPosition(options = {}) {
  try {
    const json = await hyprctlJson(['cursorpos', '-j'], options)
    if (json !== undefined && Number.isFinite(Number(json.x)) && Number.isFinite(Number(json.y))) {
      return { x: Number(json.x), y: Number(json.y) }
    }
  } catch {
    // fall through to the plain output
  }
  try {
    const text = await hyprctl(['cursorpos'], options)
    const match = /(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/.exec(text)
    if (match !== null) return { x: Number(match[1]), y: Number(match[2]) }
  } catch {
    // no cursor position available
  }
  return undefined
}

/**
 * Execute a classic dispatcher and fail when Hyprland rejects the order.
 * @param {string} topic
 * @param {string} argument
 */
export async function dispatch(topic, argument, options = {}) {
  const stdout = await hyprctl(['dispatch', topic, argument], options)
  const output = String(stdout).trim()
  if (output !== '' && !/^ok$/i.test(output)) {
    throw new Error(`hyprctl dispatch ${topic} answered: ${output.slice(0, 300)}`)
  }
}

/**
 * Execute a Lua dispatcher expression via the CLI shorthand.
 * @param {string} expression
 */
async function rawDispatch(expression, options = {}) {
  const stdout = await hyprctl(['dispatch', expression], options)
  const output = String(stdout).trim()
  if (output !== '' && !/^ok$/i.test(output)) {
    throw new Error(`hyprctl dispatch answered: ${output.slice(0, 300)}`)
  }
}

/** Try the Lua form, then fall back to the classic dispatcher. */
async function luaOrLegacy(luaExpression, legacyTopic, legacyArgument, options = {}) {
  try {
    await rawDispatch(luaExpression, options)
  } catch (error) {
    if (options.signal?.aborted) throw error
    await dispatch(legacyTopic, legacyArgument, options)
  }
}

/** Focus a window by address. */
export async function focusWindow(address, options = {}) {
  await luaOrLegacy(
    `hl.dsp.focus({ window = ${luaString(`address:${address}`)} })`,
    'focuswindow',
    `address:${address}`,
    options,
  )
}

/** Close a window by address (focuses it first under the Lua dialect). */
export async function closeWindow(address, options = {}) {
  try {
    await rawDispatch(`hl.dsp.focus({ window = ${luaString(`address:${address}`)} })`, options)
    await rawDispatch('hl.dsp.window.close()', options)
  } catch (error) {
    if (options.signal?.aborted) throw error
    await dispatch('closewindow', `address:${address}`, options)
  }
}

/** Launch an executable through the compositor. */
export async function launch(command, options = {}) {
  try {
    await rawDispatch(`hl.dsp.exec_cmd(${luaString(command)})`, options)
  } catch (error) {
    if (options.signal?.aborted) throw error
    await dispatch('exec', command, options)
  }
}

/** Switch the active workspace. */
export async function switchWorkspace(workspace, options = {}) {
  const target = Number(workspace)
  await luaOrLegacy(
    `hl.dsp.focus({ workspace = ${Number.isFinite(target) ? target : luaString(workspace)} })`,
    'workspace',
    String(workspace),
    options,
  )
}

/**
 * Move a window to a workspace without following it. The caller is
 * responsible for focusing/restoring focus.
 */
export async function moveWindowToWorkspace(address, workspace, options = {}) {
  const target = Number(workspace)
  try {
    await rawDispatch(`hl.dsp.focus({ window = ${luaString(`address:${address}`)} })`, options)
    await rawDispatch(
      `hl.dsp.window.move({ workspace = ${Number.isFinite(target) ? target : luaString(workspace)}, follow = false })`,
      options,
    )
  } catch (error) {
    if (options.signal?.aborted) throw error
    await dispatch('movetoworkspacesilent', `${workspace},address:${address}`, options)
  }
}

/**
 * Wait until a window becomes the active one.
 * @param {string} address
 * @param {{timeoutMs?: number, signal?: AbortSignal}} [options]
 * @returns {Promise<object|undefined>} the active window when it matches, or undefined on timeout.
 */
export async function waitForActive(address, options = {}) {
  const timeoutMs = options.timeoutMs ?? 1200
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const active = await activeWindow({ signal: options.signal }).catch(error => {
      if (options.signal?.aborted) throw error
      return undefined
    })
    if (active !== undefined && String(active.id).toLowerCase() === String(address).toLowerCase()) return active
    if (Date.now() >= deadline) return undefined
    await sleep(60, options.signal)
  }
}

/**
 * Wait until a window disappears from the compositor's mapped list.
 * @param {string} address
 * @param {{timeoutMs?: number, signal?: AbortSignal}} [options]
 * @returns {Promise<boolean>} true when it is gone.
 */
export async function waitForGone(address, options = {}) {
  const timeoutMs = options.timeoutMs ?? 2000
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const windows = await listWindows({ signal: options.signal }).catch(error => {
      if (options.signal?.aborted) throw error
      return []
    })
    if (!windows.some(window => String(window.id).toLowerCase() === String(address).toLowerCase())) return true
    if (Date.now() >= deadline) return false
    await sleep(60, options.signal)
  }
}

/** Server data for `status`. */
export async function serverInfo(options = {}) {
  const [version, monitors] = await Promise.all([
    hyprctlJson(['version', '-j'], options).catch(() => undefined),
    listMonitors(options).catch(() => []),
  ])
  return {
    hyprland: version?.tag ?? version?.commit?.slice(0, 8) ?? 'unknown',
    monitors,
  }
}
