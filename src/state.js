/**
 * Live plugin state: the human stop, panel token, history, frame cache and the
 * per-session capture used to map coordinates.
 *
 * Everything lives in the Harness Host's memory. If the Harness restarts, the
 * stop goes back to "live", captures are gone and the panel cache is empty:
 * these are execution-session data, not durable memory.
 *
 * A capture belongs to one agent session (the previous version kept a single
 * global `lastImage`, so two sessions or subagents could map coordinates against
 * each other's screenshots). The stop is deliberately global: one click in the
 * panel stops `desktop` for every session in this plugin instance.
 *
 * @module dsh-desktop-hyprland/state
 */
import { randomBytes } from 'node:crypto'

/** How many sessions keep a capture entry before the oldest is dropped. */
const SESSION_LIMIT = 32
/** How many entries the panel history keeps. */
const HISTORY_LIMIT = 12

/**
 * Stable session id for per-session captures and consent scoping.
 * The Agent's `id` is its SessionId; falls back to the legacy fields used by
 * tests and older callers.
 * @param {object} exec
 * @returns {string}
 */
export function sessionKeyOf(exec) {
  const candidates = [exec?.agent?.id, exec?.agent?.session?.id, exec?.sessionId]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate !== '') return candidate
  }
  return 'default'
}

/**
 * Create the shared state object.
 * @param {object} config - normalized config.
 * @param {{version?: string}} [meta]
 */
export function createState(config, meta = {}) {
  let pauseController = new AbortController()

  return {
    /** Token injected into the Web index; the panel authenticates with it. */
    token: randomBytes(18).toString('base64url'),
    /** Human stop: while true the tool refuses to operate. */
    paused: false,
    /** Who engaged the stop: "panel" or null. */
    pausedBy: null,
    /** Plugin version shown in status/panel. */
    version: meta.version ?? 'unknown',
    /** Last action recorded (also history[0]). */
    lastAction: undefined,
    /** Recent actions, newest first, capped at HISTORY_LIMIT. */
    history: [],
    /** Last frame served to the panel. */
    frame: { jpeg: undefined, ts: 0 },
    /** Summary of the last screenshot, for the panel. */
    lastCapture: undefined,
    /** Normalized configuration. */
    config,
    /** Per-agent-session state: { capture }. */
    sessions: new Map(),
    /** Current pause signal; aborted while paused. */
    get pauseSignal() {
      return pauseController.signal
    },

    /**
     * Per-session state. Keys are agent session ids (or "default" in tests).
     * @param {string} key
     */
    session(key) {
      const id = typeof key === 'string' && key !== '' ? key : 'default'
      let entry = this.sessions.get(id)
      if (entry === undefined) {
        if (this.sessions.size >= SESSION_LIMIT) {
          const oldest = this.sessions.keys().next().value
          this.sessions.delete(oldest)
        }
        entry = { capture: undefined }
        this.sessions.set(id, entry)
      }
      return entry
    },

    /**
     * Drop a session's capture (used by tests and on shutdown).
     * @param {string} key
     */
    dropSession(key) {
      this.sessions.delete(key)
    },

    /**
     * Record an action for the panel.
     * @param {string} action
     * @param {string} detail - short, already free of sensitive text.
     * @param {boolean} [ok]
     */
    note(action, detail, ok = true) {
      const entry = {
        ts: Date.now(),
        action: String(action),
        detail: String(detail ?? '').slice(0, 240),
        ok: ok !== false,
      }
      this.lastAction = entry
      this.history.unshift(entry)
      if (this.history.length > HISTORY_LIMIT) this.history.length = HISTORY_LIMIT
    },

    /**
     * Change the stop. Pausing aborts the in-flight action signal so a long
     * drag, typing run or Blender script stops as soon as possible; resuming
     * installs a fresh controller.
     * @param {boolean} paused
     * @param {string} [source]
     * @returns {boolean} whether the state changed.
     */
    setPaused(paused, source = 'panel') {
      const next = paused === true
      if (this.paused === next) return false
      this.paused = next
      this.pausedBy = next ? source : null
      if (next) pauseController.abort()
      else pauseController = new AbortController()
      this.note(next ? 'pause' : 'resume', `from ${source}`, true)
      return true
    },
  }
}
