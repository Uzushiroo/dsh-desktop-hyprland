import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { installApproval } from '../src/approval.js'
import { resolveConfig } from '../src/config.js'
import { consentKeysFor } from '../src/pending-consent.js'
import { createPermissionStore } from '../src/permissions.js'
import { createState } from '../src/state.js'
import { TOOL_NAME } from '../src/tool.js'
import { makeFakeBin, makeFakeHypr, makeTool, tempDir } from './helpers.mjs'

const FIREFOX = '0xaaaa00000001'
const BLENDER = '0xbbbb00000002'
const FOOT = '0xcccc00000003'

function makeQuestions(respond, calls = []) {
  return {
    calls,
    async ask(request) {
      calls.push(request)
      if (typeof respond === 'function') return await respond(request)
      if (respond instanceof Error) throw respond
      const id = request.questions[0].id
      if (respond === undefined) return { answers: [] }
      if (typeof respond === 'object' && respond.custom !== undefined) {
        return { answers: [{ id, selected: respond.selected ?? [], custom: respond.custom }] }
      }
      return { answers: [{ id, selected: [respond] }] }
    },
  }
}

function setup(options = {}) {
  const dir = tempDir()
  const permissions = options.permissions ?? createPermissionStore({ filePath: join(dir, 'storages', 'dsh-desktop-permissions.json') })
  const hypr = options.hypr ?? makeFakeHypr()
  const env = options.env ?? makeFakeBin().env
  const config = resolveConfig({
    approval: 'mutations',
    appAccess: 'ask',
    blenderExec: 'ask',
    launchAllowlist: ['blender', 'firefox'],
    ...(options.config ?? {}),
  })
  let listener
  const ctx = {
    get(name) {
      return name === 'userQuestions' ? options.questions : undefined
    },
    on(event, handler) {
      if (event === 'tools/pre-execute') listener = handler
      return () => {
        if (listener === handler) listener = undefined
      }
    },
    logger: { warn() {} },
  }
  installApproval(ctx, { config, state: createState(config), permissions, hypr, env, logger: ctx.logger })
  const run = async (args, { agentId = 's1', next, signal } = {}) => {
    if (listener === undefined) return { kind: 'untouched' }
    const exec = { name: 'desktop', arguments: args, agent: { id: agentId }, signal }
    return await listener(exec, next ?? (async () => ({ kind: 'allow' })))
  }
  return { run, permissions, hypr, config, env, get listener() { return listener } }
}

/**
 * Hook + real tool sharing one execution object and one fake Hyprland, like
 * DSH does for a single tool call. `approve(args)` runs the pre-execute hook
 * (which may ask and record consent); `tool.execute(args, exec)` then runs the
 * action against the same compositor state.
 */
function makeConsentHarness(questions, configOverrides = {}) {
  const t = makeTool({
    config: {
      approval: 'mutations',
      appAccess: 'ask',
      blenderExec: 'ask',
      launchAllowlist: ['blender', 'firefox'],
      ...configOverrides,
    },
  })
  const permissions = createPermissionStore({ filePath: join(tempDir(), 'storages', 'dsh-desktop-permissions.json') })
  let listener
  const hookCtx = {
    get(name) {
      return name === 'userQuestions' ? questions : undefined
    },
    on(event, handler) {
      if (event === 'tools/pre-execute') listener = handler
      return () => {
        if (listener === handler) listener = undefined
      }
    },
    logger: { warn() {} },
  }
  installApproval(hookCtx, { config: t.config, state: t.state, permissions, hypr: t.hypr, env: t.env, logger: hookCtx.logger })
  const approve = async args => {
    // The Harness passes the tool name and the raw arguments on the execution
    // object; the hook uses both to decide and to record the approved app.
    t.exec.name = TOOL_NAME
    t.exec.arguments = args
    return await listener(t.exec, async () => ({ kind: 'allow' }))
  }
  return { ...t, permissions, listener, approve }
}

const ALLOW_ONCE = 'Allow for this session'
const ALWAYS_ALLOW = 'Always allow'
const DENY = 'Deny'
const ALWAYS_DENY = 'Always deny'

test('approval mutations: launch is autonomous only for bare allowlisted binaries', async () => {
  const questions = makeQuestions(ALLOW_ONCE)
  const { run } = setup({ questions, config: { appAccess: 'autonomous' } })
  assert.equal((await run({ action: 'launch', command: 'firefox' })).kind, 'allow')
  assert.equal((await run({ action: 'launch', command: 'blender' })).kind, 'allow')
  const withArgs = await run({ action: 'launch', command: 'blender --python /tmp/x.py' })
  assert.equal(withArgs.kind, 'ask')
  assert.match(withArgs.reason, /blender --python \/tmp\/x\.py/)
  assert.match(withArgs.displayReason.en, /start a program outside the allowlist/)
  const path = await run({ action: 'launch', command: '/tmp/evil/blender' })
  assert.equal(path.kind, 'ask')
  const unknown = await run({ action: 'launch', command: 'python3 -c 1' })
  assert.equal(unknown.kind, 'ask')
  // invalid commands are left for the tool to reject with INVALID_ARGS
  assert.equal((await run({ action: 'launch', command: 'blender; rm -rf /' })).kind, 'allow')
  assert.equal(questions.calls.length, 0)
})

