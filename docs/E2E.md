# End-to-end runbook (real desktop)

The headless suite (`npm test`) uses fakes and covers policy, geometry, argv, routes and lifecycle. It **cannot** prove that real input reaches real apps, that the `ydotool` protocol is used correctly, that focus/close/workspaces do what the result claims, or that Blender actually runs a script. This runbook does that on a live Hyprland session with a local test page that records every DOM event it receives.

- **Manual only.** It injects real mouse/keyboard input on your desktop. It never runs in CI.
- **Human present.** The human answers the app-consent/approval prompts and watches the **Live desktop** panel. Do not run it unattended.
- **Dedicated workspace.** Use a clean workspace with no sensitive windows (mail, chats, password managers) behind or next to the browser; the test clicks are real.
- **The harness has its own reference.** `test/e2e/README.md` (in Spanish) documents the server, the page, the element-coordinate table, the event fields and the local validation that was done; use it as the reference for flags/coordinates and this file for the procedure and acceptance criteria. If they disagree, trust the harness README for page details and report the drift.

## 1. What you need

- Linux + Wayland + Hyprland (tested on 0.57.0), with `hyprctl`, `grim`, `ffmpeg`, `wtype`, `ydotool` 1.0.4+, `wl-clipboard`.
- The plugin installed and enabled in the profile behind `dsh web` — see the README ("Installation").
- Working pointer input: `desktop` `status` reports `input.uinput: true` and `daemon` `running` or `stopped` (it starts on the first click); otherwise run `sudo ./setup/setup-uinput.sh` and re-check.
- Firefox (`firefox` is on the default launch allowlist; any browser works if you open the page yourself).
- Node.js 20+ for the harness server.
- `appAccess: ask`, `approval: mutations` (the defaults) for the main run; switch to `approval: all` only for the approval scenario, then switch back.
- Optional: an open Blender window (default keymap, Python console via `Shift+F4`) for the Blender scenarios.

Sanity check before starting (in a DSH session with the `desktop` tool):

```
status      → version 2.0.0, paused false, input.uinput true, monitors/active window
windows     → list of windows, 0x… ids
screenshot  → image + logical region + factor
```

## 2. Start the harness

```sh
# from the plugin checkout (or installed package dir)
node test/e2e/server.mjs
# options: --port 8791 (default), --host 127.0.0.1, --out <file.jsonl>, --verbose
```

- Defaults: HTTP on `http://127.0.0.1:8791/`, events appended to `test/e2e/.out/events.jsonl` (git-ignored; the file is truncated at start). `GET /events` returns the in-memory JSON array; `POST /reset` clears both; `POST /event` is what the page uses.
- Open the test page in a **fresh Firefox window**: `firefox http://127.0.0.1:8791/`. Keep this window on the dedicated workspace. `desktop` `windows` should show it with class `firefox` and a title containing `E2E input harness`.
- The page is a fixed 1024×664 stage at the top-left of the viewport with: `#text-input` (single-line), `#textarea` (multi-line), `#click-button`, `#dbl-button` (double-click / right-click), `#hover-target`, `#scroll-area` (wheel target), `#drag-box` (drag source), a `#grid` of cells `#grid-g1`…`#grid-g8` (each cell prints its page centre in CSS px), a live state panel and an event list. It emits `ready`/`resize` events with the viewport metrics and element rectangles, window focus events (`winfocus`/`winblur`), and DOM events: `mousemove`, `mousedown`, `mouseup`, `click`, `dblclick`, `contextmenu`, `mouseover`, `wheel`, `scroll`, `keydown`, `keyup`, `input`, `focus`, `blur`.
- If the page header shows a warning, fix it before measuring:
  - `OJO: viewport … < 1024×664` → enlarge the window;
  - `OJO: dpr … ≠ 1` → press `Ctrl+0` (zoom 100 %); coordinates assume CSS px at DPR 1;
  - `OJO: la ventana no tiene foco …` → click once on the page (with window focus `document.hasFocus()` is true and the warning disappears); keyboard and `focus`/`blur` events may not arrive without it.
  A new `resize` or `winfocus` event is emitted when the state changes.
- Verify the harness is alive: `curl -s http://127.0.0.1:8791/events | head -c 400` should show at least the `ready` event.

