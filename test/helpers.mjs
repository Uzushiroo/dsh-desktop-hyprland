/**
 * Test doubles shared by the automated suite. No real desktop, no real input:
 * every Hyprland, capture, attachment and input dependency is injected.
 */
import { mkdtempSync, writeFileSync, chmodSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCapture } from '../src/capture.js'
import { resolveConfig } from '../src/config.js'
import { createState } from '../src/state.js'
import { createTool } from '../src/tool.js'

/** Temp dirs created by this process; removed on exit so a test run leaves /tmp clean. */
const createdTempDirs = new Set()
let cleanupHookInstalled = false

function scheduleTempDirCleanup() {
  if (cleanupHookInstalled) return
  cleanupHookInstalled = true
  // One handler per test process (node --test isolates test files); deleting
  // on exit covers the fake bin dirs (~100 per run) and the other fixtures
  // without touching the files while a test is still using them.
  process.once('exit', () => {
    for (const dir of createdTempDirs) {
      try {
        rmSync(dir, { recursive: true, force: true })
      } catch {
        // best effort: /tmp cleanup never turns a run into a failure
      }
    }
  })
}

/** Temporary directory for one test file/run (removed when the process exits). */
export function tempDir(prefix = 'dsh-desktop-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  createdTempDirs.add(dir)
  scheduleTempDirCleanup()
  return dir
}

/** Normalized window fixture. */
export function windowFixture(overrides = {}) {
  return {
    id: '0x111111111111',
    pid: 1001,
    app: 'firefox',
    title: 'Firefox — Test',
    workspace: 1,
    workspace_name: '1',
    focused: false,
    hidden: false,
    mapped: true,
    floating: false,
    x: 80,
    y: 30,
    width: 2400,
    height: 1350,
    monitor: 0,
    ...overrides,
  }
}

/**
 * Fake Hyprland module with mutable windows, monitors and workspaces.
 * `focusWindow` follows Hyprland semantics: focusing a window on another
 * workspace switches the active workspace.
 */
