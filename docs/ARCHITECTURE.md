# Architecture

`dsh-desktop-hyprland` is a DeepSeek Harness (DSH) plugin bundle. It registers one tool (`desktop`), one Web GUI panel (**Live desktop**), and the approval/consent hooks around them. There is no native helper, no npm dependency and no build step: the plugin composes the binaries that already exist in a Hyprland session.

```
+---------------------------- DSH Host (Node) -----------------------------+
|  tool pipeline                tools/pre-execute hook      Web server     |
|  desktop.execute  <--- approval + per-app consent --->   /dsh-desktop/*  |
|      |                        (userQuestions.ask)        state/frame/... |
|      v                                                                   |
|  index.js  -> config, state, captures, permissions, routes, token        |
|      |                                                                   |
|      v                                                                   |
|  src/tool.js   selectors, capture lifecycle, coordinates, actions        |
|  src/input.js  pointer/keys/clipboard        src/blender.js  Blender     |
+------|----------------------------------------------|--------------------+
       | argv + timeouts + AbortSignal               | argv + xdotool-free
       v                                             v
  hyprctl  grim  ffmpeg  wtype  ydotool/ydotoold  wl-copy/wl-paste
       |                        |
       v                        v
  Hyprland (Wayland)        /dev/uinput (kernel) + private DGRAM socket
```

The panel (`client/index.js`) is a Web GUI module loaded in the same page as DSH; it calls the plugin's routes with `fetch`, keeps the token in memory from the injected global, and never talks to the system directly.

## Modules

