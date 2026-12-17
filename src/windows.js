/**
 * Window selectors and target resolution.
 *
 * A selector is one of `window_id` (Hyprland address, `0x...`), `app` (window
 * class, case-insensitive, exact) or `title` (case-insensitive substring);
 * several may be combined with AND. Rules:
 *
 *   - an explicit selector that matches nothing is an error, never a fallback
 *     to the active window (1.0 closed the active window when `window_id` was a
 *     number or when `app` was ignored);
 *   - several matches are an error listing the candidates;
 *   - an omitted selector returns `undefined`; the action decides whether the
 *     active window is a valid default.
 *
 * @module dsh-desktop-hyprland/windows
 */
import { fail } from './errors.js'

/** Extract selector fields from tool args. */
export function selectorFromArgs(args = {}) {
  const selector = {}
  if (args.window_id !== undefined) selector.window_id = args.window_id
  if (args.app !== undefined) selector.app = args.app
  if (args.title !== undefined) selector.title = args.title
  return selector
}

/** True when any selector field is present. */
export function hasSelector(selector) {
  return selector?.window_id !== undefined || selector?.app !== undefined || selector?.title !== undefined
}

/** Normalize an app/class name for comparisons. */
export function appKeyOf(window) {
  return String(window?.app ?? '').trim().toLowerCase() || 'unknown'
}

/**
 * Pure matcher over a normalized window list.
 * @param {Array<object>} windows
 * @param {object} selector
 * @returns {{window?: object, error?: 'WINDOW_NOT_FOUND'|'WINDOW_AMBIGUOUS', candidates?: object[], detail?: string}}
 */
export function findWindow(windows, selector = {}) {
  const list = Array.isArray(windows) ? windows : []
  if (selector.window_id !== undefined) {
    const wanted = String(selector.window_id).toLowerCase()
    const match = list.find(window => String(window.id).toLowerCase() === wanted)
    if (match === undefined) {
      return { error: 'WINDOW_NOT_FOUND', detail: `no window with id ${selector.window_id}` }
    }
    return { window: match }
  }
  const app = selector.app === undefined ? undefined : String(selector.app).trim().toLowerCase()
  const title = selector.title === undefined ? undefined : String(selector.title).trim().toLowerCase()
  if (app === undefined && title === undefined) return { window: undefined }
  const matches = list.filter(window => {
    if (app !== undefined && appKeyOf(window) !== app) return false
    if (title !== undefined && !String(window.title ?? '').toLowerCase().includes(title)) return false
    return true
  })
  if (matches.length === 0) {
    return {
      error: 'WINDOW_NOT_FOUND',
      detail: `no window matches ${app !== undefined ? `app=${JSON.stringify(selector.app)}` : ''}${app !== undefined && title !== undefined ? ' and ' : ''}${title !== undefined ? `title~${JSON.stringify(selector.title)}` : ''}`,
    }
  }
  if (matches.length > 1) {
    return { error: 'WINDOW_AMBIGUOUS', candidates: matches, detail: `${matches.length} windows match; pass window_id` }
  }
  return { window: matches[0] }
}

/** Format a short candidate list for error messages. */
export function describeCandidates(candidates = []) {
  return candidates
    .slice(0, 8)
    .map(window => `${window.id} ${window.app} · ${String(window.title ?? '').slice(0, 48)} [ws ${window.workspace}]`)
    .join('; ')
}

/**
 * Resolve a selector against the live compositor.
 * @param {object} hypr - hypr module (listWindows).
 * @param {object} selector
 * @param {{required?: boolean, action?: string}} [options]
 * @returns {Promise<object|undefined>}
 */
export async function resolveWindow(hypr, selector, options = {}) {
  if (!hasSelector(selector)) {
    if (options.required === true) {
      throw fail('TARGET_REQUIRED', `${options.action ?? 'this action'} needs an explicit target: pass window_id, app or title (see action "windows")`)
    }
    return undefined
  }
  const windows = await hypr.listWindows()
  const result = findWindow(windows, selector)
  if (result.error === 'WINDOW_NOT_FOUND') {
    throw fail('WINDOW_NOT_FOUND', `${result.detail}; list windows with action "windows"`)
  }
  if (result.error === 'WINDOW_AMBIGUOUS') {
    throw fail('WINDOW_AMBIGUOUS', `${result.detail} (${describeCandidates(result.candidates)})`)
  }
  return result.window
}

/**
 * Resolve the target for an action that defaults to the active window.
 * @param {object} hypr
 * @param {object} selector
 * @param {{action?: string}} [options]
 */
export async function resolveTarget(hypr, selector, options = {}) {
  if (hasSelector(selector)) return await resolveWindow(hypr, selector, options)
  const active = await hypr.activeWindow()
  if (active === undefined) {
    throw fail('WINDOW_NOT_FOUND', `no active window; list windows with action "windows" and pass window_id, app or title`)
  }
  return active
}