test('approval mutations: close and ordinary actions stay autonomous; blender_exec asks unless allowed', async () => {
  const questions = makeQuestions(ALLOW_ONCE)
  const { run } = setup({ questions, config: { appAccess: 'autonomous' } })
  assert.equal((await run({ action: 'close', window_id: FOOT })).kind, 'allow')
  assert.equal((await run({ action: 'click', x: 1, y: 2 })).kind, 'allow')
  assert.equal((await run({ action: 'type', text: 'x' })).kind, 'allow')
  const blender = await run({ action: 'blender_exec', script: 'x = 1' })
  assert.equal(blender.kind, 'ask')
  assert.match(blender.reason, /Python script in Blender/)

  const allowed = setup({ questions, config: { appAccess: 'autonomous', blenderExec: 'allow' } })
  assert.equal((await allowed.run({ action: 'blender_exec', script: 'x = 1' })).kind, 'allow')
})

test('app consent: asks once per session with four options and approves after Allow for this session', async () => {
  const calls = []
  const questions = makeQuestions(ALLOW_ONCE, calls)
  const { run, permissions } = setup({ questions })
  const first = await run({ action: 'click', x: 10, y: 10 })
  assert.equal(first.kind, 'allow')
  assert.equal(calls.length, 1)
  const request = calls[0]
  assert.equal(request.questions.length, 1)
  const question = request.questions[0]
  assert.equal(question.id, 'dsh-desktop-app-access')
  assert.match(question.question, /Allow computer use to observe and control Firefox\?/)
  assert.match(question.detail, /capture this app/)
  assert.deepEqual(question.options.map(option => option.label), [ALLOW_ONCE, ALWAYS_ALLOW, DENY, ALWAYS_DENY])
  assert.equal(question.intent.kind, 'approval')
  assert.equal(question.intent.approve, ALLOW_ONCE)
  assert.equal(question.intent.reject, DENY)
  assert.deepEqual(question.intent.remember, { approve: ALWAYS_ALLOW, reject: ALWAYS_DENY })
  assert.equal(question.intent.subject.name, 'firefox')
  assert.match(question.intent.display.question.es, /¿Permitir/)
  assert.equal(request.agent.id, 's1')
  assert.equal(permissions.check('s1', 'firefox'), 'allow')
  assert.equal(permissions.list()[0].scope, 'session')

  // same session: no new prompt
  assert.equal((await run({ action: 'type', text: 'hi' })).kind, 'allow')
  assert.equal(calls.length, 1)
  // another session asks again
  assert.equal((await run({ action: 'click', x: 1, y: 1 }, { agentId: 's2' })).kind, 'allow')
  assert.equal(calls.length, 2)
})

test('app consent: Always allow persists and a new session is not asked', async () => {
  const calls = []
  const questions = makeQuestions(ALWAYS_ALLOW, calls)
  const { run, permissions } = setup({ questions })
  assert.equal((await run({ action: 'click', x: 10, y: 10 })).kind, 'allow')
  assert.equal(calls.length, 1)
  assert.equal(permissions.check('s2', 'firefox'), 'allow')
  assert.equal(permissions.list()[0].scope, 'always')
  assert.equal((await run({ action: 'click', x: 10, y: 10 }, { agentId: 's2' })).kind, 'allow')
  assert.equal(calls.length, 1)
})

test('app consent: Deny denies this session and is remembered; other sessions are asked again', async () => {
  const calls = []
  const questions = makeQuestions(DENY, calls)
  const { run, permissions } = setup({ questions })
  const denied = await run({ action: 'click', x: 10, y: 10 })
  assert.equal(denied.kind, 'deny')
  assert.match(denied.reason, /^APP_DENIED: the user denied access to firefox/)
  assert.equal(permissions.check('s1', 'firefox'), 'deny')
  const again = await run({ action: 'type', text: 'x' })
  assert.equal(again.kind, 'deny')
  assert.equal(calls.length, 1)
  const otherSession = await run({ action: 'click', x: 1, y: 1 }, { agentId: 's2' })
  assert.equal(otherSession.kind, 'deny')
  assert.equal(calls.length, 2)
})

