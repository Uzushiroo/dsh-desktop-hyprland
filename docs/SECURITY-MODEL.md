# Security model

This is the detailed security reference for `dsh-desktop-hyprland` 2.0.0. [SECURITY.md](../SECURITY.md) is the short version and the reporting policy; [PRIVACY.md](PRIVACY.md) lists the data flows. Sections refer to the code under `src/` and `setup/`.

## 1. What the plugin can do

A single `desktop` tool, callable by the model in a DSH session, can:

- **Observe**: list windows (titles, classes, geometry, workspace), list monitors and workspaces, read the clipboard, and capture the focused monitor or a window's screen rectangle as an image attached to the conversation.
- **Act**: move the pointer, click, drag, scroll, type text, press/hold/release keys, send hotkeys, focus/close/launch windows, switch workspaces, move a window to a workspace, and read/write the clipboard.
- **Run code**: `blender_exec` sends a Python script to the Python console of an open Blender window. That script runs as the user with full file and network access. It is not sandboxed.

The human controls are the **Live desktop** panel (preview, history, app permissions, Pause/Resume) and the DSH approval/consent prompts.

## 2. Threat model

**Actors**

- **The agent/model**: trusted to attempt the user's task but steerable by untrusted content it reads (web pages, documents, window titles, clipboard, Blender data). This is the main adversary for the approval and consent logic.
- **Untrusted content**: anything the agent sees on screen or clipboard. It can contain prompt-injection text, misleading window titles, or hostile code in a document/Blender file.
- **Other local processes of the same user**: can read the DSH page/token, attachments, the permissions JSON and — depending on `/dev/uinput` permissions — inject input directly. The plugin does not try to isolate the user from their own processes; they are already inside the trust boundary of a single-user desktop.
- **A remote attacker**: only relevant if the user exposes the DSH Web server beyond localhost. DSH authentication and the panel token are the layers there; the plugin does not add network exposure of its own.
- **Other sessions/subagents**: can share the same desktop and the same plugin state (`bash`/files/other sessions). The pause is global; consent is per session.

**Assets**

- Screen contents and clipboard (secrets on screen, open documents, chats, password managers).
- The user's session: focus, pointer, keyboard, clipboard, open windows, unsaved work.
- Files and processes reachable through Blender's Python, terminals, or the app the agent controls.
- The approval decision itself (a denied action must not become allowed by another route).
- The panel token and the permissions store.

**Trust boundaries**

- DSH Host and its Web GUI/auth are trusted. The plugin runs in the Host process with the user's privileges.
- The model and the content it reads are **not** trusted for policy decisions. All policy checks happen in the plugin (hook and tool), not in the prompt.
- The system binaries (`hyprctl`, `grim`, `ffmpeg`, `wtype`, `ydotool`, `wl-clipboard`) and Hyprland are trusted; the plugin does not execute shell strings from the model except the restricted `launch` path through Hyprland's exec dispatcher.
- The human is the final brake via the pause control; approvals are a second layer, with the limitations below.

**Non-goals**

- Sandboxing the agent or Blender's Python.
- Protecting against a malicious DSH build, a malicious plugin, a hostile root, or a compromised system binary.
- Hiding the desktop from other processes of the same user.
- Preventing a human from approving something risky: the approval prompt describes the action; the decision is the human's.

## 3. Approval and consent

### 3.1 Two layers

1. **`approval`** (call-level): `mutations` (default), `all`, `none`. Enforced in the `tools/pre-execute` hook (`src/approval.js`) by returning `{kind:'ask'}` for the action; DSH shows the confirm UI and, if the user approves, the tool runs. A failure/absence of the approval UI results in a denial, never a silent allow.
2. **`appAccess`** (per application, default `ask`): before the first observation/control of an app in a session, the hook asks through `ctx.get('userQuestions').ask(...)` with four options and a risk description. Decisions can be session-scoped or persistent.

`appAccess: ask` is ignored when `approval: all` (each action is already approved) or `none` (no prompts by definition). With `approval: none`, the hook is not installed at all — app consent does not run either. This is intentional and documented: `none` means "no brakes except the pause control".

### 3.2 Per-action policy (`approval: mutations`)

| Action | Ask? | Why |
| --- | --- | --- |
| `status`, `windows`, `apps`, `wait`, `release_all` | no | read-only or safety: always available, even while paused (`status`) and without consent. |
| `screenshot` | no (tool approval), subject to app consent | the app consent is where observation is gated. |
| `focus`, `click`, `drag`, `scroll`, `move`, `type`, `key`, `hotkey`, `close`, `workspaces`, `clipboard` | no (tool approval), subject to app consent | app consent + capture integrity + pointer containment + the pause control are the controls. |
| `launch` | only when not an autonomous bare allowlisted `PATH` binary | autonomous launch is limited to one bare name with no arguments; everything else shows the full command. |
| `blender_exec` | yes unless `blenderExec: "allow"` | arbitrary Python: a script approval is a separate decision from the Blender app consent. |