| File | Responsibility |
| --- | --- |
| `index.js` | Cordis plugin entry (`name`, `inject: ['tools']`, `apply`). Normalizes config, creates state/capture/input/permission store, registers the tool, installs the approval hook, mounts panel routes when `webServer` is available and injects `__DSH_DESKTOP__`, and shuts down input on unload. |
| `src/tool.js` | The model-facing contract: tool description, JSON schema, strict `validateArgs`, action dispatch, selector/capture checks, coordinate mapping, result text and image, state notes, `presentCall`/`projectContent`. Reads `PLUGIN_VERSION` from `package.json` (single source). |
| `src/approval.js` | `tools/pre-execute` listener: calls `next()` first, ignores non-`desktop` and non-allow decisions, applies `approval` (`none`/`all`/`mutations`) and `appAccess: ask` consent through `ctx.get('userQuestions')`, records the app keys a decision covers in `src/pending-consent.js`, and asks for `launch`/`blender_exec` approval with a reason matching the actual action. |
| `src/pending-consent.js` | Per-execution record of the app keys the hook allowed (`WeakMap` keyed by the `exec` object). `tool.js` re-checks the resolved target's app against it before focusing, capturing or injecting input, so a selector that resolves to another app between approval and action fails with `WINDOW_CHANGED` (TOCTOU guard); entries are cleared when `execute` ends and are absent when no hook ran. |
| `src/permissions.js` | Per-session grants (in memory) and persistent decisions in `$DSH_HOME/storages/dsh-desktop-permissions.json` (0600, atomic write, schema version 1), plus `list`, `revoke` and `reset` for the panel. |
| `src/launch.js` | Launch policy shared by the hook and the tool: safe command charset, bare allowlist matching, PATH resolution (autonomous launches send the resolved absolute path), `planLaunch`. |
| `src/windows.js` | Selector extraction, pure `findWindow` matching (`window_id`, exact `app`, substring `title`), `WINDOW_NOT_FOUND`/`WINDOW_AMBIGUOUS` errors, `resolveWindow`/`resolveTarget` against the live window list. |
| `src/geometry.js` | `image`/`screen`/`window` coordinate mapping with clamping and monitor bounds, `geometryChanged` (1 px tolerance), `geometryOf` snapshots. |
| `src/capture.js` | Screen capture of the focused monitor (or union of monitors) and window-rectangle capture, JPEG target width (never upscales), `grim`/`ffmpeg` orchestration with injectable engines for tests. |
| `src/grim.js`, `src/jpeg.js` | `grim -t png -` with optional `-o <output>` / `-g "<x>,<y> <w>x<h>"` and `-s 1`; `ffmpeg` PNG→JPEG scaling (`-q:v`) with stdin pipe, timeout and abort. |
| `src/hypr.js` | `hyprctl` wrapper: window/monitor/workspace/cursor JSON normalized to the tool vocabulary, `dispatch` with stdout validation, Lua `hl.dsp.*` dispatchers with classic fallback (`focuswindow`, `closewindow`, `exec`, `workspace`, `movetoworkspacesilent`, `movecursor`), `waitForActive`, `waitForGone`, `serverInfo`. |
| `src/input.js` | Pointer, keyboard, clipboard through system tools: cursor moves (hyprctl, with fallback, cursor-position verification and a small relative nudge so hover motion reaches the app), buttons/keys/wheel/hotkeys via `ydotool` and a private `ydotoold` (socket under `$XDG_RUNTIME_DIR`, fallback `os.tmpdir()`), text via `wtype`, key presses via `ydotool` keycode with a `wtype` fallback, clipboard via `wl-copy`/`wl-paste`. Tracks held buttons/keys and releases them; `checkUinputAccess` and truthful `status`. |
| `src/blender.js` | `blender_exec`: focus Blender, `Escape`, centre pointer, `Shift+F4`, type a wrapper, wait for the JSON result file, capture before restoring focus, optionally `Shift+F5`, restore focus, build the result text and cleanup. |
| `src/proc.js` | Subprocess helper: argv array (never a shell), stdout/stderr collection, timeouts, `AbortSignal` with process-group kill, `runWithInput` (stdin), `sleep` that rejects on abort. |
| `src/errors.js` | `fail(CODE, message)`, abort error helpers, `combineSignals` (`AbortSignal.any` fallback), `pauseError`. |
| `src/state.js` | Process state: random panel token, stop (`paused`, `pausedBy`, pause `AbortController`), version, `lastAction`, `history` (max 12), frame cache, last capture summary, per-session map (max 32) with `{capture}`, `note`, `setPaused`, `sessionKeyOf`. |
| `src/routes.js` | Four exact panel routes with token-in-header auth, method/content-type/body-limit checks, state payload, frame cache (`max(800, frameIntervalMs - 300)` ms, single-flight), pause/resume, permission revoke/reset. |
| `src/config.js` | `DEFAULTS` and `resolveConfig`: bounded integers, enum fallbacks, bare-name allowlist normalization; never throws on bad input. |
| `client/index.js` | The **Live desktop** panel (`window.__ModuleLoader__.load`, id `dsh-desktop-hyprland`): sidebar icon (`sidebar.panellist`, id `desktop`) and main view (`main`, key `desktop`); preview via blob URL, state polling, pause/resume, history, app permissions, input/screen/active cards; own es/en dictionaries under the `dsh-desktop-hyprland` locale namespace; no npm dependencies. |
| `skill/SKILL.md` | Generic `desktop-control` skill for the model (file only; see [Skill loading](#skill-loading)). |
| `setup/setup-uinput.sh` | Installs/checks/uninstalls the udev rule for `/dev/uinput` (uaccess, group, or 0666), module autoload on systemd, and real per-user access verification. |
| `locale/en.json`, `locale/es.json` | Plugin card metadata (title/description); `icon.svg` via `exports["./icon"]`. |

Tests live under `test/` (headless `node:test`, fakes for system binaries and the Hyprland JSON, an in-process HTTP server for the routes) and `test/e2e/` (manual real-input harness: local HTTP server + test page). `scripts/smoke.mjs` is a read-only probe for a real Hyprland host.

## Plugin lifecycle

`apply(ctx, rawConfig)` in `index.js`:

1. `resolveConfig(rawConfig)` — the row's `config` (from `cordis.patch.yml` or a profile override). Invalid values fall back with defaults; the defaults in `config.js` match the shipped `cordis.patch.yml`.
2. `createState(config, { version })`, `createCapture(config)`, `createInput(config)`, `createPermissionStore({ env: process.env })`.
3. `ctx.tools.register(createTool({ ctx, config, state, capture, input, hypr }))` — registers `desktop` with its schema, execution, output rendering and `projectContent`.
4. `installApproval(ctx, { config, state, permissions, hypr, env, logger })` — installs the `tools/pre-execute` listener (not installed at all when `approval: none`).
5. `ctx.inject(['webServer'], webCtx => ...)` — optional. When the profile has the Web server: `installRoutes(webCtx, { state, config, capture, hypr, input, permissions })` and an `webserver/index-inject` entry pushing the global `__DSH_DESKTOP__ = { token, intervalMs, version }`. In a profile without Web, the tool works and there is no panel.
6. `ctx.effect(() => () => input.shutdown(), ...)` — releases held input, kills the private `ydotoold`, removes the socket on unload.

The bundle row (`cordis.patch.yml`) inserts `id: dsh-desktop`, `name: 'dsh-desktop-hyprland'` with the default config. The package declares `dsh.bundle.patch`, `dsh.bundle.platforms: ["linux"]` and `dsh.client` (`platform: "web"`, `inject` of the layout/sidebar/locale client packages). `engines.dsh` (`>=0.3.0-rc.2 <0.4.0`) gates installation; `engines.node` (`>=20`) documents the runtime.

The plugin holds **no durable state of its own except the permissions file**. The stop, token, captures, history and frame cache are in Host memory and reset on restart.

## How one action flows

Example: `desktop { action: "click", x: 812, y: 430, app: "firefox" }` while `approval: mutations` and `appAccess: ask`.

1. **DSH tool pipeline → `tools/pre-execute` hook.** `approval.js` calls `next()` first; if the base decision is not `allow`, it is returned unchanged. For `desktop`:
   - `approval: all` → the action asks (`toolAsk`) unless it is in `READ_ONLY` (`status`, `windows`, `apps`, `wait`, `release_all`); no app consent is asked.
   - Otherwise, with `appAccess: ask`: `appsTouchedBy` resolves the selector against `hyprctl clients` (or the active window when there is no selector) and checks `permissions.check(session, appKey)`. Session grant → continue; persistent grant/denial → allow/deny; otherwise `userQuestions.ask` with the four options. The answer updates session and/or persistent storage. Cancelling, an invalid answer or no user-question service denies (`APP_DENIED` / `APP_APPROVAL_UNAVAILABLE`). When consent is allowed, the resolved app keys are recorded for this execution (`recordConsent`); in `approval: all` the keys resolved for the prompt are recorded the same way. Actions without an app target (`launch`, workspace switch, pure reads) record nothing.
   - `launch`: `planLaunch` decides; only a bare allowlisted `PATH`-resolved binary is autonomous, everything else asks with the full command. `blender_exec` asks unless `blenderExec: "allow"`. `close` and the other autonomous actions return the base `allow`.
2. **`desktop.execute(rawArgs, exec)`** (`src/tool.js`):
   - `validateArgs`: strict schema per action (unknown keys, types, ranges, `window_id` hex string, selector combination, `TARGET_REQUIRED` for `focus`/`close`, required fields, max lengths).
   - If `state.paused` and the action is not `status` → `PAUSED`. Combine `exec.signal` with the pause signal; if already aborted → `PAUSED`/`ABORTED`.
   - `runAction`: every action that resolves a window target first re-checks the resolved app against the recorded consent (`assertConsentTarget`): a mismatch throws `WINDOW_CHANGED` before focus, capture or input. For a full-screen screenshot the active window is checked before `grim` runs (only when a consent record exists, so autonomous/no-hook calls pay no extra query). `clipboard` and target-less actions skip the check.
     - **Pointer actions** (`click`, `drag`, `scroll`, `move`): `pointerContext` requires an unconsumed capture in the session. With an explicit selector: resolve the target, check the capture against it *before* focusing (`CAPTURE_STALE` if it belongs to another window/geometry), focus and verify the target (`WINDOW_CHANGED` if focus does not take), check again, then map coordinates. Without a selector: the active window is the target and must match the capture (`FOREGROUND_CHANGED` / `WINDOW_CHANGED`). Then consume the capture and call `input.*`.
     - **Keyboard actions** (`type`, `key`, `hotkey`): with a selector, resolve → focus+verify → consume existing capture (no capture required); without a selector, require an unconsumed capture, check the active window against it, consume it.
     - **`screenshot`**: focused monitor (`grim -o <name>`) or, with a selector, focus+verify then the window's logical rectangle (`grim -g "<x>,<y> <w>x<h>"`); PNG → JPEG scaled to `modelImageWidth`; save through `attachments.saveImage`; store the capture record in the session; return text + image + content blocks.
     - **`focus`**: resolve (required), focus, poll active up to 1.5 s, consume capture, return the confirmed window.
     - **`close`**: resolve (required), focus+verify, consume, close, wait up to `CLOSE_WAIT_MS` (700 ms) for it to disappear (`CLOSE_FAILED` if not), restore the previous window if it still exists. The wait is a cap: `waitForGone` returns as soon as the window is gone, so a normal close does not sleep the full budget.
     - **`launch`**: validate command; `planLaunch`; dispatch through Hyprland; consume; sleep `actionDelayMs`; report what was sent.
     - **`workspaces`**: list, switch (verify active; `WINDOW_CHANGED` if not), or move (resolve+focus+verify, consume, move without follow, verify the window's workspace; `MOVE_FAILED` if not, restore previous focus).
     - **`clipboard`**: `wl-copy`/`wl-paste`; no capture required or consumed.
     - **`wait`/`release_all`/`status`**: as described in the README; no capture consumption.
     - **`blender_exec`**: target selection, approve/consent already done, run the wrapper, capture before restoring focus, restore, return text + image.
  - Each successful action calls `state.note(action, summarize(args))`; `summarize` records lengths, button/space/coords and non-sensitive identifiers (for `type`: `text N chars`; clipboard write: `write N chars`; `blender_exec`: `script N chars`; `launch`: the command's first 80 characters; selectors: app/title/window id). Failures record the error message instead.
   - The `finally` of `execute` clears the consent record for the execution object.
   - `projectContent` attaches the screenshot content (text + image) to the tool result when the result is not an error.
3. **Result.** The tool returns `{ text }` or `{ text, image }`; the rendered output adds `[desktop capture attached]`; `presentCall` produces a generic card (`Desktop · <action>`), and the history appears in the panel.

Abort semantics: `proc.js` kills the child process when the signal aborts; `input.js` releases held buttons/keys in `finally` blocks; `tool.execute` catches abort, calls `input.releaseAll` (quiet), notes `paused by user` or `aborted`, and throws `PAUSED` if the pause is engaged or `ABORTED` otherwise.

## Capture and geometry

A **capture record** is created by `screenshot` (and by `blender_exec` for its attached image, `store: false`, so it does not replace the session capture):

```js
{
  id, ts, consumed: false,
  kind: "screen" | "window",
  x, y, width, height,          // logical region (Hyprland layout coordinates)
  imageWidth, imageHeight,      // actual JPEG dimensions delivered to the model
  monitor?,                      // monitor name for a screen capture
  activeId, activeApp, activeTitle, activeGeom,   // active window at capture time
  targetId?, targetApp?, targetTitle?, targetGeom? // set for a window capture
}
```

- **Screen capture** (`capture.captureScreen`): the focused monitor if any (`monitors.find(focused) ?? monitors[0]`) is passed to `grim -o <name>`; the logical region is the monitor's `x/y/width/height`. The tool fails with `SCREENSHOT_FAILED` when Hyprland reports no active monitors (the low-level capturer still has an all-outputs fallback, not used for a regionless screenshot). `-s 1` keeps logical pixels 1:1 in the PNG.
- **Window capture** (`capture.captureWindow`): `grim -g "<x>,<y> <w>x<h>"` for the target window's logical rectangle. It is a screen region, not an isolated surface: occlusion is visible in the image. Errno-style codes from spawned binaries (`ENOENT`, `EACCES`, ...) surface as `SCREENSHOT_FAILED` for `screenshot` and `INTERNAL_ERROR` otherwise, never as a raw errno code.
- **JPEG**: `ffmpeg` scales to `targetWidth = min(modelImageWidth, region.width)` (or `frameWidth` for the panel), never upscaling; `jpegQuality` is the `-q:v` value.
- **Mapping** (`geometry.mapPoint`):
  - `image`: `x = capture.x + clamp(ix, 0, imageWidth - 1) * (capture.width / capture.imageWidth)` (same for Y; the last pixel, never the far edge). The ratio is per axis; for a screen capture this is the monitor's logical size over the image size, for a window capture the window rectangle over the image size.
  - `window`: requires a target window; clamps local coordinates to `0..width-1`/`0..height-1` (the last pixel, never the neighbour's first column); `x = target.x + localX`.
  - `screen`: finite numbers; at least one monitor must be known (an empty list is `COORDINATES_OUT_OF_BOUNDS`) and the point must be inside at least one monitor rectangle, otherwise `COORDINATES_OUT_OF_BOUNDS` with the monitor list.
  - **Target containment** (in `tool.js`, after mapping): for `click`, `drag`, `scroll` and `move`, the mapped point (and the current pointer for `scroll` without `x`/`y`) must be inside the target window's rectangle with strict right/bottom edges (`insideWindow`); otherwise `COORDINATES_OUTSIDE_TARGET` before any input is dispatched or the capture is consumed. Geometric only: overlays/popups are not hit-tested.
- **Staleness**: `geometryChanged` compares `x/y/width/height` with a 1 px tolerance. For a window capture, `targetId` must equal the explicit target (else `CAPTURE_STALE`) or the current active window when no selector is given (`FOREGROUND_CHANGED`), and the geometry must match (`CAPTURE_STALE`/`WINDOW_CHANGED`). For a screen capture, the active window at capture time must still be the active window (`activeId`) and keep its geometry (`CAPTURE_STALE` if it no longer matches the explicit target or the active window changed). Explicit-target actions re-check both before and after focusing.
- **Consumption**: pointer actions and selector-less keyboard actions consume the capture; `focus`, `close`, `launch`, `workspaces`, `blender_exec` consume an existing one; `screenshot` creates a new one; `status`, `windows`, `apps`, `wait`, `release_all`, `clipboard` do not touch it.
- **Sessions**: captures live in `state.sessions` keyed by `sessionKeyOf(exec)` (`exec.agent.id`, `exec.agent.session.id`, `exec.sessionId`, else `default`), capped at 32 entries; the oldest is evicted. A capture never leaks between sessions.

The panel keeps its own `frame` cache (JPEG, `max(800, frameIntervalMs - 300)` ms, single-flight for concurrent requests) and a summary (`state.lastCapture`) for `/state`; the full capture record stays in the session map. Sessions are evicted FIFO (oldest inserted), not LRU.

## State and stop

`createState` (per plugin instance, per Host process):

- `token`: 18 random bytes base64url (24 chars), injected into the Web index, compared with `timingSafeEqual`; never logged, never in a query string, never in `/state`.
- `paused`, `pausedBy` (`'panel'` or `null`), `version`, `lastAction`, `history` (newest first, max 12), `frame` cache, `lastCapture` summary, `config`; `pauseSignal`; `sessions` map.
- `setPaused(true)`: sets flags and aborts the current `pauseController`; `setPaused(false)` installs a fresh one and records the transition in history. `execute` combines `exec.signal` and `state.pauseSignal`, so a pause aborts the action in flight at the next `throwIfAborted`/child kill; `PAUSED` is returned instead of `ABORTED`. The panel's pause handler also calls `input.releaseAll`.
- The **agent cannot resume**: no tool action calls `setPaused(false)`; only `POST /dsh-desktop/control {action:"resume"}` does. `PAUSED` is global for the plugin instance (all sessions/subagents).

Per-app permissions are separate from the stop: session grants in `permissions.js` memory, persistent grants in the JSON file. The panel's `POST /dsh-desktop/permissions` revokes or resets; the tool has no action for that.

## Approval and consent in detail

See [SECURITY-MODEL.md](SECURITY-MODEL.md) for the policy tables and threat analysis. Implementation notes:

- `approval.js` receives `{ config, state, permissions, hypr, env, logger }`. If `config.approval === 'none'` it returns a no-op disposer: no hook, no app consent.
- The hook returns `{ kind: 'ask', reason, displayReason }` for tool approval, `{ kind: 'deny', reason }` for app denial/unavailability, `{ kind: 'cancel' }` when the ask was cancelled by the signal, or the decision from `next()`.
- `appsTouchedBy`: `NO_APP_ACTIONS` (`status`, `windows`, `apps`, `wait`, `release_all`, `launch`) → none; `clipboard` → pseudo-app `{key:'clipboard', name:'Clipboard'}`; with a selector → the resolved window's app (or none if the selector does not resolve; the tool then returns the authoritative `WINDOW_*` error); `blender_exec` without selector → active Blender if it is Blender, else the single Blender window, else the configured `blenderClass` name; `workspaces` without a selector → none (switching); otherwise the active window's app.
- App identity: `key = class.trim().toLowerCase() || 'unknown'`, `name = class`, `exe = readlink('/proc/<pid>/exe')` when readable (metadata only).
- `permissions.check(session, key)`: session map → persistent record → `undefined` (ask). `allowAlways`/`denyAlways` write the persistent file and the session map; storage failures are logged as warnings and do not turn an allow into a deny (the session grant is still set) — review `permissions.js` if you need strict persistence semantics.
- `launch` and `blender_exec` approval reasons come from `ACTION_COPY` in `approval.js`; the launch reason includes the command (truncated to 240 chars).

## Panel and HTTP

Routes (all exact paths, token header required before method checks; 403 without/with a wrong token):

| Route | Method | Body | Response |
| --- | --- | --- | --- |
| `/dsh-desktop/state` | GET | — | 200 JSON (see below); 405 otherwise. |
| `/dsh-desktop/frame` | GET | — | 200 `image/jpeg` (`cache-control: no-store`, `x-content-type-options: nosniff`); 503 JSON if capture fails; 405 otherwise. |
| `/dsh-desktop/control` | POST | `application/json` ≤ 4096 B: `{action:"pause"\|"resume"}` | 200 `{paused, pausedBy}`; 415 non-JSON; 413 too large; 400 invalid JSON/body/action; 405 otherwise. Pause aborts the in-flight action and releases held input. |
| `/dsh-desktop/permissions` | POST | `application/json` ≤ 4096 B: `{action:"revoke", app}` \| `{action:"reset"}` | 200 `{apps:[...]}`; 404 for an app with no saved decision; 400 invalid; 415/413 as above. `reset` clears sessions and persistent decisions. |

`state` payload:

```json
{
  "version": "2.0.0",
  "paused": false, "pausedBy": null,
  "active": { "id": "0x…", "app": "firefox", "title": "…", "workspace": 1, "x": 0, "y": 0, "width": 1280, "height": 720 },
  "screen": { "width": 1280, "height": 720, "name": "…", "focused": "…",
              "monitors": [{ "name": "…", "width": 1280, "height": 720, "x": 0, "y": 0, "focused": true }] },
  "input": { "uinput": true, "daemon": "stopped|running|unavailable", "hint": "…?" },
  "lastAction": { "ts": 0, "action": "click", "detail": "left x1 (image)", "ok": true },
  "history": [ … up to 12 … ],
  "capture": { "id": "…", "ts": 0, "kind": "screen|window", "imageWidth": 1280, "imageHeight": 720, "activeApp": "…", "targetApp": "…" } | null,
  "permissions": [{ "key": "firefox", "name": "firefox", "decision": "allow|deny", "scope": "session|always", "exe": "…?" }],
  "config": { "frameIntervalMs": 2000, "frameWidth": 1280, "modelImageWidth": 1568, "jpegQuality": 4,
              "approval": "mutations", "appAccess": "ask", "blenderExec": "ask", "blenderClass": "Blender",
              "launchAllowlist": ["blender", "firefox", "gimp", "krita", "inkscape"] },
  "frameIntervalMs": 2000, "frameWidth": 1280
}
```

No typed text, clipboard contents, permissions of other users or token appear in `state`. `history` details are the `summarize()` strings on success and the error message on failure (which can include an app name, window title or command). `active.title` is whatever the focused window displays.

The client (`client/index.js`) registers under `window.__ModuleLoader__.load({ id: 'dsh-desktop-hyprland', factory })`: React via `require('react')`, locale dictionaries registered with `ctx.locale.register('dsh-desktop-hyprland', { en, es })` (fallback `navigator.language`), a sidebar entry in `sidebar.panellist` (id `desktop`), a main view in `main` (key `desktop`), polling of `/state` at `max(1000, intervalMs)` (from `__DSH_DESKTOP__` or the state), frame fetch as a blob URL (revoked on refresh/dispose), `control` and `permissions` POSTs with the token header, and cleanup on dispose. Each `state`/`frame` request has an `AbortController` with an 8 s timeout (a timeout surfaces as a network error and the next tick retries) and in-flight requests are aborted on unmount. An unrecognized host input `hint` falls back to the localized hint instead of showing raw English. The preview, cards, history, permissions list and footer follow the DSH theme tokens with fallbacks; failure states are shown inline rather than throwing.

`__DSH_DESKTOP__ = { token, intervalMs, version }` is injected by the `webserver/index-inject` handler as a `kind: 'global'` entry. The route auth trusts the Host's own Web authentication as the first layer.

## Processes and input

`proc.js` always spawns with an argv array (`spawn(file, args, { shell: false })` semantics), collects stdout/stderr with a byte cap, kills the child process on timeout/abort, and resolves/rejects with structured errors. `runWithInput` pipes stdin and closes it; `sleep(ms, signal)` rejects with an `AbortError` on abort.

`input.js`:

- **uinput**: `checkUinputAccess` checks existence and `accessSync(R_OK|W_OK)` (real access, not just the node). `status()` caches for 2500 ms and reports `uinput`, `daemon` (`running`/`stopped`/`unavailable`) and a precise `hint` (missing device/access, missing `ydotool`/`ydotoold`, daemon started lazily).
- **Private daemon**: `ensureDaemon` resolves `ydotoold` on PATH, uses `$XDG_RUNTIME_DIR/dsh-desktop-ydotool.sock` (fallback to `os.tmpdir()`), removes a stale socket only when it cannot be pinged, starts `ydotoold --socket-path=…` with a scrubbed env (`YDOTOOL_SOCKET`), waits for a working socket and then settles 150 ms so the virtual uinput devices are ready before the first event; already-running daemons are reused (`daemonAlive`). `shutdown()` releases held inputs, kills the plugin's own daemon and removes its socket only when it owns it; one module-level `process.once('exit')` hook cleans all daemons owned by the process synchronously on normal exit (SIGKILL still leaves an orphan).
- **Pointer**: `moveMouse` tries `hyprctl dispatch 'hl.dsp.cursor.move({ x = X, y = Y })'`, falls back to `movecursor X Y` when the dispatcher reports an error, and verifies the result with `hyprctl cursorpos -j` when available (fails if it does not match within tolerance). Buttons use ydotool codes: left `0x40/0x80` down/up, right `0x41/0x81`, middle `0x42/0x82`, click `0xc0/0xc1/0xc2`; `click` ensures the daemon before moving, supports `count` (`-r`) and `hold_ms` (`buttonState` down, sleep, up in `finally`); `drag` presses, moves over 12 steps, and always releases; `scroll` uses `ydotool mousemove --wheel -x <dx> -y <-dy>` — vertical sign inverted so `dy > 0` scrolls content down.
- **Keyboard**: `wtype` for text (`--` for payloads starting with `-`, newlines → `-k Return`, tabs → `-k Tab`); `key` `press` uses the ydotool keycode (`key <code>:1 <code>:0`) so `KeyboardEvent.code` matches the key, falling back to `wtype -k <keysym>` when uinput/daemon is unavailable or the key has no keycode (e.g. `F13`); `key` `down`/`up` and `hotkey` use ydotool keycodes (hotkey: `key -d 30` down in order, up in reverse; wtype `-M/-k/-m` fallback when a key has no keycode). Held keys/buttons are tracked in sets; `releaseAll` releases them and is called on abort, stop and shutdown.
- **Clipboard**: `wl-paste --no-newline`; `wl-copy` with stdin, detecting early exit/errors within a 200 ms window (it stays alive as the selection owner); errors are `CLIPBOARD_ERROR`.

`hypr.js` validates dispatch output (`ok`/empty; anything else is an error) so Lua failures with exit 0 still trigger the classic fallback. `waitForActive` polls every 60 ms (default 1.2 s, 1.5 s for focus/blender); `waitForGone` polls every 60 ms (default 2 s; `close` passes `CLOSE_WAIT_MS = 700`).

## Blender pipeline

`blender.js`:

1. `buildBlenderWrapper(script, resultPath)` builds the wrapper (written to a 0600 `.py` temp file; a short `buildBlenderLoader` payload is typed into the console) that redirects stdout/stderr, runs `exec(script, globals())`, captures `BaseException` tracebacks (last 4000 chars), and writes `{ok, stdout, stderr, error}` (last 4000 chars each) as JSON to a per-call file `dsh-desktop-blender-<pid>-<random>.json` in `os.tmpdir()`, creating it with mode 0600 in the same `os.open` call (`os.O_WRONLY | os.O_CREAT | os.O_TRUNC`, 0o600), tightening a pre-existing file with `os.fchmod`, and writing through `os.fdopen` (no path-based `chmod` and no wider-mode window).
2. `buildBlenderPayload` wraps the wrapper in `exec("<json>", {"__name__": "__main__"})` so it is a single console line that runs in an isolated namespace: the wrapper and the script do not add names to Blender's console globals (assigning console globals marks the `.blend` as modified; variables do not persist between calls).
3. `runBlenderExec`: write the wrapper to a 0600 temp `.py` file, focus `target` (verified via `waitForActive`), wait `max(150, actionDelayMs)`, `Escape` (errors swallowed unless aborted), move the pointer to the window centre, `Shift+F4`, wait `max(200, actionDelayMs)`, type a short loader that `exec`s the wrapper file, wait `max(80, actionDelayMs)`, press Return; poll for the result file every 120 ms up to `blenderTimeoutMs` (default 15000); parse the JSON; capture the target window before restoring focus; optionally `Shift+F5` (`restore_area`); in `finally` remove the result file and wrapper and restore the previous focus (800 ms wait). The result file is born 0600; the projected tool content is the `BLENDER_*` text plus the capture.
4. The result text starts with `BLENDER_OK`, `BLENDER_ERROR` or `BLENDER_TIMEOUT`, includes clipped `stdout`/`stderr`/`traceback`, the elapsed seconds and `Script: N chars`, and states that the attached capture was taken before restoring focus and that verification is the result file.

## Tests

- `test/*.test.mjs` — `node --test`; `test/helpers.mjs` provides fake binaries (a single dispatcher writing argv/exit behaviour), fake Hyprland JSON, fake `ctx`/`exec`/`userQuestions`/`permissions`, and a local HTTP harness. Temp dirs created by the helpers (including the per-call fake bin dirs) are removed by one `process.once('exit')` hook per test process. No network, no Hyprland, no GUI. `npm test` runs them; CI runs on `ubuntu-latest` with Node 22 and 24.
- `scripts/smoke.mjs` — read-only on a real Hyprland host: windows, focused monitor, input status, and one real `grim` + `ffmpeg` capture kept in memory (nothing is written to disk); injects no input.
- `test/e2e/` — manual harness (`server.mjs` + `public/index.html` + README) used with the real `desktop` tool on a live session; see [E2E.md](E2E.md).
- `client/index.js` is exercised through the state/control/permissions contract in the route tests and visually in the Web GUI; there is no browser test runner in CI.

## Skill loading

`skill/SKILL.md` is a packaged file (`files` includes `skill`). In 2.0.0 the plugin does **not** register it at runtime: DSH's skill catalog is populated from the user's skills directory, so the file is available after copying or symlinking it into `$DSH_HOME/skills/desktop-control/`. A runtime registration (`ctx.inject(['skills'], ...)` reading `skill/SKILL.md`) is the natural follow-up if the skill should appear automatically in every session; see `CONTRIBUTING.md`.

## Design invariants

- Subprocesses never see a shell from the plugin; only `launch` hands a command string to Hyprland's exec dispatcher, restricted to a safe charset and gated by the allowlist/approval.
- An explicit selector never falls back to the active window; an unresolved or ambiguous selector is an error before any input is sent.
- Pointer/keyboard input without a target happens only against a fresh capture of the session whose active window/geometry still match.
- Coordinates are mapped through the capture that produced the image; `screen` points are validated against the monitor layout.
- Held input is tracked and released on every error/abort/pause/shutdown path; a failed release keeps the entry tracked so `release_all` can retry.
- The pause is one-way from the tool's perspective: only the panel resumes. The button is **Pause desktop** (`Pausar escritorio`); it pauses only the desktop tool.
- `/state` never contains the token or typed/clipboard text; the token travels in a header only.
- Config validation never throws; the plugin degrades to defaults instead of failing to load.
