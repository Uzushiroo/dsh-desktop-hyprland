/**
 * App consent recorded by the approval hook for one tool execution.
 *
 * The approval hook and the tool resolve window selectors in two separate
 * observations. A selector such as `title` (substring) or an implicit "active
 * window" can resolve to a different application between the user's
 * consent/approval and the action itself (TOCTOU). The hook records here the
 * app keys it allowed for a given execution object; `execute` re-checks the app
 * of the window it is about to observe or control against that record and
 * fails with `WINDOW_CHANGED` when they differ.
 *
 * Entries live in a WeakMap keyed by the execution object, are replaced on
 * every recorded decision and are cleared when `execute` finishes. When no
 * entry exists (`approval: "none"`, `appAccess: "autonomous"` without a prompt,
 * or direct tool calls in tests/E2E) the check is a no-op.
 *
 * @module dsh-desktop-hyprland/pending-consent
 */
import { fail } from './errors.js'
import { appKeyOf } from './windows.js'

/** @type {WeakMap<object, Set<string>>} */
const recorded = new WeakMap()

/**
 * Record the app keys covered by a hook decision for one execution.
 * Replaces any previous record for that execution; an empty list records
 * nothing (actions without an app target).
 * @param {object|undefined} exec - execution object passed to the hook and to `execute`.
 * @param {Iterable<string>} appKeys - normalized app keys (case-insensitive).
 */
export function recordConsent(exec, appKeys) {
  if (exec === null || typeof exec !== 'object') return
  const keys = new Set()
  for (const key of appKeys ?? []) {
    const normalized = String(key ?? '').trim().toLowerCase()
    if (normalized !== '') keys.add(normalized)
  }
  if (keys.size === 0) return
  recorded.set(exec, keys)
}

/**
 * App keys recorded for one execution, or undefined when the hook did not
 * record a decision for it.
 * @param {object|undefined} exec
 * @returns {Set<string>|undefined}
 */
export function consentKeysFor(exec) {
  if (exec === null || typeof exec !== 'object') return undefined
  return recorded.get(exec)
}

/** True when a consent/approval decision was recorded for this execution. */
export function hasConsentRecord(exec) {
  return consentKeysFor(exec) !== undefined
}

/** Forget the record of an execution (called when `execute` finishes). */
export function clearConsent(exec) {
  if (exec === null || typeof exec !== 'object') return
  recorded.delete(exec)
}

/**
 * Fail with `WINDOW_CHANGED` when the resolved target's app is not the one the
 * approval hook allowed for this execution. No-op when no decision was
 * recorded for `exec`.
 * @param {object|undefined} exec
 * @param {object|undefined} window - normalized target window, or undefined when there is no active/target window.
 * @param {string} [action]
 */
export function assertConsentTarget(exec, window, action = 'this action') {
  const keys = consentKeysFor(exec)
  if (keys === undefined || keys.size === 0) return
  const allowed = [...keys].join(', ')
  const now = window === undefined ? 'none' : appKeyOf(window)
  if (window !== undefined && keys.has(now)) return
  throw fail(
    'WINDOW_CHANGED',
    `the target window is now ${now}, but consent/approval for ${action} was for ${allowed}; take a fresh screenshot and select the window again (the selector may now match a different window)`,
  )
}