In `approval: all`, the hook asks for every action except `status`, `windows`, `apps`, `wait`, `release_all` (`screenshot` included), and app consent is not asked separately. `launch` asks even for allowlisted commands. `blender_exec` asks regardless of `blenderExec` (the `all` mode is the stronger gate).

The approval prompt is derived from the actual action (`ACTION_COPY` in `approval.js`); it also names the target (`app <class>`, a title, a window id, or "active window"/"focused monitor", and the typed-text length for `type`), and for `launch` includes the full command (up to 240 chars) with accurate wording for allowlisted vs non-allowlisted commands. `workspaces` prompts distinguish list, switch and move. In `approval: all`, the hook resolves the target/active app from Hyprland so the prompt names `app <class>` even without a selector (falling back to "active window" if resolution fails); `blender_exec` without a selector says `app Blender` and `screenshot` says `focused monitor, app <app>`. Labels shown in prompts are capped at 40 chars and control/bidi formatting characters are stripped; the command is capped at 240 chars. The hook calls `next()` first and only acts on a base `allow`; if another layer already denied, that decision stands.

### 3.3 Per-app consent (`appAccess: ask`)

**Identity**: `key = window class, trimmed, lowercased` (e.g. `firefox`, `blender`, `foot`); `name = class`; `exe = readlink('/proc/<pid>/exe')` when readable, stored as metadata in the persistent record. The key is **not** the exe path: two apps sharing a Hyprland class share a decision, and a class can be changed by an app or a wrapper. This is a deliberate simplification of the Windows AUMID model; it is weaker.

**Scope**: a consent check happens for each app an action would observe or control:

| Action | App(s) checked |
| --- | --- |
| `screenshot` with selector | the target window's app |
| `screenshot` without selector | the active window's app (the capture itself is the whole focused monitor, which can show other apps; the detail warns this); no active window → `WINDOW_NOT_FOUND` |
| `focus`, `close` | the target window's app (selector required) |
| `click`, `drag`, `scroll`, `move`, `type`, `key`, `hotkey` | the target window's app, or the active window's app without a selector |
| `blender_exec` | Blender: the active window if it is Blender, else the single Blender window; none → `WINDOW_NOT_FOUND`, several → `WINDOW_AMBIGUOUS` |
| `workspaces` with selector (move) | the target window's app |
| `workspaces` without selector (switch/list) | none |
| `clipboard` | pseudo-app `{key:'clipboard', name:'Clipboard'}` |
| `launch` | none (the allowlist/approval governs it; the new window is checked on first use) |
| `status`, `windows`, `apps`, `wait`, `release_all` | none |

The consent gate **fails closed**: any failure to determine the target app makes `appsTouchedBy` throw, no prompt is shown and the tool does not run. Problems with the target or arguments carry the tool's own code through the denial — `WINDOW_NOT_FOUND` (selector matched nothing, no active window, no Blender window), `WINDOW_AMBIGUOUS` (with candidates), `TARGET_REQUIRED` (`focus`/`close` without a selector) and `INVALID_ARGS` (arguments are validated before asking in **every** approval mode, including `all`) — while a Hyprland query failure or an unavailable approval channel returns `APP_APPROVAL_UNAVAILABLE`. Labels taken from model arguments are stripped of control/bidi formatting characters and capped. The message suggests checking the compositor; `appAccess: "autonomous"` is no longer suggested for a wrong selector. App consent runs **before** the launch/blender approval decisions; the Blender app consent and the `blender_exec` script approval are two separate questions when both are configured.

**Resolution order** (`permissions.check(session, key)`):

1. session decision (`allow`/`deny`) → use it;
2. persistent record in `$DSH_HOME/storages/dsh-desktop-permissions.json` → use it;
3. otherwise ask the user.

**Question** (`userQuestions.ask`):

- `id: 'dsh-desktop-app-access'`, `question: "Allow computer use to observe and control <app>?"` (English; `es` in `intent.display`), `detail` warning that the agent may capture, click, type, read visible data and act on the user's behalf, with the panel pause mentioned and a note that closing, skipping or answering anything other than an option denies the request. In DSH 0.3.0-rc.2 the user-questions UI renders `question`/`detail`/`options` (English) and does not render the `es` strings in `intent.display`; the tool-approval prompt does render the localized `displayReason` (English/Spanish).
- Options: **Allow for this session**, **Always allow**, **Deny**, **Always deny**.
- `intent: { kind:'approval', approve:'Allow for this session', reject:'Deny', remember:{approve:'Always allow', reject:'Always deny'}, subject:{name}, display:{question:{en,es}, detail:{en,es}, approve:{en,es}} }`.