Read the `ready` event's `metrics` (`innerWidth/Height`, `outerWidth/Height`, `outerValid`, `chromeWidth/Height` — `null` when `outer` is not available in Wayland/headless —, `devicePixelRatio`, `screenX/Y`, `scrollX/Y`, `viewportFit`, `hasFocus`) and `elements` (`click-button`, `grid-g1`, `scroll-area`, `drag-box`, … with `x, y, w, h, cx, cy` in **viewport CSS px**). You can use these as the expected targets when you compute coordinates from the screenshot or from the window geometry.

## 3. Baseline: observe

1. `windows` → pick the test window: `application`/`app` is the class (`firefox`), title contains `E2E input harness`; note the `0x…` id. If there are several Firefox windows, pass `window_id` from now on.
2. `focus { window_id }` → the result must say the window is confirmed active; otherwise `WINDOW_CHANGED` means focus did not take (another window, fullscreen surface, or wrong workspace).
3. `screenshot { window_id }` → the attached image must show the test page; the text gives kind `window`, the logical region and the factor. Confirm the grid labels are readable in the image.
4. Calibrate coordinates: the grid cells print their **page** centres (e.g. `G1 centro 92, 524`). In `space: "image"` use the pixel positions you read from the screenshot of those cells; in `space: "screen"` compute from the window's `x/y` plus the page offset inside the window (browser chrome); in `space: "window"` use window-local pixels (page px plus the chrome offset you can measure from the screenshot or from the `ready` metrics). Start with `space: "image"`; verify one `move` to a cell first.
5. `move { x, y, space: "image" }` to a grid cell → the page should show `hover` state / you can see the pointer on it in the next `screenshot`, and `GET /events` should have `mousemove` at the expected `clientX/clientY`. This confirms the image→screen mapping before you click anything.

Acceptance: coordinates land on the intended element (grid cell) within a few pixels; events carry `clientX/clientY` equal to the cell centre in page coordinates.

## 4. Pointer scenarios

For each scenario: take a **fresh screenshot** first (the previous action consumed the capture), act once, then verify in `GET /events` **and** in the page state panel (`st-*`), then screenshot to confirm visually.

| # | Action | Expected events (`GET /events`) | Page state |
| --- | --- | --- | --- |
| 4.1 | `click` on `#click-button` (left, count 1) | `mousemove`… `mousedown` (button 0, buttons 1) → `mouseup` (button 0, buttons 0) → `click` with `target: "click-button"`, `clientX/Y` at the button | `clics` +1; `ratón: liberado` |
| 4.2 | `click` `count: 2` (double) on `#dbl-button` | `mousedown`/`mouseup`/`click` ×2 (detail 1, 2) → `dblclick` | `dobles` +1 |
| 4.3 | `click` `button: "right"` on `#dbl-button` | `mousedown`/`mouseup` button 2 → `contextmenu` | `der` +1 |
| 4.4 | `click` on `#grid-g4` then `#grid-g8` | `click` with `target: "grid-g4"` / `"grid-g8"`; `clientX/Y` ≈ printed centres (548, 524) / (548, 604) | `grid` +2 |
| 4.5 | `move` onto `#hover-target` | `mousemove` → `mouseover` with `target: "hover-target"` | `hover` +1 |
| 4.6 | `drag` from inside `#drag-box` to a grid cell (e.g. `#grid-g5` centre), `duration_ms: 600` | exactly one `mousedown` (button 0), several `mousemove` with `buttons: 1`, one `mouseup` (button 0, buttons 0); no extra `click` required | `drag` shows start/end; the mouse line says `ratón: liberado` (not `ratón: APRETADO btn=0` nor `ratón: sin mouseup (move buttons=0)`) |
| 4.7 | `scroll` at `#scroll-area` with `dy: 3` | `wheel` with `deltaY > 0` (sum `ΣΔY` positive) and `scroll` events on `#scroll-area` | `wheel` count +, `ΣΔY` +, `scroll top` increases |
| 4.8 | `scroll` `dy: -3` (after 4.7) | `wheel` with `deltaY < 0`; `scroll top` decreases back | sign reverses |
| 4.9 | `scroll` `dx: 3` at `#scroll-area` | `wheel` with `deltaX > 0` | `scroll left` changes (the area is horizontally scrollable) |
| 4.10 | `click` `hold_ms: 400` on `#click-button` | `mousedown` … ~400 ms … `mouseup` + `click` | `clics` +1; button released |

The expected sign convention is part of the contract: **`dy > 0` scrolls down (content moves down), `dx > 0` scrolls right**. Record a failure if the wheel sign or the scroll movement is reversed.

After 4.6 and 4.10, do a normal click somewhere harmless (e.g. an empty grid cell): if it produces a click, no button was left held.