test('app consent: Always deny persists and denies new sessions without asking', async () => {
  const calls = []
  const questions = makeQuestions(ALWAYS_DENY, calls)
  const { run, permissions } = setup({ questions })
  const first = await run({ action: 'click', x: 10, y: 10 })
  assert.equal(first.kind, 'deny')
  assert.match(first.reason, /permanently/)
  assert.equal(permissions.check('s9', 'firefox'), 'deny')
  assert.equal(permissions.list()[0].scope, 'always')
  const later = await run({ action: 'click', x: 10, y: 10 }, { agentId: 's9' })
  assert.equal(later.kind, 'deny')
  assert.match(later.reason, /^APP_DENIED: firefox is denied/)
  assert.equal(calls.length, 1)
})

test('app consent: cancelled, closed, custom or malformed answers deny without granting', async () => {
  for (const respond of [
    Object.assign(new Error('cancelled'), { code: 'ASK_CANCELLED' }),
    undefined,
    { selected: [ALLOW_ONCE], custom: 'do it' },
    { selected: [] },
    { selected: ['Something else'] },
  ]) {
    const calls = []
    const questions = makeQuestions(respond, calls)
    const { run, permissions } = setup({ questions })
    const result = await run({ action: 'click', x: 10, y: 10 })
    assert.equal(result.kind, 'deny', `expected deny for ${JSON.stringify(respond)}`)
    assert.match(result.reason, /^APP_DENIED/)
    assert.equal(permissions.check('s1', 'firefox'), undefined)
    // nothing was remembered: a second attempt asks again
    await run({ action: 'click', x: 10, y: 10 })
    assert.equal(calls.length, 2)
  }
})

test('app consent: a delegated task or missing question channel fails closed with a clear instruction', async () => {
  const delegated = makeQuestions(Object.assign(new Error('delegated'), { code: 'DELEGATED_CALLER' }))
  const one = setup({ questions: delegated })
  const result = await one.run({ action: 'click', x: 10, y: 10 })
  assert.equal(result.kind, 'deny')
  assert.match(result.reason, /^APP_APPROVAL_UNAVAILABLE: application approval is unavailable in delegated tasks/)
  assert.match(result.reason, /root agent/)
  assert.equal(one.permissions.check('s1', 'firefox'), undefined)

  const none = setup({ questions: undefined })
  const noChannel = await none.run({ action: 'click', x: 10, y: 10 })
  assert.equal(noChannel.kind, 'deny')
  assert.match(noChannel.reason, /^APP_APPROVAL_UNAVAILABLE: no user-answer channel/)
  assert.match(noChannel.reason, /appAccess:"autonomous"/)

  const broken = setup({ questions: makeQuestions(Object.assign(new Error('boom'), { code: 'INTERNAL' })) })
  const brokenResult = await broken.run({ action: 'click', x: 10, y: 10 })
  assert.equal(brokenResult.kind, 'deny')
  assert.match(brokenResult.reason, /^APP_APPROVAL_UNAVAILABLE: could not ask for firefox: boom/)
})

test('app consent: read-only actions and launch do not ask; target, clipboard and Blender are identified', async () => {
  const calls = []
  const questions = makeQuestions(ALLOW_ONCE, calls)
  const { run } = setup({ questions })
  for (const args of [
    { action: 'status' },
    { action: 'windows' },
    { action: 'apps' },
    { action: 'wait', ms: 1 },
    { action: 'release_all' },
    { action: 'workspaces' },
    { action: 'workspaces', workspace: 2 },
    { action: 'launch', command: 'firefox' },
  ]) {
    assert.equal((await run(args)).kind, 'allow', `no app consent for ${JSON.stringify(args)}`)
  }
  assert.equal(calls.length, 0)

  await run({ action: 'screenshot' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].questions[0].intent.subject.name, 'firefox')

  await run({ action: 'screenshot', window_id: BLENDER })
  assert.equal(calls.length, 2)
  assert.equal(calls[1].questions[0].intent.subject.name, 'Blender')
  assert.equal(calls[1].questions[0].id, 'dsh-desktop-app-access')

  await run({ action: 'clipboard', clipboard_action: 'read' })
  assert.equal(calls.length, 3)
  assert.equal(calls[2].questions[0].intent.subject.name, 'Clipboard')

  // Blender script: app consent first (new app key for the active session is
  // already allowed? blender was allowed in the same session above), then tool approval.
  const blender = await run({ action: 'blender_exec', script: 'x = 1' })
  assert.equal(blender.kind, 'ask')
  assert.match(blender.reason, /Python script in Blender/)
  assert.equal(calls.length, 3)

  // workspaces move asks about the target app; closing a bogus selector is
  // left for the tool to reject.
  const move = await run({ action: 'workspaces', window_id: FOOT, workspace: 2 })
  assert.equal(move.kind, 'allow')
  assert.equal(calls.length, 4)
  assert.equal(calls[3].questions[0].intent.subject.name, 'foot')
  // A selector that does not resolve fails closed: the app cannot be
  // identified, so consent is unavailable instead of silently allowed.
  const bogus = await run({ action: 'close', window_id: '0xdead' })
  assert.equal(bogus.kind, 'deny')
  assert.match(bogus.reason, /WINDOW_NOT_FOUND: no window matched the selector/)
  assert.equal(calls.length, 4)
})