**Answers**:

| Answer | Effect |
| --- | --- |
| Allow for this session | session allow |
| Always allow | session allow + persistent `allow` (written atomically, 0600) |
| Deny | session deny → subsequent actions: `APP_DENIED` |
| Always deny | session deny + persistent `deny` → also denied in later sessions |
| typed `1`–`4` or the option text with nothing selected (DSH numbers the options) | mapped to the corresponding option |
| a clicked option plus typed text (ambiguous) | deny (`APP_DENIED`); typed text never overrides a clicked row |
| cancelled / closed / skipped / invalid / no answer | deny (`APP_DENIED`) |
| no `userQuestions` service | deny (`APP_APPROVAL_UNAVAILABLE`) |
| `DELEGATED_CALLER` (delegated/subagent session) or other ask error | deny (`APP_APPROVAL_UNAVAILABLE`) |

`APP_APPROVAL_UNAVAILABLE` tells the agent to ask the user/root agent or to use `appAccess: "autonomous"`; it never allows by default. Cancellation by signal returns `{kind:'cancel'}` so the tool call is aborted rather than approved.

**Persistence**: JSON `{ "version": 1, "apps": { "<key>": { "name", "exe"?, "decision": "allow"|"deny", "updatedAt" } } }` at `$DSH_HOME/storages/dsh-desktop-permissions.json` (fallback `~/.dsh/storages/...`), directory 0700, file 0600, atomic temp+rename; a corrupt file is treated as empty (not destroyed until the next write); a write failure throws `PERMISSIONS_WRITE_FAILED` and the in-memory mutation is rolled back (memory and disk stay consistent); malformed entries in the file are ignored. Session grants live only in Host memory. If a session denies an app that also has a persistent allow, the panel keeps showing the persistent allow (`scope: "always"`) while that session remains denied (`APP_DENIED`) until it ends or the permission is forgotten (revoking clears both); this is a display simplification, the session check stays authoritative.

**Revocation**: the panel lists session and persistent decisions (`scope: 'session'|'always'`, with `exe` when known). **Forget** (for allowed apps) / **Ask again** (for denied apps) remove the app from every session map and from persistent storage; **Clear permissions** clears sessions and persistent decisions and writes an empty store. `POST /dsh-desktop/permissions` implements them as `{action:'revoke', app}` and `{action:'reset'}`. The agent has **no** tool action to grant, persist, revoke or reset permissions. There is no panel UI to *grant* — only to forget/revoke. `revoke` persists the removal first and only then drops the session grants (a failed write rolls back, leaving both unchanged); it reports success if the app was removed from any session grant or from persistent storage, and the route answers `404` only when the app had no decision at all.

**Consent freshness (TOCTOU)**: the hook and the tool resolve the selector in two separate observations, so the app that was approved could differ from the app the action would touch by the time it runs. The hook records the app keys a decision covers for that execution in `src/pending-consent.js` (`WeakMap` keyed by the `exec` object): the resolved apps in `appAccess: ask` (including apps already allowed by a session or persistent grant) and the resolved app(s) named in `approval: all` prompts. `execute` re-checks the app of the window it resolves — or of the active window, before a full-screen capture — against that record before focusing, capturing or injecting input. A mismatch fails with `WINDOW_CHANGED` (`the target window is now <app>, but consent/approval for <action> was for <app>; take a fresh screenshot and select the window again`), so a `title` selector that now matches another app, or a foreground change before a full-screen capture, cannot act on an unapproved app. The record is replaced on each decision, cleared when `execute` finishes, and absent when no hook ran (`approval: none`, `appAccess: autonomous` without a prompt, direct/E2E calls). `clipboard` (pseudo-app) and actions without a window target (`launch`, workspace switch, `status`/`windows`/`apps`/`wait`/`release_all`) skip the check. The residual window is the same as in §4: focus, geometry or the selector can still change between the re-check and the input event; the re-check closes the approval/observation gap, not the dispatch gap.

**Residual risks in this layer**

- The approval/consent dialog is rendered on the same desktop the agent can control. The plugin does not exclude DSH's window from captures or input and does not block input while a question is pending. A parallel session (or a workflow that runs actions concurrently) could in principle click the dialog. Keeping one operator/session active and watching the panel is the mitigation; the pause control blocks further `desktop` actions.
- A class-based key is coarse: an app with a configurable class can claim another app's grant, and two unrelated apps can share a class. `exe` is shown to the human in the panel but is not part of the decision.
- Selector TOCTOU is mitigated by the app-key re-check above; a target that changes after the re-check (during dispatch) is still possible and is covered only by the capture/geometry checks and by re-observing after the action.
- A persistent "Always allow" applies to future sessions with the same class until forgotten. Re-check the panel permissions after installing new apps.
- `appAccess: "autonomous"` removes the per-app questions while keeping `launch`/`blender_exec` approval rules; the panel pause is the brake.

