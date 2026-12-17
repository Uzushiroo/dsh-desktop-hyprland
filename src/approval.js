/**
 * Approval and consent policy for the `desktop` tool.
 *
 * Two layers:
 *
 * 1. `approval` (the legacy switch):
 *    - "none": nothing asks (app consent is also disabled);
 *    - "mutations": autonomous for allowlisted bare launches, closing windows,
 *      and ordinary actions; asks for launches outside the allowlist and for
 *      `blender_exec` unless `blenderExec: "allow"`;
 *    - "all": asks for every action except pure reads (`status`, `windows`,
 *      `apps`, `wait`, `release_all`).
 *
 * 2. `appAccess: "ask"` (the default for new installs): before observing or
 *    controlling an application for the first time in a session, asks the user
 *    through the Harness user-questions channel. Options are "Allow for this
 *    session", "Always allow", "Deny" and "Always deny"; persistent decisions
 *    are stored by src/permissions.js. A denial is final until the user forgets
 *    it in the panel. This layer is skipped when `approval` is "all" (the
 *    per-call tool approval already asks) or "none" (explicitly no brakes).
 *
 * Launch policy lives in src/launch.js so the hook and the tool agree exactly:
 * only a single bare allowlisted binary on PATH is autonomous; arguments,
 * paths and unknown binaries ask, and the approval prompt shows the full
 * command.
 *
 * @module dsh-desktop-hyprland/approval
 */
import { readlinkSync } from 'node:fs'
import { TOOL_NAME, validateArgs } from './tool.js'
import { planLaunch } from './launch.js'
import { appKeyOf, describeCandidates, findWindow } from './windows.js'
import { sessionKeyOf } from './state.js'
import { recordConsent } from './pending-consent.js'

/** Actions that do not need an approval even in `all` mode. */
const READ_ONLY = new Set(['status', 'windows', 'apps', 'wait', 'release_all'])

/** Actions that do not touch (observe or control) an application window. */
const NO_APP_ACTIONS = new Set(['status', 'windows', 'apps', 'wait', 'release_all', 'launch'])

function readExe(pid) {
  if (!Number.isFinite(Number(pid))) return undefined
  try {
    return readlinkSync(`/proc/${Number(pid)}/exe`)
  } catch {
    return undefined
  }
}

/** Application identity record from a normalized window. */
export function appOfWindow(window) {
  const key = appKeyOf(window)
  const exe = readExe(window?.pid)
  return {
    key,
    name: String(window?.app ?? '').trim() || key,
    ...(exe === undefined ? {} : { exe }),
  }
}

function classified(code, message) {
  const error = new Error(`${code}: ${message}`)
  error.code = code
  return error
}

/** Strip control characters and cap a model-supplied label before showing it. */
function clean(value, max = 40) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, max)
}

/**
 * Application(s) an action is about to observe or control, for app consent.
 * Resolves selectors; returns [] only when the action genuinely has no app
 * target (inventory, workspace switch without a target, launch). Target
 * problems throw errors with the tool's own code (WINDOW_NOT_FOUND,
 * WINDOW_AMBIGUOUS, INVALID_ARGS); failures to query Hyprland throw raw
 * errors. The consent gate fails closed in both cases.
 */