test('app consent: Blender script asks for the app first and then for tool approval', async () => {
  const calls = []
  const questions = makeQuestions(ALWAYS_ALLOW, calls)
  const { run } = setup({ questions, config: { blenderClass: 'Blender' } })
  const result = await run({ action: 'blender_exec', script: 'x = 1' })
  assert.equal(result.kind, 'ask')
  assert.match(result.reason, /Python script in Blender/)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].questions[0].intent.subject.name, 'Blender')
  // allowed persistently now; blenderExec still asks on every call unless set to allow
  const again = await run({ action: 'blender_exec', script: 'y = 2' })
  assert.equal(again.kind, 'ask')
  assert.equal(calls.length, 1)
  const permissive = setup({ questions, config: { blenderExec: 'allow', permissions: undefined } })
  assert.equal((await permissive.run({ action: 'blender_exec', script: 'x = 1' })).kind, 'allow')
})

test('approval all: every action except pure reads asks, with action-specific reasons and no app prompts', async () => {
  const calls = []
  const questions = makeQuestions(ALLOW_ONCE, calls)
  const { run } = setup({ questions, config: { approval: 'all' } })
  for (const args of [
    { action: 'status' },
    { action: 'windows' },
    { action: 'apps' },
    { action: 'wait', ms: 1 },
    { action: 'release_all' },
  ]) {
    assert.equal((await run(args)).kind, 'allow')
  }
  const screenshot = await run({ action: 'screenshot' })
  assert.equal(screenshot.kind, 'ask')
  assert.match(screenshot.displayReason.en, /take a screenshot/)
  const click = await run({ action: 'click', x: 1, y: 2 })
  assert.equal(click.kind, 'ask')
  assert.match(click.displayReason.en, /click on the desktop/)
  const close = await run({ action: 'close', window_id: FOOT })
  assert.equal(close.kind, 'ask')
  assert.match(close.displayReason.en, /close a window/)
  const launch = await run({ action: 'launch', command: 'firefox --new-window' })
  assert.equal(launch.kind, 'ask')
  assert.match(launch.reason, /firefox --new-window/)
  const blender = await run({ action: 'blender_exec', script: 'x = 1' })
  assert.equal(blender.kind, 'ask')
  assert.match(blender.displayReason.en, /run a Python script in Blender/)
  // The Spanish prompt uses the subjunctive after "que el agente"; a live DSH
  // run surfaced "¿Permitir que el agente lanzar un programa…?" before this fix.
  assert.match(screenshot.displayReason.es, /¿Permitir que el agente tome una captura/)
  assert.match(click.displayReason.es, /¿Permitir que el agente haga clic en el escritorio/)
  assert.match(close.displayReason.es, /¿Permitir que el agente cierre una ventana/)
  assert.match(launch.displayReason.es, /¿Permitir que el agente lance un programa fuera de la lista permitida/)
  assert.match(blender.displayReason.es, /¿Permitir que el agente ejecute un script de Python en Blender/)
  assert.equal(calls.length, 0)
})

test('approval none: no hook is installed and nothing asks or runs consent', async () => {
  const calls = []
  const questions = makeQuestions(ALLOW_ONCE, calls)
  const { run, listener } = setup({ questions, config: { approval: 'none' } })
  assert.equal(listener, undefined)
  assert.equal((await run({ action: 'click', x: 1, y: 1 })).kind, 'untouched')
  assert.equal(calls.length, 0)
})

test('approval: decisions from the next hook and non-desktop tools are passed through untouched', async () => {
  const calls = []
  const questions = makeQuestions(ALLOW_ONCE, calls)
  const { run, listener } = setup({ questions })
  assert.equal((await run({ action: 'click', x: 1, y: 1 }, { next: async () => ({ kind: 'deny', reason: 'rule' }) })).kind, 'deny')
  assert.equal((await run({ action: 'click', x: 1, y: 1 }, { next: async () => ({ kind: 'ask', reason: 'rule' }) })).kind, 'ask')
  assert.equal(calls.length, 0)
  const other = await listener({ name: 'bash', arguments: { action: 'click' }, agent: { id: 's1' } }, async () => ({ kind: 'allow' }))
  assert.equal(other.kind, 'allow')
  assert.equal(calls.length, 0)
})

