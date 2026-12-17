/**
 * Structured errors and abort helpers.
 *
 * Every failure the model can act on carries a stable `CODE:` prefix in its
 * message, so the model can distinguish "take a fresh screenshot" from "the
 * pointer daemon is down" without parsing prose. The same prefix is recorded
 * in the panel history.
 *
 * @module dsh-desktop-hyprland/errors
 */

/**
 * Create an Error whose message starts with `CODE: `.
 * @param {string} code - stable error code.
 * @param {string} message - human/model readable detail.
 * @param {object} [extra] - extra properties merged into the error.
 * @returns {Error}
 */
export function fail(code, message, extra = {}) {
  const error = new Error(`${code}: ${message}`)
  error.code = code
  Object.assign(error, extra)
  return error
}

/** True when an error came from an aborted signal or our own abort helper. */
export function isAbortError(error) {
  return error?.name === 'AbortError' || error?.code === 'ABORTED' || error?.code === 'PAUSED'
}

/**
 * Combine several AbortSignals into one (AbortSignal.any fallback for older
 * Node builds). Returns undefined when there is no signal.
 * @param {...(AbortSignal|undefined)} signals
 * @returns {AbortSignal|undefined}
 */
export function combineSignals(...signals) {
  const list = signals.filter(signal => signal !== undefined && signal !== null)
  if (list.length === 0) return undefined
  if (list.length === 1) return list[0]
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    return AbortSignal.any(list)
  }
  const controller = new AbortController()
  const abort = event => {
    const reason = event?.target?.reason
    controller.abort(reason)
  }
  for (const signal of list) {
    if (signal.aborted) {
      controller.abort(signal.reason)
      return controller.signal
    }
    signal.addEventListener('abort', abort, { once: true })
  }
  return controller.signal
}

/**
 * Throw an abort error when the signal is already aborted.
 * @param {AbortSignal|undefined} signal
 * @param {string} [message]
 */
export function throwIfAborted(signal, message = 'operation cancelled') {
  if (signal?.aborted) {
    const error = new Error(`ABORTED: ${message}`)
    error.code = 'ABORTED'
    error.name = 'AbortError'
    throw error
  }
}

/** A pause-signal abort is reported as PAUSED rather than ABORTED. */
export function pauseError() {
  const error = new Error('PAUSED: desktop control is paused by the user in the "Escritorio en vivo" panel; do not retry, wait until the user resumes it')
  error.code = 'PAUSED'
  error.name = 'AbortError'
  return error
}