export async function appsTouchedBy(args, { hypr, config }) {
  const action = typeof args?.action === 'string' ? args.action : ''
  if (NO_APP_ACTIONS.has(action)) return []
  if (action === 'clipboard') return [{ key: 'clipboard', name: 'Clipboard' }]
  const selector = {}
  if (args?.window_id !== undefined) selector.window_id = args.window_id
  if (args?.app !== undefined) selector.app = args.app
  if (args?.title !== undefined) selector.title = args.title
  const hasSelector = Object.keys(selector).length > 0

  if (hasSelector) {
    const windows = await hypr.listWindows()
    const found = findWindow(windows, selector)
    if (found.window !== undefined) return [appOfWindow(found.window)]
    const what = selector.window_id !== undefined ? `window_id ${clean(selector.window_id, 40)}` : [selector.app !== undefined ? `app=${JSON.stringify(clean(selector.app, 40))}` : '', selector.title !== undefined ? `title~${JSON.stringify(clean(selector.title, 40))}` : ''].filter(Boolean).join(' + ')
    if (found.error === 'WINDOW_AMBIGUOUS') {
      throw classified('WINDOW_AMBIGUOUS', `${found.detail}: ${describeCandidates(found.candidates)}`)
    }
    throw classified('WINDOW_NOT_FOUND', `no window matched the selector (${what}); run windows and pass an existing window_id, app or title`)
  }
  if (action === 'workspaces') {
    // Switching workspaces only: no app.
    return []
  }
  if (action === 'blender_exec') {
    const wanted = String(config.blenderClass).toLowerCase()
    const active = await hypr.activeWindow()
    if (active !== undefined && appKeyOf(active) === wanted) return [appOfWindow(active)]
    const windows = await hypr.listWindows()
    const matches = windows.filter(window => appKeyOf(window) === wanted)
    if (matches.length === 1) return [appOfWindow(matches[0])]
    if (matches.length > 1) throw classified('WINDOW_AMBIGUOUS', `${matches.length} "${config.blenderClass}" windows match: ${describeCandidates(matches)}`)
    throw classified('WINDOW_NOT_FOUND', `no "${config.blenderClass}" window is open; launch it or ask the user to open it`)
  }
  const active = await hypr.activeWindow()
  if (active !== undefined) return [appOfWindow(active)]
  throw classified('WINDOW_NOT_FOUND', 'there is no active window; pass an explicit window_id, app or title')
}

function labelOfApp(app) {
  return app.name || app.key
}

function displayAppName(app) {
  const name = labelOfApp(app)
  return name === '' ? name : `${name.charAt(0).toUpperCase()}${name.slice(1)}`
}

function appQuestion(app) {
  return {
    en: `Allow computer use to observe and control ${displayAppName(app)}?`,
    es: `¿Permitir que el control de escritorio observe y controle ${displayAppName(app)}?`,
  }
}

function appDetail() {
  return {
    en: 'The agent will be able to capture this app, click, type, press keys and read its visible content; a full-screen capture shows the focused monitor, including any other apps visible on it. It may read sensitive data on screen and act on your behalf. You can pause it at any time from the "Escritorio en vivo" / "Live desktop" panel. Closing or skipping this question, or answering with anything other than one of the options, denies the request.',
    es: 'El agente va a poder capturar esta app, hacer clic, escribir, pulsar teclas y leer lo visible; una captura de pantalla completa muestra el monitor enfocado, incluidas las demás apps visibles en él. Puede leer datos sensibles en pantalla y actuar en tu nombre. Podés pausarlo desde el panel "Escritorio en vivo" ("Live desktop"). Cerrar o saltar esta pregunta, o responder algo que no sea una de las opciones, deniega el pedido.',
  }
}

const ACTION_COPY = {
  screenshot: { en: 'take a screenshot', es: 'tome una captura' },
  focus: { en: 'focus a window', es: 'enfoque una ventana' },
  click: { en: 'click on the desktop', es: 'haga clic en el escritorio' },
  drag: { en: 'drag on the desktop', es: 'arrastre en el escritorio' },
  scroll: { en: 'scroll the desktop', es: 'haga scroll en el escritorio' },
  move: { en: 'move the pointer', es: 'mueva el puntero' },
  type: { en: 'type text', es: 'escriba texto' },
  key: { en: 'press a key', es: 'pulse una tecla' },
  hotkey: { en: 'press a key combination', es: 'pulse una combinación de teclas' },
  close: { en: 'close a window', es: 'cierre una ventana' },
  clipboard: { en: 'access the clipboard', es: 'acceda al portapapeles' },
  workspaces: { en: 'change workspaces', es: 'cambie de workspace' },
  blender_exec: { en: 'run a Python script in Blender', es: 'ejecute un script de Python en Blender' },
  launch: { en: 'start a program outside the allowlist', es: 'lance un programa fuera de la lista permitida' },
}

function hasTargetSelector(args) {
  return args?.window_id !== undefined || args?.app !== undefined || args?.title !== undefined
}

function targetLabel(args, lang = 'en', resolvedApp) {
  const app = resolvedApp !== undefined && resolvedApp !== '' ? clean(resolvedApp, 40) : (typeof args?.app === 'string' && args.app.trim() !== '' ? clean(args.app, 40) : undefined)
  if (app !== undefined) return `app ${app}`
  if (typeof args?.title === 'string' && args.title.trim() !== '') return `title "${clean(args.title, 40)}"`
  if (typeof args?.window_id === 'string' && args.window_id !== '') return `window ${clean(args.window_id, 40)}`
  return lang === 'es' ? 'ventana activa' : 'active window'
}