test('approval: appAccess autonomous skips application prompts but keeps launch and Blender approval', async () => {
  const calls = []
  const questions = makeQuestions(ALLOW_ONCE, calls)
  const { run } = setup({ questions, config: { appAccess: 'autonomous' } })
  assert.equal((await run({ action: 'click', x: 1, y: 1 })).kind, 'allow')
  assert.equal((await run({ action: 'screenshot' })).kind, 'allow')
  assert.equal((await run({ action: 'blender_exec', script: 'x = 1' })).kind, 'ask')
  assert.equal((await run({ action: 'launch', command: 'blender --python /tmp/x.py' })).kind, 'ask')
  assert.equal(calls.length, 0)
})

test('approval: an aborted approval request returns cancel', async () => {
  const controller = new AbortController()
  const questions = makeQuestions(async () => {
    controller.abort()
    throw Object.assign(new Error('aborted'), { name: 'AbortError' })
  })
  const { run } = setup({ questions })
  const result = await run({ action: 'click', x: 1, y: 1 }, { signal: controller.signal })
  assert.equal(result.kind, 'cancel')
})

test('approval: a selector that matches a non-active window prompts for that window, not the active one', async () => {
  const calls = []
  const questions = makeQuestions(ALWAYS_ALLOW, calls)
  const { run } = setup({ questions })
  const result = await run({ action: 'click', window_id: BLENDER, x: 10, y: 10 })
  assert.equal(result.kind, 'allow')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].questions[0].intent.subject.name, 'Blender')
  assert.equal((await run({ action: 'click', x: 10, y: 10 })).kind, 'allow')
  // firefox is still unasked and not granted
  assert.equal(calls.length, 2)
  assert.equal(calls[1].questions[0].intent.subject.name, 'firefox')
})

test('app consent: typed option numbers and labels are accepted; invalid custom text still denies', async () => {
  for (const [custom, outcome, scope] of [
    ['1', 'allowed', 'session'],
    ['Allow for this session', 'allowed', 'session'],
    ['2', 'allowed', 'always'],
    ['3', 'denied', undefined],
    ['4', 'denied', undefined],
  ]) {
    const questions = makeQuestions({ custom })
    const { run } = setup({ questions })
    const result = await run({ action: 'click', x: 1, y: 2 })
    assert.equal(result.kind, outcome === 'allowed' ? 'allow' : 'deny', `custom ${JSON.stringify(custom)}`)
    if (outcome === 'denied') assert.match(result.reason, /APP_DENIED/)
    if (scope !== undefined) assert.equal((await run({ action: 'click', x: 1, y: 2 })).kind, 'allow')
  }
  const invalid = makeQuestions({ custom: 'maybe' })
  const denied = await setup({ questions: invalid }).run({ action: 'screenshot' })
  assert.equal(denied.kind, 'deny')
  assert.match(denied.reason, /APP_DENIED: no valid answer/)
  // A clicked row plus typed text is ambiguous: it must deny, never let the
  // typed number override the clicked option.
  const mixed = makeQuestions({ selected: ['Deny'], custom: '1' })
  const mixedResult = await setup({ questions: mixed }).run({ action: 'screenshot' })
  assert.equal(mixedResult.kind, 'deny')
  assert.match(mixedResult.reason, /APP_DENIED/)
})

test('app consent: invalid args and missing required selectors fail before any prompt', async () => {
  const questions = makeQuestions(ALLOW_ONCE)
  const { run } = setup({ questions })
  const noSelector = await run({ action: 'close' })
  assert.equal(noSelector.kind, 'deny')
  assert.match(noSelector.reason, /TARGET_REQUIRED/)
  const focusNoSelector = await run({ action: 'focus' })
  assert.equal(focusNoSelector.kind, 'deny')
  assert.match(focusNoSelector.reason, /TARGET_REQUIRED/)
  const numericId = await run({ action: 'click', window_id: 7, x: 1, y: 2 })
  assert.equal(numericId.kind, 'deny')
  assert.match(numericId.reason, /INVALID_ARGS/)
  const unknown = await run({ action: 'explode' })
  // Unknown actions are not app-consent actions; the tool rejects them. No prompt.
  assert.equal(questions.calls.length, 0)
  assert.ok(unknown.kind === 'deny' || unknown.kind === 'allow')
})

test('app consent: an ambiguous selector denies with WINDOW_AMBIGUOUS and candidates', async () => {
  const hypr = makeFakeHypr({
    windows: [
      { id: '0xaaaa00000001', pid: 1001, app: 'firefox', title: 'One', workspace: 1, workspace_name: '1', focused: true, hidden: false, mapped: true, floating: false, x: 0, y: 0, width: 800, height: 600, monitor: 0 },
      { id: '0xbbbb00000002', pid: 1002, app: 'firefox', title: 'Two', workspace: 1, workspace_name: '1', focused: false, hidden: false, mapped: true, floating: false, x: 0, y: 0, width: 800, height: 600, monitor: 0 },
    ],
  })
  const questions = makeQuestions(ALLOW_ONCE)
  const { run } = setup({ questions, hypr })
  const result = await run({ action: 'close', app: 'firefox' })
  assert.equal(result.kind, 'deny')
  assert.match(result.reason, /WINDOW_AMBIGUOUS/)
  assert.match(result.reason, /0xaaaa00000001/)
  assert.match(result.reason, /0xbbbb00000002/)
  assert.equal(questions.calls.length, 0)
})