export function makeFakeHypr(options = {}) {
  const state = {
    windows: (options.windows ?? [
      windowFixture({ id: '0xaaaa00000001', app: 'firefox', title: 'Firefox — Test', workspace: 1, focused: true }),
      windowFixture({ id: '0xbbbb00000002', app: 'Blender', title: 'Blender — scene.blend', workspace: 2, x: 100, y: 50, width: 1200, height: 800, pid: 2002 }),
      windowFixture({ id: '0xcccc00000003', app: 'foot', title: 'foot — shell', workspace: 1, x: 0, y: 0, width: 800, height: 600, pid: 3003 }),
    ]).map(window => ({ ...window })),
    monitors: (options.monitors ?? [
      { id: 0, name: 'eDP-1', x: 0, y: 0, width: 1920, height: 1080, physicalWidth: 1920, physicalHeight: 1080, scale: 1, focused: true, activeWorkspace: 1 },
      { id: 1, name: 'HDMI-A-1', x: 1920, y: 0, width: 1920, height: 1080, physicalWidth: 1920, physicalHeight: 1080, scale: 1, focused: false, activeWorkspace: 3 },
    ]).map(monitor => ({ ...monitor })),
    workspaces: options.workspaces ?? [
      { id: 1, name: '1', monitor: 'eDP-1' },
      { id: 2, name: '2', monitor: 'eDP-1' },
    ],
    activeWorkspaceId: options.activeWorkspaceId ?? 1,
    cursor: { x: 0, y: 0 },
    launched: [],
    calls: [],
  }
  const find = id => state.windows.find(window => String(window.id).toLowerCase() === String(id).toLowerCase())
  const setFocus = window => {
    for (const entry of state.windows) entry.focused = entry === window
    if (window !== undefined && window.workspace !== undefined) state.activeWorkspaceId = window.workspace
  }
  const api = {
    state,
    find,
    listWindows: async () => state.windows.map(window => ({ ...window })),
    activeWindow: async () => {
      const active = state.windows.find(window => window.focused)
      return active === undefined ? undefined : { ...active }
    },
    listMonitors: async () => state.monitors.map(monitor => ({ ...monitor })),
    focusedMonitor: async () => {
      const monitor = state.monitors.find(entry => entry.focused) ?? state.monitors[0]
      return monitor === undefined ? undefined : { ...monitor }
    },
    listWorkspaces: async () => state.workspaces.map(workspace => ({ ...workspace, windows: state.windows.filter(window => window.workspace === workspace.id).length })),
    activeWorkspace: async () => ({ id: state.activeWorkspaceId, name: String(state.activeWorkspaceId) }),
    focusWindow: async (id, opts = {}) => {
      if (opts.signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
      const window = find(id)
      if (window === undefined) throw new Error(`no window ${id}`)
      setFocus(window)
      state.calls.push(['focus', id])
    },
    closeWindow: async (id, opts = {}) => {
      if (opts.signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
      const index = state.windows.findIndex(window => window.id === id)
      if (index < 0) return
      const wasFocused = state.windows[index].focused
      state.windows.splice(index, 1)
      if (wasFocused) {
        const next = state.windows.find(window => window.workspace === state.activeWorkspaceId) ?? state.windows[0]
        if (next === undefined) setFocus(undefined)
        else setFocus(next)
      }
      state.calls.push(['close', id])
    },
    launch: async (command, opts = {}) => {
      if (opts.signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
      state.launched.push(command)
      state.calls.push(['launch', command])
    },
    switchWorkspace: async (workspace, opts = {}) => {
      if (opts.signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
      state.activeWorkspaceId = Number(workspace)
      const inWorkspace = state.windows.filter(window => window.workspace === state.activeWorkspaceId)
      const next = inWorkspace[inWorkspace.length - 1]
      setFocus(next)
      state.calls.push(['switch', Number(workspace)])
    },
    moveWindowToWorkspace: async (id, workspace, opts = {}) => {
      if (opts.signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
      const window = find(id)
      if (window === undefined) throw new Error(`no window ${id}`)
      window.workspace = Number(workspace)
      window.focused = false
      state.calls.push(['move', id, Number(workspace)])
    },
    waitForActive: async (id, opts = {}) => {
      if (opts.signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
      const window = find(id)
      return window !== undefined && window.focused === true ? { ...window } : undefined
    },
    waitForGone: async (id, opts = {}) => {
      if (opts.signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
      return find(id) === undefined
    },
    serverInfo: async () => ({ hyprland: 'v0.57.0-fake', monitors: state.monitors.map(monitor => ({ ...monitor })) }),
    cursorPosition: async () => ({ ...state.cursor }),
  }
  return api
}

/** Image width used by the fake capture; matches the default modelImageWidth. */
export const FAKE_IMAGE_WIDTH = 1568

function scaledSize(region, maxWidth = FAKE_IMAGE_WIDTH) {
  const width = Math.max(64, Math.min(maxWidth, Math.round(region.width)))
  const rawHeight = (region.height * width) / region.width
  let height = Math.max(2, Math.round(rawHeight))
  if (height % 2 !== 0) height += 1
  return { width, height }
}

/**
 * Fake capture + attachments pair. The capture records the region and the
 * attachments service returns a ref with the image dimensions the tool will
 * store in the session capture.
 */
export function makeFakeCaptureAndAttachments(options = {}) {
  const shared = { pending: undefined, saved: [], counter: 0 }
  const capture = createCapture(resolveConfig({ ...(options.config ?? {}), modelImageWidth: FAKE_IMAGE_WIDTH }), {
    grim: async () => Buffer.from('fake-png'),
    toJpeg: async () => Buffer.from('fake-jpeg'),
  })
  // Wrap the real createCapture with a fake grim that records the region so we
  // can compute the image size after ffmpeg scaling.
  const realCapture = capture
  const fakeCapture = {
    calls: [],
    async captureScreen(input = {}) {
      const monitor = input.monitor
      const region = monitor === undefined ? { x: 0, y: 0, width: 1920, height: 1080 } : { x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height }
      shared.pending = { kind: 'screen', region }
      const width = Math.max(64, Math.min(input.width ?? FAKE_IMAGE_WIDTH, region.width))
      const size = scaledSize(region, width)
      shared.pending.image = size
      fakeCapture.calls.push({ type: 'screen', region, monitor })
      return { jpeg: Buffer.from('fake-jpeg'), kind: 'screen', region, monitor: monitor === undefined ? undefined : { ...monitor } }
    },
    async captureWindow(window, input = {}) {
      const region = { x: window.x, y: window.y, width: window.width, height: window.height }
      shared.pending = { kind: 'window', region }
      const width = Math.max(64, Math.min(input.width ?? FAKE_IMAGE_WIDTH, region.width))
      shared.pending.image = scaledSize(region, width)
      fakeCapture.calls.push({ type: 'window', region, window: { ...window } })
      return { jpeg: Buffer.from('fake-jpeg'), kind: 'window', region, window: { ...window } }
    },
  }
  void realCapture
  const attachments = {
    async saveImage({ mediaType, name }) {
      shared.counter += 1
      const image = shared.pending?.image ?? { width: 1568, height: 882 }
      const ref = {
        attachmentId: `att-${shared.counter}`,
        mediaType: mediaType ?? 'image/jpeg',
        bytes: 1234,
        width: image.width,
        height: image.height,
        name: name ?? `capture-${shared.counter}.jpg`,
      }
      shared.saved.push(ref)
      return ref
    },
  }
  return { capture: fakeCapture, attachments, shared }
}

/** Fake input handler recording every call. */
export function makeFakeInput() {
  const calls = []
  let held = { buttons: [], keys: [] }
  const input = {
    calls,
    async status() {
      return { uinput: true, daemon: 'stopped', hint: undefined }
    },
    async click(options) {
      calls.push(['click', options])
      return `click ${options.button ?? 'left'} x${options.count ?? 1}`
    },
    async drag(options) {
      calls.push(['drag', options])
      return 'drag'
    },
    async scroll(options) {
      calls.push(['scroll', options])
      return 'scroll'
    },
    async typeText(text, options) {
      calls.push(['typeText', text, options])
      return `typed ${text.length} chars`
    },
    async keyEvent(key, event, options) {
      calls.push(['keyEvent', key, event, options])
      return `key ${key} ${event}`
    },
    async hotkey(keys, options) {
      calls.push(['hotkey', keys, options])
      return `hotkey ${keys.join('+')}`
    },
    async clipboardRead(options) {
      calls.push(['clipboardRead', options])
      return 'clipboard text'
    },
    async clipboardWrite(text, options) {
      calls.push(['clipboardWrite', text, options])
      return true
    },
    async moveMouse(x, y, options) {
      calls.push(['moveMouse', x, y, options])
      return { x, y }
    },
    async releaseAll(options) {
      calls.push(['releaseAll', options])
      return { released: [], error: undefined }
    },
    async shutdown() {
      calls.push(['shutdown'])
    },
    _held: () => held,
    _setHeld: value => {
      held = value
    },
  }
  return input
}

/** Fake tool context: attachments + logger; no llm by default. */
export function makeFakeCtx(attachments, llm) {
  const ctx = {
    get(name) {
      if (name === 'attachments') return attachments
      if (name === 'llm') return llm
      return undefined
    },
    logger: { info() {}, warn() {} },
  }
  return ctx
}

/** Fake execution context for a session. */
export function makeExec(sessionId = 'session-1', overrides = {}) {
  return {
    agent: {
      id: sessionId,
      session: { requestHeader: () => ({ config: { provider: 'test-provider', model: 'test-model' } }) },
      options: { provider: 'test-provider', model: 'test-model' },
    },
    signal: new AbortController().signal,
    ...overrides,
  }
}

/**
 * Build a complete tool with fake dependencies.
 * @param {{config?: object, sessionId?: string, hypr?: object}} [options]
 */
export function makeTool(options = {}) {
  const config = resolveConfig({ appAccess: 'autonomous', blenderExec: 'allow', ...(options.config ?? {}) })
  const hypr = options.hypr ?? makeFakeHypr()
  const input = options.input ?? makeFakeInput()
  const { capture, attachments, shared } = makeFakeCaptureAndAttachments({ config })
  const state = createState(config, { version: 'test-version' })
  const ctx = makeFakeCtx(attachments, options.llm)
  const env = options.env ?? makeFakeBin().env
  const tool = createTool({ ctx, config, state, capture, input, hypr, env })
  const sessionId = options.sessionId ?? 'session-1'
  const exec = makeExec(sessionId)
  const call = async (args, execOverride = exec) => await tool.execute(args, execOverride)
  return { tool, config, state, hypr, input, capture, attachments, shared, ctx, exec, sessionId, call, env }
}

/** Wait helper for route handlers. */
export async function waitFor(predicate, { timeoutMs = 2000, intervalMs = 20 } = {}) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await predicate()) return true
    if (Date.now() >= deadline) return false
    await new Promise(resolve => setTimeout(resolve, intervalMs))
  }
}

/** Create a temp dir with executable dummy binaries on PATH for input tests. */
export function makeFakeBin(extra = {}) {
  const dir = tempDir('dsh-desktop-bin-')
  for (const name of ['ydotool', 'ydotoold', 'wtype', 'wl-copy', 'wl-paste', 'hyprctl', 'blender', 'firefox']) {
    const path = join(dir, name)
    writeFileSync(path, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    chmodSync(path, 0o755)
  }
  return { dir, env: { PATH: `${dir}:/usr/bin:/bin`, ...extra } }
}

/** Create a fake /dev/uinput file with rw permissions for input tests. */
export function makeFakeUinput(dir) {
  const path = join(dir, 'uinput')
  writeFileSync(path, '')
  chmodSync(path, 0o600)
  return path
}

/** Ensure a directory exists. */
export function ensureDir(path) {
  mkdirSync(path, { recursive: true })
  return path
}
