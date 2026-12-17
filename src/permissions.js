/**
 * Per-application consent: session grants + persistent saved decisions.
 *
 * An application is identified by its window class (lowercased), e.g. `firefox`
 * or `blender`; the executable path is stored as metadata when `/proc/<pid>/exe`
 * is readable. Grants are checked in this order:
 *
 *   1. a decision taken for this agent session;
 *   2. a persistent decision saved by "Always allow" / "Always deny";
 *   3. otherwise the approval hook asks the user.
 *
 * Persistent decisions live in `$DSH_HOME/storages/dsh-desktop-permissions.json`
 * (0600, atomic write) and are managed by the user from the panel ("Forget" /
 * "Reset permissions"). The agent has no tool action to grant itself access or
 * to clear a denial.
 *
 * @module dsh-desktop-hyprland/permissions
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'

/** Resolve the default storage path. */
export function defaultPermissionsPath(env = process.env) {
  const home = typeof env?.DSH_HOME === 'string' && env.DSH_HOME !== '' ? env.DSH_HOME : join(homedir(), '.dsh')
  return join(home, 'storages', 'dsh-desktop-permissions.json')
}

function emptyState() {
  return { version: 1, apps: {} }
}

function validState(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  if (value.apps === null || typeof value.apps !== 'object' || Array.isArray(value.apps)) return false
  return true
}

function validRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && (value.decision === 'allow' || value.decision === 'deny')
}

/**
 * Create the permission store.
 * @param {{filePath?: string, env?: NodeJS.ProcessEnv, now?: () => number}} [options]
 */
export function createPermissionStore(options = {}) {
  const filePath = options.filePath ?? defaultPermissionsPath(options.env ?? process.env)
  const now = options.now ?? (() => Date.now())
  let persistent
  /** sessionId -> Map(appKey -> 'allow'|'deny') */
  const sessions = new Map()

  function load() {
    if (persistent !== undefined) return persistent
    try {
      if (!existsSync(filePath)) {
        persistent = emptyState()
        return persistent
      }
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
      persistent = validState(parsed)
        ? { version: 1, apps: Object.fromEntries(Object.entries(parsed.apps).filter(([key, record]) => key !== '' && validRecord(record))) }
        : emptyState()
    } catch {
      // Corrupt file: behave as empty without destroying it until the next write.
      persistent = emptyState()
    }
    return persistent
  }

  function persist() {
    const state = load()
    try {
      mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 })
      const temp = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
      writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 })
      renameSync(temp, filePath)
      try {
        chmodSync(filePath, 0o600)
      } catch {
        // best effort on filesystems without POSIX modes
      }
    } catch (error) {
      const wrapped = new Error(`could not save application permissions to ${filePath}: ${error?.message ?? error}`)
      wrapped.code = 'PERMISSIONS_WRITE_FAILED'
      throw wrapped
    }
  }

  function sessionMap(sessionId) {
    const id = typeof sessionId === 'string' && sessionId !== '' ? sessionId : 'default'
    let map = sessions.get(id)
    if (map === undefined) {
      map = new Map()
      sessions.set(id, map)
    }
    return map
  }

  /** Decision for (session, app): 'allow' | 'deny' | undefined. */
  function check(sessionId, appKey) {
    const key = String(appKey ?? '').toLowerCase()
    if (key === '') return undefined
    const session = sessions.get(typeof sessionId === 'string' && sessionId !== '' ? sessionId : 'default')
    const sessionDecision = session?.get(key)
    if (sessionDecision !== undefined) return sessionDecision
    const record = load().apps[key]
    return record?.decision === 'allow' || record?.decision === 'deny' ? record.decision : undefined
  }

  function savePersistent(app, decision) {
    const key = String(app.key ?? '').toLowerCase()
    if (key === '') throw new Error('application key is empty')
    const state = load()
    const previous = state.apps[key]
    state.apps[key] = {
      name: String(app.name ?? key),
      ...(typeof app.exe === 'string' && app.exe !== '' ? { exe: app.exe } : {}),
      decision,
      updatedAt: now(),
    }
    try {
      persist()
    } catch (error) {
      // Keep memory and disk consistent: a failed save must not look granted.
      if (previous === undefined) delete state.apps[key]
      else state.apps[key] = previous
      throw error
    }
  }

  /** Grant for this session only. */
  function allowSession(sessionId, app) {
    sessionMap(sessionId).set(String(app.key).toLowerCase(), 'allow')
  }

  /** Grant for this session and persistently. */
  function allowAlways(sessionId, app) {
    savePersistent(app, 'allow')
    sessionMap(sessionId).set(String(app.key).toLowerCase(), 'allow')
  }

  /** Deny for this session only. */
  function denySession(sessionId, app) {
    sessionMap(sessionId).set(String(app.key).toLowerCase(), 'deny')
  }

  /** Deny for this session and persistently. */
  function denyAlways(sessionId, app) {
    savePersistent(app, 'deny')
    sessionMap(sessionId).set(String(app.key).toLowerCase(), 'deny')
  }

  /** Remove an app from every session and from persistent storage. */
  function revoke(appKey) {
    const key = String(appKey ?? '').toLowerCase()
    let changed = false
    const state = load()
    if (state.apps[key] !== undefined) {
      const previousApps = state.apps
      const nextApps = { ...previousApps }
      delete nextApps[key]
      state.apps = nextApps
      try {
        persist()
      } catch (error) {
        state.apps = previousApps
        throw error
      }
      changed = true
    }
    // Session grants are dropped only after the persistent change is saved, so
    // a failed write leaves the visible state exactly as it was.
    for (const map of sessions.values()) {
      if (map.delete(key)) changed = true
    }
    return changed
  }

  /** Remove all persistent decisions and all session grants. */
  function reset() {
    const state = load()
    const previousApps = state.apps
    state.apps = {}
    try {
      persist()
    } catch (error) {
      state.apps = previousApps
      throw error
    }
    sessions.clear()
    return true
  }

  /**
   * List decisions for the panel. One entry per app key; `scope` is "always"
   * when a persistent record exists, otherwise "session".
   */
  function list() {
    const state = load()
    const merged = new Map()
    for (const [key, record] of Object.entries(state.apps)) {
      if (!validRecord(record)) continue
      merged.set(key, {
        key,
        name: typeof record.name === 'string' && record.name !== '' ? record.name : key,
        ...(typeof record.exe === 'string' && record.exe !== '' ? { exe: record.exe } : {}),
        decision: record.decision === 'deny' ? 'deny' : 'allow',
        scope: 'always',
      })
    }
    for (const map of sessions.values()) {
      for (const [key, decision] of map) {
        const existing = merged.get(key)
        if (existing !== undefined) {
          // Two sessions disagree: show the restrictive decision in the panel.
          // Revoking clears the app in every session anyway. A persistent
          // allow still wins in the panel (scope "always") even if a session
          // denied it; that session stays denied until the session ends or the
          // permission is forgotten (revoking clears the persistent record too).
          if (existing.scope !== 'always' && existing.decision !== decision) existing.decision = 'deny'
          continue
        }
        merged.set(key, { key, name: key, decision, scope: 'session' })
      }
    }
    return [...merged.values()].sort((a, b) => a.key.localeCompare(b.key))
  }

  /** Re-read the persistent file on next check (tests / external edits). */
  function reload() {
    persistent = undefined
  }

  return {
    path: filePath,
    check,
    allowSession,
    allowAlways,
    denySession,
    denyAlways,
    revoke,
    reset,
    list,
    reload,
    sessions,
  }
}