test('app consent fails closed when Hyprland cannot identify the target or there is no active window', async () => {
  // listWindows fails for an explicit selector: no prompt, no silent allow.
  const failing = makeFakeHypr()
  const brokenList = { ...failing, listWindows: async () => { throw new Error('hyprctl failed') } }
  const one = setup({ questions: makeQuestions(ALLOW_ONCE), hypr: brokenList })
  const bySelector = await one.run({ action: 'click', window_id: FOOT, x: 1, y: 2 })
  assert.equal(bySelector.kind, 'deny')
  assert.match(bySelector.reason, /APP_APPROVAL_UNAVAILABLE: could not determine which application/)
  assert.equal(one.listener === undefined, false)

  // No active window and no selector: screenshot must not capture the monitor
  // without consent.
  const noFocus = makeFakeHypr()
  for (const window of noFocus.state.windows) window.focused = false
  const questions = makeQuestions(ALLOW_ONCE)
  const two = setup({ questions, hypr: noFocus })
  const screenshot = await two.run({ action: 'screenshot' })
  assert.equal(screenshot.kind, 'deny')
  assert.match(screenshot.reason, /WINDOW_NOT_FOUND: there is no active window/)
  assert.equal(questions.calls.length, 0)

  // activeWindow throws: same fail-closed result.
  const empty = makeFakeHypr()
  const brokenActive = { ...empty, activeWindow: async () => { throw new Error('no compositor') } }
  const three = setup({ questions: makeQuestions(ALLOW_ONCE), hypr: brokenActive })
  const shot = await three.run({ action: 'screenshot' })
  assert.equal(shot.kind, 'deny')
  assert.match(shot.reason, /APP_APPROVAL_UNAVAILABLE/)
})

test('approval all: prompts name the target and use accurate launch/workspaces wording', async () => {
  const { run } = setup({ questions: makeQuestions(ALLOW_ONCE), config: { approval: 'all' } })
  const type = await run({ action: 'type', text: 'hola', app: 'foot' })
  assert.equal(type.kind, 'ask')
  assert.match(type.displayReason.en, /type text \(4 chars on app foot\)/)
  const close = await run({ action: 'close', window_id: FOOT })
  assert.match(close.displayReason.en, /close a window \(app foot\)/)
  const switchWs = await run({ action: 'workspaces', workspace: 2 })
  assert.match(switchWs.displayReason.en, /switch to another workspace/)
  const listWs = await run({ action: 'workspaces' })
  assert.match(listWs.displayReason.en, /list workspaces/)
  const moveWs = await run({ action: 'workspaces', window_id: FOOT, workspace: 2 })
  assert.match(moveWs.displayReason.en, /move a window to another workspace \(app foot\)/)
  const allowlisted = await run({ action: 'launch', command: 'firefox' })
  assert.match(allowlisted.displayReason.en, /start an allowlisted program/)
  const outside = await run({ action: 'launch', command: 'firefox --version' })
  assert.match(outside.displayReason.en, /start a program outside the allowlist/)
  assert.match(outside.reason, /firefox --version/)
  const blender = await run({ action: 'blender_exec', script: 'x = 1' })
  assert.match(blender.displayReason.en, /run a Python script in Blender \(app Blender\)/)
  // Without a selector the prompt resolves the active window's app; screenshot
  // says it captures the focused monitor, not just one app.
  const clickActive = await run({ action: 'click', x: 1, y: 2 })
  assert.match(clickActive.displayReason.en, /click on the desktop \(app firefox\)/)
  const shot = await run({ action: 'screenshot' })
  assert.match(shot.displayReason.en, /take a screenshot \(focused monitor, app firefox\)/)
  // Invalid calls in approval:all are rejected before any prompt.
  const invalidAll = await run({ action: 'close' })
  assert.equal(invalidAll.kind, 'deny')
  assert.match(invalidAll.reason, /TARGET_REQUIRED/)
  // A selector's raw app string is capped and control characters stripped.
  const longApp = await run({ action: 'close', app: 'a'.repeat(120) + '\nX' })
  assert.equal(longApp.kind, 'ask')
  assert.ok(!longApp.displayReason.en.includes('\n'))
  assert.ok(longApp.displayReason.en.length < 200, longApp.displayReason.en)
})

