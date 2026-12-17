/**
 * Plugin configuration, normalized once when the plugin activates.
 *
 * The bundle is installed from a directory and has no npm dependencies, so
 * there is no exported Config schema: values arrive flat from the patch and are
 * validated here. Every numeric field has a bounded range so an absurd value
 * cannot break capture or input; every enum field falls back to a safe default
 * instead of throwing.
 *
 * @module dsh-desktop-hyprland/config
 */

/** Defaults. Keep in sync with README.md and cordis.patch.yml. */
export const DEFAULTS = Object.freeze({
  frameIntervalMs: 2000,
  frameWidth: 1280,
  modelImageWidth: 1568,
  jpegQuality: 4,
  actionDelayMs: 40,
  blenderClass: 'Blender',
  approval: 'mutations',
  // Terminals are deliberately NOT here: an autonomous terminal plus `type` is
  // arbitrary command execution without approval. Add them explicitly if you
  // accept that risk, or use appAccess:"ask".
  launchAllowlist: ['blender', 'firefox', 'gimp', 'krita', 'inkscape'],
  appAccess: 'ask',
  blenderExec: 'ask',
  blenderTimeoutMs: 15000,
})

/** Bare executable names only: no slash, no whitespace, no shell syntax. */
const BARE_NAME = /^[a-z0-9._+-]+$/

function toNumber(value) {
  if (typeof value === 'number') return value
  if (typeof value === 'string' && value.trim() !== '') return Number(value)
  return Number.NaN
}

function integerInRange(value, fallback, min, max) {
  const number = toNumber(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.round(number)))
}

function oneOf(value, allowed, fallback) {
  return typeof value === 'string' && allowed.includes(value) ? value : fallback
}

function launchList(value) {
  if (!Array.isArray(value)) return [...DEFAULTS.launchAllowlist]
  const entries = value
    .filter(entry => typeof entry === 'string')
    .map(entry => entry.trim().toLowerCase())
    .filter(entry => BARE_NAME.test(entry))
  return [...new Set(entries)]
}

/**
 * Normalize the `config` object from the bundle patch row.
 * @param {unknown} raw - raw config from the Loader.
 * @returns {object} complete configuration; never throws on bad input.
 */
export function resolveConfig(raw = {}) {
  const source = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw : {}
  return {
    frameIntervalMs: integerInRange(source.frameIntervalMs, DEFAULTS.frameIntervalMs, 500, 10000),
    frameWidth: integerInRange(source.frameWidth, DEFAULTS.frameWidth, 320, 2560),
    modelImageWidth: integerInRange(source.modelImageWidth, DEFAULTS.modelImageWidth, 320, 2048),
    jpegQuality: integerInRange(source.jpegQuality, DEFAULTS.jpegQuality, 2, 10),
    actionDelayMs: integerInRange(source.actionDelayMs, DEFAULTS.actionDelayMs, 0, 1000),
    blenderClass:
      typeof source.blenderClass === 'string' && source.blenderClass.trim() !== ''
        ? source.blenderClass.trim()
        : DEFAULTS.blenderClass,
    approval: oneOf(source.approval, ['mutations', 'all', 'none'], DEFAULTS.approval),
    launchAllowlist: launchList(source.launchAllowlist),
    appAccess: oneOf(source.appAccess, ['ask', 'autonomous'], DEFAULTS.appAccess),
    blenderExec: oneOf(source.blenderExec, ['ask', 'allow'], DEFAULTS.blenderExec),
    blenderTimeoutMs: integerInRange(source.blenderTimeoutMs, DEFAULTS.blenderTimeoutMs, 1000, 120000),
  }
}

export default resolveConfig