/** Short context appended to the approval prompt so the user knows what is approved. */
function actionContext(action, args, lang = 'en', options = {}) {
  switch (action) {
    case 'screenshot':
      if (hasTargetSelector(args)) return targetLabel(args, lang, options.resolvedApp)
      if (options.resolvedApp !== undefined && options.resolvedApp !== '') {
        return lang === 'es' ? `monitor enfocado, app ${clean(options.resolvedApp, 40)}` : `focused monitor, app ${clean(options.resolvedApp, 40)}`
      }
      return lang === 'es' ? 'monitor enfocado' : 'focused monitor'
    case 'focus':
    case 'click':
    case 'drag':
    case 'scroll':
    case 'move':
    case 'key':
    case 'hotkey':
    case 'close':
    case 'blender_exec':
      return targetLabel(args, lang, options.resolvedApp)
    case 'type': {
      const chars = typeof args?.text === 'string' ? args.text.length : 0
      return lang === 'es' ? `${chars} caracteres en ${targetLabel(args, lang, options.resolvedApp)}` : `${chars} chars on ${targetLabel(args, lang, options.resolvedApp)}`
    }
    case 'workspaces':
      return args?.workspace === undefined ? '' : (hasTargetSelector(args) || options.resolvedApp !== undefined ? targetLabel(args, lang, options.resolvedApp) : '')
    default:
      return ''
  }
}

function actionCopy(action, args, options = {}) {
  if (action === 'workspaces') {
    if (args?.workspace === undefined) return { en: 'list workspaces', es: 'liste los workspaces' }
    if (hasTargetSelector(args)) return { en: 'move a window to another workspace', es: 'mueva una ventana a otro workspace' }
    return { en: 'switch to another workspace', es: 'cambie a otro workspace' }
  }
  if (action === 'launch' && options.allowlisted === true) {
    return { en: 'start an allowlisted program', es: 'lance un programa de la lista permitida' }
  }
  return ACTION_COPY[action] ?? { en: `run action "${action}"`, es: `ejecute la acción "${action}"` }
}

function toolAsk(action, args, options = {}) {
  const copy = actionCopy(action, args, options)
  const ctxEn = actionContext(action, args, 'en', options)
  const ctxEs = actionContext(action, args, 'es', options)
  let reason = `The agent asks to ${copy.en}${ctxEn === '' ? '' : ` (${ctxEn})`}.`
  if (action === 'launch' && typeof args?.command === 'string') reason += ` Command: ${clean(args.command, 240)}`
  return {
    kind: 'ask',
    reason,
    displayReason: {
      en: `Allow the agent to ${copy.en}${ctxEn === '' ? '' : ` (${ctxEn})`}?`,
      es: `¿Permitir que el agente ${copy.es}${ctxEs === '' ? '' : ` (${ctxEs})`}?`,
    },
  }
}

/**
 * Install the `tools/pre-execute` hook.
 * @param {object} ctx - plugin context (needs `on` and `get`).
 * @param {{config: object, state?: object, permissions?: object, hypr: object, env?: NodeJS.ProcessEnv, logger?: object}} deps
 * @returns {Function} disposer
 */