test('consent TOCTOU: a matching target proceeds and the record does not leak into later calls', async () => {
  const questions = makeQuestions(ALLOW_ONCE)
  const h = makeConsentHarness(questions)
  const firefox = h.hypr.state.windows.find(window => window.id === FIREFOX)
  firefox.title = 'Work — Firefox'
  // The hook resolves `title: "Work"` to firefox, asks, and records the app.
  assert.equal((await h.approve({ action: 'screenshot', window_id: FIREFOX })).kind, 'allow')
  assert.equal(questions.calls.length, 1)
  assert.equal(questions.calls[0].questions[0].intent.subject.name, 'firefox')
  assert.equal(consentKeysFor(h.exec)?.has('firefox'), true)
  const shot = await h.tool.execute({ action: 'screenshot', window_id: FIREFOX }, h.exec)
  assert.match(shot.text, /Screenshot of window firefox/)
  // The execution finished: the record is gone, so the next call decides on
  // its own hook rather than on a stale approval.
  assert.equal(consentKeysFor(h.exec), undefined)

  // Same selector, same app: the approval (already allowed for the session,
  // no new prompt) matches the resolved target and the click is dispatched.
  assert.equal((await h.approve({ action: 'click', title: 'Work', x: 100, y: 100 })).kind, 'allow')
  assert.equal(questions.calls.length, 1)
  const click = await h.tool.execute({ action: 'click', title: 'Work', x: 100, y: 100 }, h.exec)
  assert.match(click.text, /clicked left x1 at logical/)
  assert.equal(h.input.calls.filter(call => call[0] === 'click').length, 1)
  assert.equal(consentKeysFor(h.exec), undefined)

  // A direct call with no hook record (approval:"none"/autonomous or E2E) is
  // not blocked by a leftover approval for another app.
  const closed = await h.tool.execute({ action: 'close', window_id: BLENDER }, h.exec)
  assert.match(closed.text, /closed Blender/)
})

test('consent TOCTOU: a selector that resolves to another app after approval fails WINDOW_CHANGED before touching focus or input', async () => {
  const questions = makeQuestions(ALLOW_ONCE)
  const h = makeConsentHarness(questions)
  const firefox = h.hypr.state.windows.find(window => window.id === FIREFOX)
  const blender = h.hypr.state.windows.find(window => window.id === BLENDER)
  firefox.title = 'Work — Firefox'
  blender.title = 'Blender — scene.blend'
  // A fresh capture is required before a pointer action; take it while the
  // selector still resolves to firefox (the approved app).
  assert.equal((await h.approve({ action: 'screenshot', window_id: FIREFOX })).kind, 'allow')
  await h.tool.execute({ action: 'screenshot', window_id: FIREFOX }, h.exec)
  // Approval sees firefox and the user allows firefox.
  assert.equal((await h.approve({ action: 'click', title: 'Work', x: 100, y: 100 })).kind, 'allow')
  // firefox is already allowed for this session, so no new prompt; the hook
  // still records it as the app this execution is allowed to touch.
  assert.equal(questions.calls.length, 1)
  assert.equal(questions.calls[0].questions[0].intent.subject.name, 'firefox')
  // Between approval and execution the selector starts matching Blender.
  firefox.title = 'Notes — Firefox'
  blender.title = 'Work — Blender'
  await assert.rejects(
    () => h.tool.execute({ action: 'click', title: 'Work', x: 100, y: 100 }, h.exec),
    error => error.code === 'WINDOW_CHANGED'
      && /target window is now blender/.test(error.message)
      && /consent\/approval for click was for firefox/.test(error.message)
      && /fresh screenshot/.test(error.message),
  )
  // Nothing was focused, captured, consumed or injected.
  assert.equal(h.input.calls.filter(call => call[0] === 'click').length, 0)
  assert.equal(h.hypr.state.windows.find(window => window.focused).id, FIREFOX)
  assert.equal(h.state.session('session-1').capture.consumed, false)
  assert.equal(consentKeysFor(h.exec), undefined)
})