## 5. Keyboard and text scenarios

1. Make sure the window has focus (no `OJO: la ventana no tiene foco` warning; click on the page if needed). Then `click` `#text-input` to focus it (or verify `focus` is `text-input` in the page state).
2. `type { text: "hola mundo 123", submit: false }` → `input` events, `state input.value` == `"hola mundo 123"`, `keydown`/`keyup` for characters. Check accents/Unicode (`"áéíóú ñ ¿¡"`), emoji and CJK separately: record what the page receives. `wtype` follows the active XKB layout and some apps/versions may not deliver all Unicode — this is the place to document what works on your layout.
3. `click` `#textarea`, then `type { text: "linea1\nlinea2\tcol" }` → textarea value has a newline and a tab; `keydown` for `Enter` and `Tab` (the plugin sends them as key presses, not literal characters).
4. `type { text: "enviar", submit: true }` in `#text-input` → the text arrives and then `keydown`/`keyup` `Enter`.
5. `key { key: "Escape" }`, `key { key: "Tab" }`, `key { key: "enter" }`, arrows, `f4`: verify `keydown`/`keyup` with the expected `key`; focus moves with Tab as expected. (`Escape` may blur/cancel; note the page's behavior.)
6. `key { key: "a", event: "down" }` then a short wait, type something, `key { key: "a", event: "up" }`: verify the held key is released; try `release_all` while a key/button is held and check the mouse line (`ratón: liberado`) and the key state.
7. `hotkey { keys: ["ctrl","a"] }` in `#text-input` → `keydown` Control then `a` (ctrlKey true) and `keyup`; then `type` replaces the selection. The harness page cancels the browser default for the safe test combos it lists (`shift+F4`, `ctrl+alt+k`, `alt+shift+p`); use those and check the `keydown`/`keyup` events. Verify modifiers are pressed in order and released in reverse; no stuck modifiers afterwards (type a plain letter and check it is lowercase).
8. Check that `type` in a textarea focus does not trigger browser shortcuts unexpectedly.

## 6. Clipboard

- `clipboard { clipboard_action: "write", text: "dsh-e2e-<unique>" }` → returns `clipboard written (N chars)`; with `appAccess: ask` the first clipboard action asks for pseudo-app **Clipboard**.
- Paste elsewhere (e.g. `hotkey ctrl+v` in `#text-input` after focusing it) or use `clipboard { clipboard_action: "read" }` → returns the same string.
- Note: this replaces the user's clipboard. Save/restore it if needed before the run.
- `clipboard` does not need a screenshot and does not consume the capture: verify you can do `screenshot`, then `clipboard read`, then a `click` with the same capture.

## 7. Windows, workspaces, focus and close

1. Create a spare window without touching the test page: focus the Firefox window and `hotkey { keys: ["ctrl","n"] }` (new window) — or `launch { command: "firefox" }` if `firefox` is on the allowlist and you accept a new window. Then `windows` should list two Firefox windows.
2. `focus { app: "firefox" }` with two matches → `WINDOW_AMBIGUOUS` listing both; `windows` shows the ids; `focus { window_id: "0x…" }` on the spare window → confirmed active; `status` shows it.
3. `close { window_id: "0x…" }` on the spare window: `closed: true` and focus restored to the previous window (the test page); `windows` no longer lists it. With a window showing a save dialog (e.g. an editor with unsaved text), `close` should end in `CLOSE_FAILED` after ~0.7 s — verify the window is still listed and the error says so.
4. `workspaces` → list; `workspaces { workspace: 2 }` → switch; verify the active workspace changed (or `WINDOW_CHANGED` if it did not); `workspaces { workspace: 1 }` back. Create/move: with the spare window focused, `workspaces { workspace: 2, window_id: "0x…" }` → moved without following, focus restored, `windows` shows it on ws 2; `workspaces { workspace: 2 }` → it is there; move it back to 1 and close it. (Workspaces are integers 1–1000; named/`special:` are unsupported.)
5. `close` with no selector → `TARGET_REQUIRED`; `close { window_id: "0xdeadbeef" }` → `WINDOW_NOT_FOUND` and the active window is untouched; `close { window_id: 123 }` → `INVALID_ARGS`; `close { window_id: "0x…", app: "firefox" }` → `INVALID_ARGS`.

## 8. Consent and approval

Use the defaults `approval: mutations`, `appAccess: ask`, `blenderExec: ask`. Start a fresh DSH session (session grants are per session) or reset permissions in the panel.

1. First action on Firefox (e.g. `windows` does **not** ask; `screenshot` or `focus` does): the consent prompt must appear once, asking about Firefox, with the four options. Choose **Allow for this session** → the action runs; the panel lists `firefox` with scope `session`.
2. Trigger a second action on Firefox → no prompt.
3. Panel **Forget** on `firefox` (removes the session grant) → next action asks again. Choose **Deny** → `APP_DENIED`, no new events in `GET /events`. A subsequent retry must stay denied (no prompt) until the user forgets it.
4. Forget again, then **Always deny** → `APP_DENIED`; restart the session or run a new DSH session → still denied without a prompt (persistent). Forget it in the panel; the next action asks again.
5. **Always allow** → allowed; new session → no prompt; the decision is in `$DSH_HOME/storages/dsh-desktop-permissions.json` (0600). **Clear permissions** in the panel to clean up.
6. `approval: all` (edit the profile row, restart `dsh web`): `screenshot` asks; `status`, `windows`, `apps`, `wait`, `release_all` do not; app consent is not asked separately. Switch back to `mutations` afterwards.
7. Consent freshness (TOCTOU; covered by unit tests with the hook and the tool sharing one execution object; hard to reproduce by hand): if the selector resolves to a different app between the consent/approval and the execution (for example a `title` that a new window now matches), the action fails with `WINDOW_CHANGED` naming both apps before focusing or injecting input. In a live session the visible evidence is the normal case: consent for the test window, then a click with the same selector still works.
8. Launch approval: `launch { command: "firefox --new-window http://127.0.0.1:8791/" }` shows the approval with the full command; **Deny** → no new window and `LAUNCH_FAILED`/denied result; **Approve** → a window opens (then close it). `launch { command: "firefox" }` (bare, allowlisted, on PATH) runs without asking. `launch { command: "/usr/bin/firefox" }` asks. `launch { command: "firefox; id" }` → `INVALID_ARGS` (no prompt). `launch { command: "rm -rf /tmp/x" }` → asks (never autonomous; do **not** approve); `launch { command: "blender --python /tmp/x.py" }` → asks with the full command; do not approve a destructive one.
9. Subagent: ask a subagent/delegated task to call `desktop` on an app with no prior grant. Expected: `APP_APPROVAL_UNAVAILABLE` (no approval channel in delegated tasks) — not a silent allow. The root agent can approve and retry; record what happens for your DSH version.
10. The agent must never click/type in the approval dialog or the DSH window. Observe the panel while a prompt is pending: the Pause desktop button remains the human override.
11. `blenderExec` approval: with `appAccess` already allowing Blender, `blender_exec` still asks for the script approval (when `blenderExec: ask`); denying it must not run the script (no result file). `blenderExec: allow` removes that prompt — test it in a separate config step and switch back.

## 9. Pause, abort and stuck input

1. Start a slow action: `drag { from_x, from_y, to_x, to_y, duration_ms: 5000 }` in the drag box (or `wait { ms: 10000 }`). While it runs, press **Pause desktop** in the panel.
   - Expected: the action returns `PAUSED` (or `ABORTED` if cancelled by the harness); no button left down (the mouse line says `ratón: liberado`, not `APRETADO`/`sin mouseup`); the panel pill shows **Paused**; `status` reports `paused: true` and still works.
2. While paused, `click`, `drag`, `scroll`, `move`, `type`, `screenshot`, `windows`, `apps`, `release_all` → `PAUSED`; nothing new in `GET /events`. Only `status` still answers.
3. The agent cannot resume: there is no tool action for it. Press **Resume desktop** in the panel → `status` shows live; take a fresh screenshot (the old capture may be stale/consumed) and click a grid cell → works again.
4. Harness abort: cancel the agent turn while a long `type`/`wait`/`blender_exec` runs → `ABORTED`; held input released; the plugin stays live.
5. After the stop tests, confirm no orphan processes/sockets: `pgrep -a ydotoold` (only the plugin's private one while in use; none after plugin unload), `ls "$XDG_RUNTIME_DIR"/dsh-desktop-ydotool.sock` (removed on unload).

## 10. Error paths and capture lifecycle

- `click` in a fresh session before any `screenshot` → `CAPTURE_REQUIRED`; `screenshot`, `click` (ok, consumes), `click` again → `CAPTURE_REQUIRED`.
- `screenshot`, then move/resize the window (or switch focus to another window), then `click` without a selector → `FOREGROUND_CHANGED`/`WINDOW_CHANGED`/`CAPTURE_STALE`; take a new screenshot.
- `screenshot { window_id: <test window> }`, then `click` with `app: "firefox"` when the capture was of another Firefox window → `CAPTURE_STALE` (or `FOREGROUND_CHANGED` without a selector).
- `click { x: 99999, y: 99999, space: "screen" }` → `COORDINATES_OUT_OF_BOUNDS` with the monitor rectangles.
- Pointer containment: take a full-screen capture of the test window, then `click` a screen/image point outside that window (or `move` there, or `scroll` without `x`/`y` while the pointer is outside) → `COORDINATES_OUTSIDE_TARGET`, with no event in the page and the capture still unconsumed. The left/right/top/bottom edges are strict: a point at `x = target.x + width` is outside. The extra script now runs this check automatically: full-screen capture of the E2E window, then `click`, `move` and `scroll` to a screen point outside the window rectangle all fail with `COORDINATES_OUTSIDE_TARGET`, no pointer/click/scroll event reaches the page, the capture stays unconsumed, and a valid click with that same capture still lands on a grid cell.
- `move { x: 50, y: 50, space: "window" }` with no selector maps against the active window and works when there is a fresh capture of it; without a capture it fails with `CAPTURE_REQUIRED`. Local coordinates are clamped to `0..width-1`/`0..height-1`. `TARGET_REQUIRED` is only for `focus` and `close`.
- With `appAccess: "ask"`, a bad target is denied by the approval hook before the tool runs, with the same code the tool would give: `close {}` → `TARGET_REQUIRED`; `click {window_id: 7, x: 1, y: 2}` → `INVALID_ARGS`; `close {window_id: "0xdead"}` → `WINDOW_NOT_FOUND`; two matching windows → `WINDOW_AMBIGUOUS` with candidates; no prompt is shown. A Hyprland query failure or an unavailable approval channel gives `APP_APPROVAL_UNAVAILABLE`.
- `unknown action` → `UNKNOWN_ACTION`; extra/unknown argument → `INVALID_ARGS`.
- `screenshot` with a model that has no image input → `MODEL_DOES_NOT_SUPPORT_IMAGES` (or the warning in `status`/result, depending on your DSH build).
- `wait`/`release_all`/`clipboard` do not consume a capture: `screenshot`, `wait`, `clipboard read`, `click` should work with the same capture; `focus`, `close`, `launch`, `workspaces`, `blender_exec` consume it.

## 11. Blender (optional)

Requires an open Blender window (default keymap, single window; if there are several, pass `window_id`).

Script to write a check file and print:

```python
import bpy, json, os
from pathlib import Path
out = Path(os.environ.get("TMPDIR", "/tmp")) / "dsh-e2e-blender.json"
out.write_text(json.dumps({"objects": sorted(o.name for o in bpy.data.objects), "scene": bpy.context.scene.name}))
print("objects:", len(bpy.data.objects))
```

1. `blender_exec { script: ... }` (app consent for Blender + script approval): the text starts with `BLENDER_OK`, shows `objects: N` and the elapsed time; read `dsh-e2e-blender.json` with the file tools and compare `objects`/`scene` with what `status`/the screenshot shows. The attached image must show the Blender window (captured before focus is restored).
2. Script that raises (`raise RuntimeError("boom")`) → `BLENDER_ERROR` with a traceback; the window stays open and the previous focus is restored.
3. `restore_area: true`: after the run, Blender returns to the 3D viewport (`Shift+F5`).

The wrapper is written to `dsh-desktop-blender-<pid>-<random>.py` (0600) and only a ~100-char loader is typed; the wrapper creates `dsh-desktop-blender-<pid>-<random>.json` with mode 0600 from the first syscall (`os.open(..., 0o600)` + `os.fchmod` + `os.fdopen`, no wider-mode window); both are removed in `finally`. An explicit selector that does not resolve to a `blenderClass` window (for example `app: "firefox"`) fails with `WINDOW_NOT_FOUND` before anything is focused or typed. In the reference session a trivial script reported `BLENDER_OK` in 1.48–1.61 s.

**Save dialog:** running a script through the console and switching areas can leave Blender marked as modified (`*` in the title). Then `close { app: "Blender" }` fails with `CLOSE_FAILED` while Blender shows *Save changes before closing?*; capture it and answer the dialog (for example *Don't Save*) or ask the human. The wrapper runs in an isolated namespace, so variables do not persist between calls and the console globals are not modified.
4. Timeout: with the Blender window showing a modal dialog (or the console unreachable), `blender_exec` should end in `BLENDER_TIMEOUT` after `blenderTimeoutMs` (default 15 s) with the capture attached and a hint; dismiss the dialog and retry. Don't force it by killing Blender.
5. Two Blender windows → `WINDOW_AMBIGUOUS`; pass `window_id`.
6. Cleanup: delete `dsh-e2e-blender.json`; do not save/quit the `.blend` unless intended.

## 12. What counts as passed

For every scenario, record:

- the tool call (action + args), the result text and any attached image;
- the matching events from `GET /events` (or `test/e2e/.out/events.jsonl`) with `target`, `clientX/Y`, `button`, `buttons`, `deltaX/Y`, `key`, `value`, `detail`;
- the page live state (`st-*`), where applicable;
- any discrepancy (wrong target, missing up, wrong wheel sign, Unicode not delivered, no focus, etc.).

A scenario passes when the **observable state** (events/state panel/file) and the **tool result** agree with the expected behaviour above. A screenshot that "looks right" is not enough for an event or file assertion, and a "dispatched" text is not enough either. Record environment details (Hyprland version, display scale, layout, Firefox version, Blender version, XWayland or native Wayland) with the results — several scenarios are layout/scale dependent.

## 13. Cleanup

1. Stop the harness server (`Ctrl-C`); its final output lists the JSONL path. The `.out/` directory and `*.jsonl` files are git-ignored — do not commit them.
2. Close the extra windows; leave the baseline windows as they were.
3. `release_all`; verify no buttons/keys are held; `status` shows live (not paused).
4. Panel → **Clear permissions** if you created test grants; restore the clipboard if you saved it.
5. Remove any `dsh-e2e-blender.json` test file.
6. If you changed `approval` or `appAccess` for a scenario, switch back to the defaults and restart `dsh web`.
7. Do not include test screenshots with personal content in issues/PRs; the harness page is neutral, the rest of the desktop is not.

## 14. Troubleshooting the harness

| Symptom | Check |
| --- | --- |
| Page says viewport too small or `dpr ≠ 1` | Enlarge the Firefox window and press `Ctrl+0` (100 % zoom); wait for the `resize` event. Coordinates assume CSS px at DPR 1. |
| Page warns `la ventana no tiene foco` | Click once on the page; keyboard and `focus`/`blur` may not arrive while the window lacks focus. `winfocus`/`winblur` track it; `ready.metrics.hasFocus` shows the state at load. |
| `GET /events` is empty | Is the page opened at the right URL (`http://127.0.0.1:8791/`)? Is the server running? Check `st-conn` on the page and the server log (`--verbose`). |
| `ready` event missing | Reload the page; check the browser console; the page posts events to `/event` on the same origin. |
| Clicks land off-target | Calibrate with `move` first (grid cells print page centres); check the window position, browser chrome offset, scale and that the window is not partially off-screen; use `space: "image"` with the screenshot. |
| Events arrive but the wrong window reacts | Focus verification: pass `window_id`; check `focus` result and `status.active`. |
| Nothing happens on click | `status` → `input.uinput`/`daemon`; run `setup/setup-uinput.sh`; check `ydotoold`; see the README troubleshooting. |
| `type` drops non-ASCII | Layout/XWayland limitation: test with a native Wayland app (the page in Firefox), try another layout, and record it; `wtype` types keysyms. |
| Scroll direction looks wrong | The contract is `dy > 0` scrolls down; verify with `wheel` event `deltaY` sign and `st-wheel-y`. |
| Consent prompts keep appearing | Each new DSH session re-asks for session grants; use *Always allow* for test apps or reset in the panel; check the permissions JSON/permissions list. |
| `close` leaves a window open | The app is showing a save/confirm dialog; that is `CLOSE_FAILED` by design. Answer it (or ask the user) and retry. |
| Port 8791 in use | Start with `--port 8800` (or `--port 0`) and open the URL printed by the server. |

## 15. Live DSH integration (panel, consent, approval)

The harness checks the engine; this checks the plugin inside a real DSH Web GUI. Use a **separate DSH instance** with the migrated profile on another port so the session you are working from is not disturbed (or do it in a maintenance window with a restart):

```sh
DSH_HOME="$DSH_HOME" dsh --profile <profile> --port 3081 --no-open
# open the printed http://127.0.0.1:3081/?token=... URL in a new Firefox window
# (a dedicated workspace; the test types into its own chat)
```

Preconditions: the profile has one `dsh-desktop-hyprland` bundle row (no old private 1.x row), the profile row is patched with `appAccess: "ask"` and `approval: "mutations"`, and the window is on a free workspace (so the panel and dialogs are not tiled into a corner).

1. **Panel**: open **Desktop / Escritorio** in the sidebar. Expect the **Live / En vivo** pill, **Pause desktop / Pausar escritorio**, a live preview with a monitor name and capture age, active window, input (`uinput`/`daemon`), screen, permissions notices and the footer with the plugin version. The full-screen capture (`grim -c -g "0x0 <w>x<h>"`) helps locate buttons if the window is tiled; the window capture alone may not reveal an offset.
2. **Pause/Resume**: click **Pause desktop** → pill **Paused / Pausado**, banner "Escritorio pausado" ("Desktop paused") saying the agent, bash and files keep working, last action `pause` (the panel shows it localized; `/state` history keeps `from panel`) and the history entry. `GET /dsh-desktop/state` (with the header token from `__DSH_DESKTOP__` in the page HTML) reports `paused: true, pausedBy: "panel"`. Click **Resume desktop** → live again; state `paused: false`; history `resume`. While paused, any tool action except `status` returns `PAUSED` and nothing reaches the page.
3. **Consent**: ask the agent to run `desktop` `screenshot` without a target. Expect a question card **Allow computer use to observe and control <app>?** with *Allow for this session*, *Always allow*, *Deny*, *Always deny*, the warning detail (which also says that closing, skipping or any other answer denies) and the pause note. Select an option and **Send / Enviar**; the tool runs, the image reaches the agent, and the panel history records `screenshot`. The card numbers the options 1–4: typing `1` (or `2`/`3`/`4`, or the option text) in the custom answer selects that option and is accepted. Any other typed answer, skipping or closing is denied: the tool returns `APP_DENIED: no valid answer was given for <app>; the request is denied.` and nothing is captured. With no active window (or an unresolved/ambiguous selector) the action must be denied before any prompt with `APP_APPROVAL_UNAVAILABLE`. Note: in DSH `0.3.0-rc.2` the consent question/options render in English even with the Spanish UI (`intent.display.es` is not rendered); the tool-approval prompt follows the UI language.
4. **Approval**: with `appAccess: "ask"` and `launch` not bare-allowlisted, ask the agent to run `desktop` `launch` with `command: "firefox --version"`. Expect the approval card (**Esperando aprobación**, "¿Permitir que el agente lance un programa fuera de la lista permitida?", the command) with **Rechazar / Permitir una vez**. Click **Permitir una vez**; the tool returns the launch confirmation (it does not return the command's output), and the agent reports it. Prompts for target actions also name the target in parentheses (`app firefox`, a title, a window id, or `ventana activa`). For `blender_exec` with `blenderExec: "ask"`, the script approval is a separate prompt after the Blender app consent. Note: the approval screenshot in the local evidence was captured before the Spanish subjunctive copy fix (it shows "lanzar"); the fixed copy ("lance") is verified by the unit tests.
5. **Restore**: close the test window, stop the second DSH instance (`SIGTERM`), and return to the working workspace. Do not leave the test instance running.

## 16. Reference run (2026-12-17)

A full live run on the maintainer's machine (Arch Linux, Hyprland 0.57.0, one monitor at scale 1, Firefox with the test page at the top-left of a 1228×1398 window, Blender 5.2.3 LTS, `wtype` 0.4, `ydotool`, DSH 0.3.0-rc.2) passed **141 live checks with 0 failures**:

- **83 scenario checks** with the shipped harness: hover; left click; double click (`detail` 1/2 + `dblclick`); right click (button 2, `contextmenu` prevented, no `click`); `space` image/screen/window on four grid targets; drag with the button held and released at the destination, no stuck buttons and a working click afterwards; scroll `dy=+1` (top 200→320), `dy=-1` (→200) and `dx=+2` (left 100→208); `type` with `hola -áñ 😀 中文` and the exact value; textarea with `línea1\nlínea2 😀`; `submit` (Enter without newline); `key` Return, `z` press/down/up, Tab and Escape (correct `KeyboardEvent.code`, focus moves input→textarea); hotkeys `ctrl+a`, `shift+F4`, `ctrl+alt+k`, `alt+shift+p`; focus to another app and back preserving the pointer; workspaces list/switch 4/foot/back 5; `CAPTURE_REQUIRED`, `CAPTURE_STALE` (no click) and capture consumption; `launch firefox about:blank`, `close` with focus restored, `WINDOW_NOT_FOUND` for a bogus id; Blender `launch`, `BLENDER_OK` with stdout, isolated-namespace check (console `get` sees no variables from the script), `BLENDER_ERROR` with traceback and attached capture, `restore_area` with the note, `close` → `CLOSE_FAILED` while the save dialog is open, *Don't Save* closes it and focus returns.
- **32 extra checks**: clipboard write/read/restore and the write result not echoing the text; `apps` inventory; `hold_ms` (mousedown→mouseup gap ~280 ms; 280 ms in the final run) and click after release; middle click (button 1, buttons 4/0, no primary click); `release_all` (keyup present, auto-repeat observed while held, typing works afterwards); `FOREGROUND_CHANGED` after an external focus change (no click reaches the page) and recovery with a fresh capture; out-of-bounds screen coordinates; missing selector (`TARGET_REQUIRED` for `focus`/`close`); workspace move of another window there and back with focus and pointer preserved.
- **26 HTTP route checks** against real capture, input, Hyprland and the real tool sharing one state: state/frame/control/permissions; token in the header only (no token/query/wrong → 403), state never echoes the token; frame is a real 800×450 JPEG, concurrent requests share one capture (single-flight), second request within the cache window returns identical bytes; pause/release/resume; `status` readable while paused, pointer action `PAUSED`, no click; history recorded; permission list/revoke/404/400/reset and persisted file cleared; 415/413.
- **DSH integration** on a second instance with the migrated profile: v2 host + client loaded with one activation; panel live/paused/resumed from the GUI (labels **Pausar escritorio** / **Reanudar escritorio**); state `pausedBy: "panel"`; real consent dialog (Allow for this session → screenshot delivered to the agent; invalid answer → `APP_DENIED`); real approval dialog (`firefox --version`, Permitir una vez → launch); history and last action updated. The real GUI captures were taken **before** the final label/copy fixes (they show "Detener agente", "from panel" and a lowercase app); the current labels and the numeric-answer/mixed-answer handling are covered by unit tests, the panel harness (275 checks) and the API routes.

After the first review round, all 141 checks and the panel harness (275) were re-run green. After the second round (approval hook returns tool codes for bad targets, strict containment edges and overlay caveat, `ENOENT` mapping, Blender short loader, daemon settle delay, mixed-answer denial, target-resolving `approval: all` prompts, panel contrast/hint/icon fixes), the full 141 live checks were re-run green again: 83/83 (Blender `BLENDER_OK` in 1.48–1.61 s), 32/32 (`hold_ms` gap 282 ms), 26/26; `npm test` 115/115; the E2E hover scenario parks the pointer on a neutral target first so a previous run cannot mask `mouseover`, and the test session keeps one persistent `ydotoold` daemon while running (a freshly spawned daemon gets a 150 ms settle delay in `src/input.js`). A third hygiene pass (image-space clamp to the last pixel, single module-level exit hook instead of one listener per input, `approval: all` validating arguments before asking, errno `EACCES` mapping, bidi stripping in prompt labels) re-ran green: `npm test` 115/115, 83/83 (Blender `BLENDER_OK` in 1.48–1.61 s), 32/32 (`hold_ms` gap 280 ms), 26/26, panel harness 275/275. A real containment probe was also run with `live.mjs`: full-screen capture of the E2E window at 1311..2539, `click {x:900,y:500,space:"screen"}` → `COORDINATES_OUTSIDE_TARGET` in 15 ms; the scripted 32-check extra only covers out-of-monitor bounds. The approval-dialog and real-GUI panel captures were taken **before** the final copy/label fixes and are marked as such; the current copy and labels are covered by unit tests, the panel harness and the API routes.

Not covered by this run: multi-monitor, fractional scaling/rotation, other keyboard layouts, non-Arch distributions, other Hyprland/Blender versions, apps that ignore virtual-keyboard input, delegated/subagent approval (`APP_APPROVAL_UNAVAILABLE`), concurrent sessions, a full DSH restart during an up- or downgrade, and a real E2E check of `COORDINATES_OUTSIDE_TARGET` (only unit + the manual probe above). The panel and dialogs were checked in a fresh DSH process; on an already-running instance, DSH `0.3.0-rc.2` may require a restart for a bundle change. Local evidence (screenshots, JSON results) stays outside the public repository.
