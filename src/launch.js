/**
 * Launch policy.
 *
 * `launch` runs through the compositor, which executes the command with a
 * shell. Approving by the basename of the first token (the 1.0 behaviour) let
 * `blender --python /tmp/x.py`, `/tmp/firefox` and `foot -e ...` run without
 * approval. The policy here is narrower:
 *
 *   - autonomous launch only for a single bare binary name (no slash, no
 *     arguments, no whitespace) that is on `launchAllowlist` and resolves to an
 *     executable on PATH;
 *   - everything else (arguments, absolute/relative paths, unknown binaries)
 *     must pass through the approval hook, which shows the full command.
 *
 * The binary actually executed for an autonomous launch is the PATH-resolved
 * absolute path, not the bare name, so the compositor's environment cannot
 * resolve it to something else.
 *
 * @module dsh-desktop-hyprland/launch
 */
import { accessSync, constants, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

/** Characters allowed in a launch command. Keeps shell syntax out. */
export const SAFE_COMMAND = /^[A-Za-z0-9._+\-/:=@%, ]+$/

/**
 * Split a launch command into whitespace-separated tokens.
 * @param {string} command
 * @returns {string[]}
 */
export function splitCommand(command) {
  return String(command ?? '').trim().split(/\s+/).filter(Boolean)
}

/**
 * Resolve a bare executable name through PATH.
 * @param {string} name
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string|undefined} absolute path, or undefined when not found/executable.
 */
export function resolveOnPath(name, env = process.env) {
  if (typeof name !== 'string' || name === '' || name.includes('/')) return undefined
  // Relative PATH entries are ignored: resolving against the plugin's cwd
  // would make the executable depend on where the Host was started.
  const dirs = String(env?.PATH ?? '').split(':').filter(dir => dir !== '' && isAbsolute(dir))
  for (const dir of dirs) {
    const candidate = join(dir, name)
    try {
      if (!statSync(candidate).isFile()) continue
      accessSync(candidate, constants.X_OK)
      return candidate
    } catch {
      // not here; keep looking
    }
  }
  return undefined
}

/**
 * Decide how a launch command should be handled.
 * @param {unknown} command - raw model argument.
 * @param {object} config - normalized config.
 * @param {{env?: NodeJS.ProcessEnv}} [options]
 * @returns {{ok: boolean, raw: string, argv: string[], autonomous: boolean, executable: string, resolved?: string, reason?: string}}
 */
export function planLaunch(command, config, options = {}) {
  const env = options.env ?? process.env
  const raw = String(command ?? '').trim()
  if (raw === '') {
    return { ok: false, raw, argv: [], autonomous: false, executable: raw, reason: 'command is empty' }
  }
  if (!SAFE_COMMAND.test(raw)) {
    return {
      ok: false,
      raw,
      argv: [],
      autonomous: false,
      executable: raw,
      reason: 'the command may only contain letters, digits, dot, dash, underscore, plus, slash, colon, equals, at, percent, comma and single spaces',
    }
  }
  const argv = splitCommand(raw)
  const head = argv[0]
  const allowlist = new Set((config.launchAllowlist ?? []).map(entry => String(entry).toLowerCase()))
  const bare = !head.includes('/')
  const resolved = bare ? resolveOnPath(head, env) : undefined
  const listed = bare && argv.length === 1 && allowlist.has(head.toLowerCase())
  const autonomous = listed && resolved !== undefined
  return {
    ok: true,
    raw,
    argv,
    autonomous,
    executable: autonomous ? resolved : raw,
    resolved,
    ...(autonomous ? {} : { reason: listed ? `${head} is not resolvable on PATH` : 'not an allowlisted bare command' }),
  }
}