export function installApproval(ctx, deps) {
  const { config, permissions, hypr } = deps
  const env = deps.env ?? process.env
  if (config.approval === 'none') return () => {}

  /** Ask the user about an application; returns {outcome, reason?}. */
  async function askApplication(exec, app, sessionId) {
    const questions = typeof ctx.get === 'function' ? ctx.get('userQuestions') : undefined
    if (questions === undefined || typeof questions.ask !== 'function') {
      return {
        outcome: 'unavailable',
        reason: `APP_APPROVAL_UNAVAILABLE: no user-answer channel is available to approve ${labelOfApp(app)}. Ask the user to allow it, or set appAccess:"autonomous" in the plugin config.`,
      }
    }
    const q = appQuestion(app)
    const detail = appDetail()
    const options = [
      { label: 'Allow for this session' },
      { label: 'Always allow' },
      { label: 'Deny' },
      { label: 'Always deny' },
    ]
    let result
    try {
      result = await questions.ask({
        agent: exec.agent,
        signal: exec.signal,
        questions: [
          {
            id: 'dsh-desktop-app-access',
            question: q.en,
            detail: detail.en,
            options,
            intent: {
              kind: 'approval',
              approve: 'Allow for this session',
              reject: 'Deny',
              remember: { approve: 'Always allow', reject: 'Always deny' },
              subject: { name: labelOfApp(app) },
              display: {
                question: q,
                detail,
                approve: { en: 'Allow for this session', es: 'Permitir esta sesión' },
              },
            },
          },
        ],
      })
    } catch (error) {
      if (exec.signal?.aborted) return { outcome: 'cancelled' }
      const code = String(error?.code ?? '')
      const message = String(error?.message ?? error)
      if (code === 'DELEGATED_CALLER' || /delegated task/i.test(message)) {
        return {
          outcome: 'unavailable',
          reason: `APP_APPROVAL_UNAVAILABLE: application approval is unavailable in delegated tasks. Ask the root agent to approve ${labelOfApp(app)} for this session (send_message), then retry; or set appAccess:"autonomous".`,
        }
      }
      if (code === 'ASK_CANCELLED' || /cancel/i.test(code) || /cancel/i.test(message)) {
        return { outcome: 'denied', reason: `APP_DENIED: the approval request for ${labelOfApp(app)} was cancelled or closed.` }
      }
      return {
        outcome: 'unavailable',
        reason: `APP_APPROVAL_UNAVAILABLE: could not ask for ${labelOfApp(app)}: ${message.slice(0, 200)}. Ask the user to allow it, or set appAccess:"autonomous".`,
      }
    }
    if (exec.signal?.aborted) return { outcome: 'cancelled' }
    const answers = Array.isArray(result?.answers) ? result.answers : []
    const answer = answers.find(entry => entry?.id === 'dsh-desktop-app-access')
    const selected = Array.isArray(answer?.selected) ? answer.selected : []
    const custom = String(answer?.custom ?? '').trim()
    // A clicked option is authoritative. Typed text alongside a selected row is
    // ambiguous and denies (never lets custom text override a click). The
    // numeric/text aliases only apply when nothing was selected: the DSH card
    // numbers the options 1-4 and a user may type the number instead of clicking.
    let chosen = selected.length === 1 && custom === '' ? selected[0] : undefined
    if (chosen === undefined && answer !== undefined && selected.length === 0) {
      const aliases = [
        ['Allow for this session', /^(?:1|allow for this session|permitir esta sesión|permitir esta sesion)$/i],
        ['Always allow', /^(?:2|always allow|permitir siempre)$/i],
        ['Deny', /^(?:3|deny|denegar)$/i],
        ['Always deny', /^(?:4|always deny|denegar siempre)$/i],
      ]
      for (const [label, pattern] of aliases) {
        if (pattern.test(custom)) { chosen = label; break }
      }
    }
    const persistError = error => {
      deps.logger?.warn?.(`dsh-desktop: could not persist permission for ${labelOfApp(app)}: ${error?.message ?? error}`)
    }
    if (chosen === 'Allow for this session') {
      permissions.allowSession(sessionId, app)
      return { outcome: 'allowed', scope: 'session' }
    }
    if (chosen === 'Always allow') {
      permissions.allowSession(sessionId, app)
      try {
        permissions.allowAlways(sessionId, app)
      } catch (error) {
        persistError(error)
      }
      return { outcome: 'allowed', scope: 'always' }
    }
    if (chosen === 'Deny') {
      permissions.denySession(sessionId, app)
      return { outcome: 'denied', reason: `APP_DENIED: the user denied access to ${labelOfApp(app)} for this session. Do not retry; ask the user or use another app.` }
    }
    if (chosen === 'Always deny') {
      permissions.denySession(sessionId, app)
      try {
        permissions.denyAlways(sessionId, app)
      } catch (error) {
        persistError(error)
      }
      return { outcome: 'denied', reason: `APP_DENIED: the user denied access to ${labelOfApp(app)} permanently. Do not retry; the user can forget it in the "Live desktop" panel.` }
    }
    return {
      outcome: 'denied',
      reason: `APP_DENIED: no valid answer was given for ${labelOfApp(app)}; the request is denied. Do not retry.`,
    }
  }

  /** Check consent for every app the action touches. */
  async function consentFor(exec, args) {
    let apps
    try {
      apps = await appsTouchedBy(args, { hypr, config })
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : undefined
      if (code === 'WINDOW_NOT_FOUND' || code === 'WINDOW_AMBIGUOUS' || code === 'TARGET_REQUIRED' || code === 'INVALID_ARGS' || code === 'UNKNOWN_ACTION') {
        // A target/argument problem has an authoritative tool code; return it
        // to the agent instead of masking it as an unavailable consent channel.
        return { outcome: 'denied', reason: String(error?.message ?? error) }
      }
      return {
        outcome: 'unavailable',
        reason: `APP_APPROVAL_UNAVAILABLE: could not determine which application the action touches (${String(error?.message ?? error).slice(0, 200)}). Check the compositor or set appAccess:"autonomous".`,
      }
    }
    if (apps.length === 0) return { outcome: 'allowed' }
    const sessionId = sessionKeyOf(exec)
    for (const app of apps) {
      const known = permissions.check(sessionId, app.key)
      if (known === 'allow') continue
      if (known === 'deny') {
        return {
          outcome: 'denied',
          reason: `APP_DENIED: ${labelOfApp(app)} is denied for this session. Do not retry; the user can allow it by forgetting the denial in the "Live desktop" panel.`,
        }
      }
      const result = await askApplication(exec, app, sessionId)
      if (result.outcome !== 'allowed') return result
    }
    // Remember which apps this execution was allowed to touch; the tool
    // re-checks the resolved target against this record right before acting
    // (the hook and the tool resolve selectors in two separate observations).
    recordConsent(exec, apps.map(app => app.key))
    return { outcome: 'allowed' }
  }

  const listener = async (exec, next) => {
    const decision = await next()
    if (exec?.name !== TOOL_NAME || decision?.kind !== 'allow') return decision
    const args = exec?.arguments !== null && typeof exec?.arguments === 'object' ? exec.arguments : {}
    const action = typeof args.action === 'string' ? args.action : ''

    // Validate arguments before asking in every mode: invalid or selector-less
    // calls should reach their authoritative INVALID_ARGS/TARGET_REQUIRED error
    // without a pointless approval prompt.
    try {
      validateArgs(exec?.arguments)
    } catch (error) {
      if (error?.code === 'INVALID_ARGS' || error?.code === 'UNKNOWN_ACTION' || error?.code === 'TARGET_REQUIRED') {
        return { kind: 'deny', reason: String(error.message ?? error) }
      }
      throw error
    }

    if (config.approval === 'all') {
      if (READ_ONLY.has(action)) return decision
      if (action === 'launch') {
        const plan = planLaunch(args.command, config, { env })
        return toolAsk('launch', args, { allowlisted: plan.ok && plan.autonomous })
      }
      // Resolve the target so the prompt names the app the user is approving;
      // if it cannot be resolved, the prompt still asks with "(active window)".
      let resolvedApp
      try {
        const apps = await appsTouchedBy(args, { hypr, config })
        if (apps.length > 0) {
          resolvedApp = apps[0].name
          // The approval prompt names this app; record the keys so the tool can
          // reject a target that resolves to a different app before acting.
          recordConsent(exec, apps.map(app => app.key))
        }
      } catch {
        resolvedApp = undefined
      }
      return toolAsk(action, args, { resolvedApp })
    }

    // App consent first: an app must be allowed before any observation or
    // control, including a Blender script approval. Launch has no app target.
    if (config.appAccess === 'ask') {
      const consent = await consentFor(exec, args)
      if (consent.outcome === 'cancelled') return { kind: 'cancel' }
      if (consent.outcome === 'denied' || consent.outcome === 'unavailable') {
        return { kind: 'deny', reason: consent.reason ?? `APP_DENIED: access to the application was denied.` }
      }
    }

    if (action === 'launch') {
      const plan = planLaunch(args.command, config, { env })
      if (!plan.ok || plan.autonomous) return decision
      return toolAsk('launch', args)
    }
    if (action === 'blender_exec' && config.blenderExec !== 'allow') {
      return toolAsk('blender_exec', args, { resolvedApp: hasTargetSelector(args) ? undefined : config.blenderClass })
    }
    return decision
  }

  return ctx.on('tools/pre-execute', listener)
}