test('consent TOCTOU: full-screen screenshots, approval:all and blender_exec re-check the resolved app', async () => {
  // 1. Full-screen screenshot: consent was for the active app (firefox).
  const questions = makeQuestions(ALLOW_ONCE)
  const h = makeConsentHarness(questions)
  assert.equal((await h.approve({ action: 'screenshot' })).kind, 'allow')
  assert.equal(questions.calls[0].questions[0].intent.subject.name, 'firefox')
  await h.hypr.focusWindow(BLENDER)
  await assert.rejects(
    () => h.tool.execute({ action: 'screenshot' }, h.exec),
    error => error.code === 'WINDOW_CHANGED' && /target window is now blender/.test(error.message) && /was for firefox/.test(error.message),
  )
  // The unapproved screen was never captured or attached.
  assert.equal(h.capture.calls.length, 0)
  assert.equal(h.shared.saved.length, 0)
  assert.equal(consentKeysFor(h.exec), undefined)

  // The active window can also disappear between consent and capture.
  const gone = makeConsentHarness(makeQuestions(ALLOW_ONCE))
  assert.equal((await gone.approve({ action: 'screenshot' })).kind, 'allow')
  for (const window of gone.hypr.state.windows) window.focused = false
  await assert.rejects(
    () => gone.tool.execute({ action: 'screenshot' }, gone.exec),
    error => error.code === 'WINDOW_CHANGED' && /target window is now none/.test(error.message) && /was for firefox/.test(error.message),
  )
  assert.equal(gone.capture.calls.length, 0)

  // 2. approval:"all": the prompt names the resolved app, and the tool checks it.
  const all = makeConsentHarness(makeQuestions(ALLOW_ONCE), { approval: 'all' })
  const allFirefox = all.hypr.state.windows.find(window => window.id === FIREFOX)
  const allBlender = all.hypr.state.windows.find(window => window.id === BLENDER)
  allFirefox.title = 'Work — Firefox'
  allBlender.title = 'Blender — scene.blend'
  // Establishing the capture also goes through the approval:all hook.
  assert.equal((await all.approve({ action: 'screenshot', window_id: FIREFOX })).kind, 'ask')
  await all.tool.execute({ action: 'screenshot', window_id: FIREFOX }, all.exec)
  const asked = await all.approve({ action: 'click', title: 'Work', x: 100, y: 100 })
  assert.equal(asked.kind, 'ask')
  assert.match(asked.displayReason.en, /click on the desktop \(app firefox\)/)
  assert.equal(consentKeysFor(all.exec)?.has('firefox'), true)
  allFirefox.title = 'Notes — Firefox'
  allBlender.title = 'Work — Blender'
  await assert.rejects(
    () => all.tool.execute({ action: 'click', title: 'Work', x: 100, y: 100 }, all.exec),
    error => error.code === 'WINDOW_CHANGED' && /target window is now blender/.test(error.message) && /was for firefox/.test(error.message),
  )
  assert.equal(all.input.calls.filter(call => call[0] === 'click').length, 0)

  // 3. blender_exec with an explicit selector: consent was for Blender, the
  //    selector now matches firefox; the mismatch is reported before any input.
  const bQuestions = makeQuestions(ALLOW_ONCE)
  const b = makeConsentHarness(bQuestions)
  const bFirefox = b.hypr.state.windows.find(window => window.id === FIREFOX)
  const bBlender = b.hypr.state.windows.find(window => window.id === BLENDER)
  bFirefox.title = 'Notes — Firefox'
  bBlender.title = 'Work — scene.blend'
  const blenderDecision = await b.approve({ action: 'blender_exec', title: 'Work', script: 'x = 1' })
  assert.equal(blenderDecision.kind, 'ask')
  assert.equal(bQuestions.calls.length, 1)
  assert.equal(bQuestions.calls[0].questions[0].intent.subject.name, 'Blender')
  assert.equal(consentKeysFor(b.exec)?.has('blender'), true)
  bBlender.title = 'Other — Blender'
  bFirefox.title = 'Work — Firefox'
  await assert.rejects(
    () => b.tool.execute({ action: 'blender_exec', title: 'Work', script: 'x = 1' }, b.exec),
    error => error.code === 'WINDOW_CHANGED' && /target window is now firefox/.test(error.message) && /was for blender/.test(error.message),
  )
  assert.equal(b.input.calls.filter(call => call[0] !== 'releaseAll').length, 0)
})

test('consent TOCTOU: clipboard and workspace switch are not falsely rejected', async () => {
  const questions = makeQuestions(ALLOW_ONCE)
  const h = makeConsentHarness(questions)
  // Clipboard is a pseudo-app, not a window: the record must not be checked
  // against a window target.
  assert.equal((await h.approve({ action: 'clipboard', clipboard_action: 'read' })).kind, 'allow')
  assert.equal(questions.calls.length, 1)
  assert.equal(questions.calls[0].questions[0].intent.subject.name, 'Clipboard')
  assert.equal(consentKeysFor(h.exec)?.has('clipboard'), true)
  const read = await h.tool.execute({ action: 'clipboard', clipboard_action: 'read' }, h.exec)
  assert.equal(read.text, 'clipboard text')
  assert.equal(consentKeysFor(h.exec), undefined)

  // Switching workspaces has no app target: the hook records nothing and the
  // tool does not check a window it was never asked about.
  assert.equal((await h.approve({ action: 'workspaces', workspace: 2 })).kind, 'allow')
  assert.equal(questions.calls.length, 1)
  assert.equal(consentKeysFor(h.exec), undefined)
  const switched = await h.tool.execute({ action: 'workspaces', workspace: 2 }, h.exec)
  assert.match(switched.text, /workspace 2 \(confirmed active\)/)
})