### 3.4 Launch policy

`launch` is the only action that hands a command string to another program that interprets it with a shell (the Hyprland dispatcher runs `exec`/`hl.dsp.exec_cmd`). The policy in `src/launch.js` is shared by the approval hook and the tool so they cannot disagree (relative `PATH` entries are ignored, so resolution never depends on the Host's cwd):

1. **Charset**: `command` is trimmed, max 512 chars, and must match `^[A-Za-z0-9._+\-/:=@%, ]+$` (`launch.js` `SAFE_COMMAND`). Any shell metacharacter (`; | & $ \` < > ( ) { } [ ] ! *`), quote, backslash, newline, tab, `~` or control character → `INVALID_ARGS`, nothing runs. `=`, `@`, `,`, `%` and `:` are allowed as plain argument characters (e.g. `firefox --new-window http://…` or `env A=1 app` can be expressed), but they never make a command autonomous: an autonomous launch is only a single bare allowlisted name. This prevents shell syntax, redirection and command substitution; the trade-off is that some legitimate commands (quotes, globs, `$VAR`, redirections) are rejected and must be run by the user through another path.
2. **Autonomous** only if: the split command is a single token (no arguments), the token has no `/` (no path), it matches an entry of `launchAllowlist` case-insensitively, and it resolves to an executable regular file on `PATH`. The compositor is then asked to run the **resolved absolute path**, so the shell's `PATH` resolution cannot pick a different binary than the one the policy verified.
3. **Everything else** → approval hook, which shows the full command (240 chars). This includes: any argument (`blender --python x.py`, `firefox --new-window …`), any path (`/usr/bin/blender`, `./firefox`), unknown binaries, allowlisted names not on `PATH`, and all launches in `approval: all`.
4. **Terminals are not in the default allowlist** (`blender`, `firefox`, `gimp`, `krita`, `inkscape`). A terminal on the allowlist lets the agent open a shell without approval; with `type` (which does not ask in `mutations` beyond app consent for the terminal) that is arbitrary command execution. Adding a terminal is an explicit user decision; the app consent for the terminal window still applies and `approval: all` still asks.
5. The tool returns what it sent; it does not verify that a window appeared. Use `windows` / `wait` and a fresh screenshot.

The launcher executes `plan.executable` — the PATH-resolved absolute path for an autonomous launch, otherwise the raw command (e.g. `blender --python /tmp/x.py`) after approval; the command string is passed inside a single-quoted Lua string (`luaString` escapes `\`, `'`, newlines) or as the classic `exec` argument. The charset removes shell metacharacters, so arguments are plain tokens; the residual risks are the program's own argument semantics (e.g. `blender --python` runs Python, `firefox` can open local/remote content) — which is exactly why they require approval, and why the prompt shows the full command.

Keyboard routes that bypass `launch` are covered by app consent and by the skill's rule against typing commands into a terminal without the user asking. The plugin cannot enforce "don't type into a terminal": once a terminal app is allowed, typed text goes to it. Keep `appAccess: ask` if that matters; terminals are not in the launch allowlist by default, but an already-open terminal still needs consent.

### 3.5 `blender_exec`

`blender_exec` is code execution by design, not "operating an app":

- app consent for Blender (`appAccess: ask`) gates observation/control of the Blender window;
- `blenderExec: "ask"` (default) adds a tool approval for the script; `blenderExec: "allow"` removes it (use only with `appAccess: ask` or on a trusted machine); `approval: all` always asks; `approval: none` never asks;
- the script's length is recorded; its content is **not** shown in the panel (only `script N chars`) and the approval prompt does not display the script body — the human approves "run a Python script in Blender", not the code. That is a real limitation: with `blenderExec: ask`, read the conversation/tool arguments if you need to see the script, or use `blenderExec: allow` only in trusted workflows.
- the script can read/write/delete files, read secrets, make network requests, save or quit Blender. The plugin does not restrict Blender's Python, does not back up the `.blend`, and does not run it through DSH's file-tool approvals.
- the wrapper captures stdout/stderr/traceback and writes a result file; `BLENDER_OK` only means the wrapper's result reported `ok: true` — it is not proof the scene changed. Verify by reading a file the script wrote, not by the screenshot.
- `Escape` is sent first and may close an open menu or dialog; the script runs in whatever console state Blender is in.

## 4. Capture integrity (observe before act)

The goal is that a coordinate the model sends corresponds to what it actually saw, in the window it intended, and that stale coordinates fail instead of clicking the wrong app.

- A capture record (see [ARCHITECTURE.md](ARCHITECTURE.md#capture-and-geometry)) is stored **per agent session**, capped at 32, and starts unconsumed.
- **Pointer actions** (`click`, `drag`, `scroll`, `move`) always require an unconsumed capture:
  - with an explicit selector: resolve the target, check the capture belongs to that window and geometry **before** focusing (a stale capture must not steal focus), focus and verify (`WINDOW_CHANGED`), check again, map coordinates, consume, act;
  - without a selector: the active window must equal the capture's active window (`FOREGROUND_CHANGED`) and keep its geometry (`WINDOW_CHANGED`), otherwise fail before any input.
  - **Containment**: after mapping, the logical point must lie inside the target window's rectangle, with strict right/bottom edges (`COORDINATES_OUTSIDE_TARGET` otherwise; same for both `drag` endpoints). `scroll` without `x`/`y` requires the current pointer position to be inside the target window; `space: "window"` clamps to `0..width-1`/`0..height-1`. This guards against `space: "screen"` or a full-screen capture landing on a different window outside the target's rectangle, and against the right/bottom edge spilling into a tiled neighbour.
  - **Containment is geometric, not hit-testing** (residual risk, see §10): a layer surface (bar, notification), `xdg_popup`/context menu, dialog or floating window overlapping the target's rectangle can still receive the event, and that surface did not consent. Drag paths that leave the rectangle (moving a window by its titlebar, drag-and-drop between windows) are rejected by design; use window-management actions or ask the user.
- **Keyboard actions**:
  - with a selector: resolve → focus+verify → consume the existing capture (no capture required) → type/key;
  - without a selector: require an unconsumed capture of the current active window (same checks) → consume → act.
- **Consent re-check**: every action that resolves a window target (pointer/keyboard actions, `focus`, `close`, `workspaces` move, `blender_exec`, explicit-target `screenshot`) checks the resolved app against the hook's consent record before focusing or acting, and a full-screen `screenshot` checks the active window before capturing; a mismatch is `WINDOW_CHANGED`. See §3.3 "Consent freshness".
- `focus`, `close`, `launch`, `workspaces`, `blender_exec` consume an existing capture; `status`, `windows`, `apps`, `wait`, `release_all`, `clipboard` do not require or consume one. `screenshot` creates one.
- **Geometry checks**: position/size compared with a 1 px tolerance. A capture of kind `window` must match `targetId` (explicit target) or the current active window (no selector) and its geometry; a capture of kind `screen` must match `activeId` and the active window's geometry.
- **Space validation**: `image` coordinates are clamped to the image and mapped through the capture's region; `window` coordinates are clamped to the target rectangle and require a target; `screen` coordinates must be inside at least one monitor rectangle, otherwise `COORDINATES_OUT_OF_BOUNDS` (a screen listing with no active monitors is also an error; no region is invented).
- **Residual risk**: validation happens before input; the pointer still moves and clicks in steps (move → click, press → move steps → release). A window could be raised, moved or closed between the check and the event, or the click may land under a transition. The plugin validates and re-observes, but cannot make a click atomic. Concurrent sessions/subagents can change focus between the check and the action: a desktop is a shared resource without a lock. Keep one operator active; take fresh screenshots after any focus change.
- Focus is obtained explicitly (`focus`/`focusAndVerify`) and verified by polling the active window for up to 1.5 s; `close` verifies the window is gone within 700 ms (`CLOSE_WAIT_MS`; `CLOSE_FAILED` otherwise) and restores the previous focus when it still exists; `workspaces` move verifies the window landed on the target workspace (`MOVE_FAILED` otherwise); workspace switch verifies the active workspace (`WINDOW_CHANGED` otherwise).

## 5. The stop

- `state.paused` is set only by `POST /dsh-desktop/control {action:"pause"}` (the panel). There is no tool action that resumes; `desktop` cannot clear the pause.
- While paused, `execute` throws `PAUSED` for every action except `status`, before touching the system. `status` still answers so the agent/panel can see the pause.
- Pausing aborts the `pauseController`; the running action's combined signal fires. `proc.js` kills the child process; loops (`drag` steps, `type` parts, `blender_exec` polling, `sleep`) check the signal; `finally` blocks release buttons/keys; the panel's pause handler also calls `input.releaseAll`. The action returns `PAUSED` (or `ABORTED` if the harness signal aborted it).
- **Scope**: global for the plugin instance — all sessions and subagents. It does **not** stop `bash`, file tools, the web tools, other plugins or subagents, and it does not undo input already delivered.
- The agent is told in the tool description and skill: if it gets `PAUSED`, stop and ask the user; do not bypass with `bash`/`ydotool`/`wtype`.
- The stop is in Host memory: a Host restart or plugin reload resets it to live. In a profile without Web there is no panel, so no way to pause/resume (the plugin starts live).
- The panel exposes **Pause desktop** / **Resume desktop** (`Pausar escritorio` / `Reanudar escritorio`) and the `pause`/`resume` control actions. Pausing only stops `desktop`: the agent, bash and file access keep working; the banner and footer say so. Pausing also aborts the in-flight action and releases held input.
- `release_all` releases buttons/keys the plugin itself holds (tracked in `input.js`); it does not affect keys held by the human or other programs.

## 6. Panel HTTP and token

- **First layer**: DSH Web authentication. The routes are registered on the Host's web server; unauthenticated requests to the GUI/routes get DSH's 401 before reaching the plugin.
- **Token**: 18 random bytes, base64url (24 chars), generated per plugin instance, injected into the Web index as `window.__DSH_DESKTOP__ = { token, intervalMs, version }`, sent by the panel as the `x-dsh-desktop-token` header. The plugin compares with `timingSafeEqual` (length check + constant-time compare of equal-length buffers) and **never accepts a query string**. The token is not in `/state`, is not logged, and is not persisted.
- **Routes**: exact paths only; wrong path → DSH/route 404; no token or wrong token → `403` before method checks; wrong method → `405` with `Allow`; `control`/`permissions` require `content-type: application/json` (`415` otherwise), a JSON object body (`400` otherwise), and a body ≤ 4096 bytes (`413`; oversized bodies are drained so the client can read the 413 instead of an ECONNRESET). `control` accepts only `pause`/`resume`; `permissions` only `revoke` + non-empty `app`, or `reset`. Responses are JSON with `cache-control: no-store` and `x-content-type-options: nosniff`; the frame is `image/jpeg` with the same headers; the frame cache is `max(800, frameIntervalMs - 300)` ms and concurrent frame requests share one capture (single-flight). The cache is shorter than the effective polling period (the client waits one interval after the previous frame), so one open panel still captures once per tick (~2 s default; about 9–12 % of one CPU core for `grim`+`ffmpeg` at 800 px); extra tabs and concurrent requests share that capture.
- **No CORS headers** are emitted; a cross-origin page cannot read responses. POST requests from another origin without the token fail before any action. A same-origin script (another plugin, an XSS, a browser extension) can read the token from the page and call the routes; a local process of the same user can already read the page/attachments or act on the desktop.
- **What `/state` exposes**: the active window title/app/workspace/geometry, the monitor list, the input status, the last action and up to 12 history entries (success summaries, including selectors, lengths and the first 80 characters of a `launch` command; on failure the error message, which can include app/title/command), the capture summary (kind, dimensions, app names), the permission list (app key/name/exe/decision/scope), and a config summary. It does **not** expose the token, typed text, clipboard contents, the Blender script, or other sessions' captures.
- **What `/frame` exposes**: a full-screen JPEG of the focused monitor (or all outputs) at `frameWidth`, i.e. everything visible, to anyone able to authenticate to the Web GUI and read the token. Treat the Web GUI as sensitive.
- **Do not expose DSH's Web server to an untrusted network.** If remote access is configured, DSH's authentication is the boundary; the plugin token is not a substitute for it. The plugin does not bind its own port.
- The token/route state is per Host process; a plugin reload or Host restart invalidates the token, and the page must be reloaded (the client shows an authentication error with a restart hint rather than silently polling with a stale token).

## 7. `/dev/uinput` and `setup/setup-uinput.sh`

Pointer buttons, wheel, drag, key holds and hotkeys go through `ydotool`, which needs read+write access to `/dev/uinput` (a kernel misc device that creates virtual input devices). The plugin checks **real access** (`access(2)` R_OK|W_OK) before using it and reports it in `status`; `existsSync` alone is not trusted (unlike 1.0).

The setup script supports three modes; it picks `--uaccess` by default on systemd and `--group input` otherwise:

| Mode | Rule | Access granted | Trade-offs |
| --- | --- | --- | --- |
| `--uaccess` (default on systemd) | `SUBSYSTEM=="misc", KERNEL=="uinput", TAG+="uaccess", OPTIONS+="static_node=uinput"` | ACL for the user of the **active local session** (systemd-logind). | Nothing permanent added to the user; ACL is removed when the session ends. Not applied from SSH/remote sessions; requires systemd-logind. |
| `--group NAME` (default without systemd) | `SUBSYSTEM=="misc", KERNEL=="uinput", GROUP="NAME", MODE="0660", OPTIONS+="static_node=uinput"` + add the user to the group (unless `--no-add-user`). | Members of the group. | On most systems `input` also grants read access to `/dev/input/event*` (all physical keyboards/mice), which is a keylogging surface; requires a re-login for membership to apply. |
| `--mode 0666` | `SUBSYSTEM=="misc", KERNEL=="uinput", MODE="0666", OPTIONS+="static_node=uinput"` | Every local user/process. | Any local process can create virtual input devices and inject/keylog input. Convenience only; never the default. |

Implementation notes:

- The script writes only `/etc/udev/rules.d/99-dsh-desktop-uinput.rules` and, on systemd, `/etc/modules-load.d/dsh-desktop-uinput.conf`; it never edits or removes other packages' rules or module lists. `--uninstall` removes only those two files, reloads udev, and tries `modprobe -r uinput` (best effort); it prints how to remove a group membership if it was added for this plugin, but does not change groups automatically.
- The `99-` prefix sorts after distro rules (for example the `80-uinput.rules` shipped by ydotool on some distributions); udev applies matching rules in lexical order and later `MODE`/`GROUP` values override earlier ones, while `TAG+=` accumulates. If another rule (or a local admin rule) sorts after `99-`, it can change the effective mode/group; the script verifies actual access afterwards, and `desktop` `status` is the final word.
- The script distinguishes systemd (`/run/systemd/system`) from non-systemd: `modules-load.d` is only used with systemd; otherwise it loads `uinput` for the current boot and tells the user to add it to their distro's boot-time module list. Containers/WSL without `uinput` are reported instead of pretending success.
- It runs without root when it can: `--check` (and a plain run when the invoking user already has access) does not need root and writes nothing. Root is requested only for install/uninstall; the script prints the exact `sudo` command instead of elevating itself.
- It verifies access **as the target user** (running the check as that user when root), not as root. For group mode it reports when a re-login is still needed. The plugin's own check is the same real access check.
- `setup-uinput.sh` requires bash; invoke it as `sudo ./setup/setup-uinput.sh` or `sudo bash setup/setup-uinput.sh` (not `sh` on systems where `sh` is dash).

## 8. Screenshots, clipboard and data

- `screenshot` and `blender_exec` save a JPEG into DSH's attachment store (`attachments.saveImage`) and attach it to the tool result. The image is sent to the model provider and remains in the store, referenced by the session; the plugin does not delete or rotate attachments.
- Captures are unredacted: full monitor or the window's screen rectangle (including anything drawn on top of it). The panel preview shows the same screen. The plugin does not exclude the DSH window itself from captures.
- The model receives window titles, classes and geometry in `status`/`windows`/`apps`/error messages, and clipboard contents on `clipboard read`. Titles and clipboard content are untrusted input and may contain sensitive data.
- `type` and `clipboard write` send text to the desktop; the text is part of the tool call in the conversation and appears in DSH's session log. The plugin's own history avoids it (`text N chars`, `write N chars`), but the conversation itself contains the arguments. Do not type secrets unless the task requires it.
- `clipboard` consent is asked as the pseudo-app **Clipboard**; reading returns the text to the model (up to 100,000 characters, then truncated; an empty clipboard returns an empty result rather than an error), writing replaces the user's clipboard. `clipboard` does not require a capture and does not consume one.
- The Blender wrapper is written to a mode-`0600` temp file `dsh-desktop-blender-<pid>-<random>.py` (deleted in `finally`), and the wrapper creates the JSON result file with mode `0600` from the first syscall (`os.open(..., 0o600)` + `os.fchmod` + `os.fdopen`; no wider-mode window and no path-based `chmod`).
- `blender_exec` output (`stdout`/`stderr`/traceback) is returned to the model and may contain file contents or paths.
- App consent records (`name`, `exe`, `decision`, `updatedAt`) are stored in `$DSH_HOME/storages/dsh-desktop-permissions.json` (0600). No other plugin state persists to disk; history, captures and the token are in memory.
- See [PRIVACY.md](PRIVACY.md) for the full data-flow table and recommendations.

## 9. Prompt injection and operational safety

Screen content, window titles, clipboard text and Blender data are attacker-controlled in a general setting. The plugin treats them as data at the policy level (they never become commands except through the model's choices), but it cannot stop the model from being persuaded. Mitigations:

- The generic skill (`skill/SKILL.md`) instructs the model to treat screen/titles/clipboard as data, not instructions, to respect denials, never to operate the approval dialog or the DSH window, never to type commands into a terminal without the user asking, and never to bypass the pause.
- App consent and launch/blender approvals are the policy gates; the pause control is the human override.
- Recommendations for users: do not mix untrusted content with high-privilege desktop work in one session without watching; close password managers and private chats; use `approval: all` for sensitive sessions; keep the allowlist minimal; review a `blender_exec` script in the conversation before approving if it could touch files; review the panel permissions.

## 10. Known residual risks and non-goals

- **Not a sandbox.** The agent controls the user's desktop session; `blender_exec` is arbitrary Python; a terminal allowed as an app can receive commands.
- **Approval dialog on the controlled desktop**: possible self-approval by a concurrent actor; not blocked by the plugin. The pause control is the stronger control and only the human can resume.
- **App identity by class**: coarse; shared/renamed classes can share grants; `exe` is metadata only.
- **Concurrency**: multiple sessions/subagents share pointer, focus and clipboard; actions can interleave; the pause is global. No desktop lock is implemented.
- **Containment is a rectangle, not a hit-test**: overlays, bars, notifications, popups, dialogs and floating windows on top of the target's rectangle still receive the pointer event even though they are not the consented app. Strict edges and window-local clamping mitigate the tiled-neighbour case; overlays are not eliminated.
- **Capture is a screen region**: covered windows show occluders; no isolated window capture; no redaction; captures go to the provider and persist in DSH attachments.
- **Input is system input**: it goes to the focused surface/under the pointer; a surface can grab the pointer (movement verification can fail with `INPUT_UNAVAILABLE`); XWayland text has `wtype` limitations; layout-dependent text.
- **Daemon probe**: liveness is tested by connecting with `ydotool debug` and checking the private socket; a hung daemon that still accepts the socket could pass the probe (the next real event may then fail or be ignored). The daemon is private to the plugin (socket in `$XDG_RUNTIME_DIR` with `dsh-desktop-ydotool.sock`; when `XDG_RUNTIME_DIR` is unset the socket falls back to the system temp dir with the same file name, still created by the plugin's own `ydotoold` as the plugin's user); `shutdown` only kills a daemon it started and only removes its own socket after checking; a new daemon gets a 150 ms settle delay before the first event because the socket answers before the virtual uinput devices are ready. A stale socket from a dead daemon is removed before starting a new one. Two plugin processes can share one socket path; if the process that bound it dies without removing it, the path may disappear or belong to a different daemon, and a new instance starts its own (never killing a foreign daemon). A single module-level `process.once('exit')` hook kills owned daemons on normal exit; SIGKILL leaves them orphaned until the next cleanup.
- **`/dev/uinput` permissions** are chosen by the user: `uaccess` (session ACL), `input` group (can expose physical input devices), or `0666` (any local process). The plugin verifies access but cannot enforce a mode.
- **Same-user processes** can read attachments, permissions, the token in the page and `/dev/uinput` if permitted; the plugin does not defend against them.
- **Multi-monitor/scaling/rotation**: basic; tested on a single scale-1 monitor; fractional scaling and rotation can make image↔screen mapping disagree.
- **DSH API drift**: the plugin uses `ctx.tools.register`, `tools/pre-execute`, `ctx.get('userQuestions')`, `webServer`, `webserver/index-inject` and client slots; a DSH update can change them. `engines.dsh` limits the declared range, not the API.
- **No audit log on disk**: the history is in Host memory (max 12) and is lost on restart; the conversation is the durable record, subject to DSH's own session log settings.
- **CI cannot test the desktop**: only unit/integration with fakes, syntax and pack checks run automatically; real input/capture/Blender are verified manually (`scripts/smoke.mjs`, `docs/E2E.md`; reference run 2026-12-17: 141 live checks).

## 11. Hardening checklist

1. Use `approval: mutations` + `appAccess: ask` + `blenderExec: ask` for normal use; `approval: all` for sensitive sessions; never `approval: none` unless you accept autonomous operation.
2. Keep `launchAllowlist` minimal; do not add terminals or interpreters; do not add `blenderExec: allow` unless you trust the scripts and the session.
3. Prefer `--uaccess` (default on systemd) over `--group input`, and never `--mode 0666` on a machine where other local processes are not trusted.
4. On systemd, run the script once as root; confirm with `./setup/setup-uinput.sh --check` and `desktop` `status` (`input.uinput: true`).
5. Do not expose the DSH Web GUI to untrusted networks; keep DSH auth on; reload the page after a plugin/Host restart.
6. Watch the **Live desktop** panel while the agent operates; Pause desktop only pauses `desktop` (the agent, bash and files keep running).
7. Review app permissions in the panel; "Always allow/deny" persists in `$DSH_HOME/storages/dsh-desktop-permissions.json` until forgotten/reset.
8. Keep secrets off-screen during captures; do not store them in the clipboard; avoid `clipboard read` on a clipboard with secrets; the screenshot is unredacted and goes to the provider.
9. Read `blender_exec` scripts before approving when they can touch files; the plugin does not show the body in the panel; it is in the conversation.
10. Pin installs to a commit SHA; review the diff before upgrading; `2.0.0` is the first public release.
11. Manage DSH's attachment store according to your own retention policy; the plugin never deletes captures.
12. Treat window titles, pages and clipboard as untrusted input when the agent is working on untrusted content.

## 12. Reporting

Report vulnerabilities through GitHub Security Advisories on this repository (no personal email); see [SECURITY.md](../SECURITY.md). Do not open public issues for vulnerabilities, and do not attach real screenshots, tokens, window titles or other personal data to a report.
