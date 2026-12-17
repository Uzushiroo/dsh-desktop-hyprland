# Privacy and data flows

`dsh-desktop-hyprland` is a local plugin. It has **no telemetry, no analytics, no update check and no network calls of its own**. Everything it observes or changes stays between the DSH Host on this machine, the system tools it runs, the model provider configured in DSH, and anyone who can access the DSH Web GUI. This file lists what is collected, where it goes, how long it lives and how to control it.

## What the plugin handles

| Data | When | Where it goes | Stored by the plugin? |
| --- | --- | --- | --- |
| Screen capture (focused monitor, or a window's screen rectangle), as JPEG | `screenshot`, `blender_exec` | Attached to the tool result → sent to the model provider configured in DSH; saved in DSH's attachment store (`attachments.saveImage`, content-addressed under `$DSH_HOME/attachments/`, managed by DSH) | No own copy. Per-session capture metadata (region, image size, app names, timestamps) lives in Host memory. |
| Panel preview frame (focused monitor, `frameWidth`), as JPEG | While the Live desktop panel is open and polling | Served from the Host to your browser via `GET /dsh-desktop/frame`; a `max(800, frameIntervalMs - 300)` ms in-memory cache | No (cached in Host memory, not on disk). |
| Window inventory: id, app class, title, PID, workspace, monitor, geometry, flags | `windows`, `apps`, `status`, `screenshot`, and internally for target resolution/consent | Tool result text → model provider; `active`/`capture` in `GET /state` → the panel | No (live query via `hyprctl`; last capture summary in memory). |
| Active window title/app/workspace/geometry | `status`, panel polling | Tool result → model; `GET /state` → panel | In memory (last action/history/capture summary). |
| Typed text (`type`), clipboard text (`clipboard write`), Blender script (`blender_exec`) | Those actions | Sent to the desktop/system; the tool arguments are part of the conversation and therefore in DSH's session log (subject to DSH settings). `clipboard write` replaces the user's clipboard. | The plugin's own history records only `text N chars`, `write N chars`, `script N chars`; the script body is **not** in the panel/history. |
| Clipboard content read (`clipboard read`) | `clipboard` read | Tool result → model provider | Not in the plugin history (recorded as `read`). |
| `blender_exec` stdout/stderr/traceback | `blender_exec` | Tool result text → model provider | No; the temporary result file is written under the system temp dir and removed in `finally`. |
| Action history: action, short summary (success) or error message (failure), ok flag, timestamp | Every `desktop` call | `GET /state` → panel; Host memory | No (last 12 entries in Host memory; lost on Host restart/reload). Summaries include lengths (`text N chars`, `write N chars`, `script N chars`), selectors (app/title/window id), the first 80 characters of a `launch` command, and the error message on failure. |
| App consent decisions: app key, display name, executable path (if readable), decision, scope, timestamp | When the user answers an app-consent prompt | `GET /state` → panel; persistent decisions in `$DSH_HOME/storages/dsh-desktop-permissions.json` (0600; the storage directory is created 0700 if missing) | Persistent file until forgotten/reset; session grants in memory. |
| Panel token (24 chars, random) | Plugin start | Injected into the Web index as `window.__DSH_DESKTOP__`; sent by the panel in the `x-dsh-desktop-token` header | Host memory only; not logged, not in `/state`, not on disk. |
| Configuration | Plugin start | `GET /state` config summary → panel | Read from the profile/bundle patch. |

"Tool result → model provider" means: DSH sends the tool result (including the attached image) to the model provider configured in your DSH profile, under that provider's terms and your DSH data settings. The plugin does not talk to any provider directly and cannot control what the provider retains. DSH keeps the conversation and attachments according to its own configuration.

## What the plugin does not collect

- No usage analytics, crash reporting, identifiers, telemetry or phone-home; no network socket is opened by the plugin itself.
- No files from your home/workspace are read, except:
  - `/proc/<pid>/exe` (readlink) for the executable path of a window's process, shown in the permissions list, when readable;
  - `package.json` next to the plugin (version string);
  - `$DSH_HOME/storages/dsh-desktop-permissions.json` (permissions);
  - the result file that Blender's Python writes under the temp dir for `blender_exec`;
  - anything a `blender_exec` script or an app you operate chooses to read/write — that is the script's behaviour, not the plugin reading your files.
- No keylogging of physical input. The plugin sends events; it does not read `/dev/input/event*`. (If you enable the `--group input` mode, your user gains read access to those devices — a system permission decision, not something the plugin uses.)
- No OCR, no accessibility tree, no browser history/cookies access.
- No hidden persistence: the only file the plugin writes is the permissions JSON (and temp files it removes). The udev rule/module-load file are written by `setup/setup-uinput.sh` only when you run it.

## Children and community files

- `test/e2e/` is a development harness. When you run `node test/e2e/server.mjs` it starts a local HTTP server and writes event logs (JSONL) to a path you choose under `test/e2e/` (ignored by `.gitignore`). It is not used by the plugin at runtime and never runs in CI. Do not run it with personal content on screen if you plan to share its output.
- `docs/demo/` contains neutral screenshots captured for the README; see `docs/demo/README.md` for the capture rules (no personal windows, titles, paths, tokens).
- `scripts/smoke.mjs` takes one real screenshot into memory and discards it; it writes nothing to disk and injects no input.

## Data on the machine that the plugin creates or relies on

| Path | Contents | Lifecycle | How to remove |
| --- | --- | --- | --- |
| `$DSH_HOME/storages/dsh-desktop-permissions.json` (fallback `~/.dsh/storages/...`) | `{version, apps:{key:{name, exe?, decision, updatedAt}}}` | Created when a persistent app decision is made; updated on revoke/reset | Panel **Forget** / **Ask again** / **Clear permissions**, or delete the file (session grants are memory-only). |
| DSH attachment store (`$DSH_HOME/attachments/...`) | Screenshots attached to tool results | Managed by DSH; the plugin never deletes them | Use DSH's own attachment/session cleanup; see DSH docs. |
| System temp dir: `dsh-desktop-blender-<pid>-<random>.json` and `.py` | `blender_exec` result (`ok`, stdout, stderr, traceback) and the wrapper that embeds the script; both mode 0600 | Created and removed inside one `blender_exec` call; the `.json` is born 0600 (`os.open(..., 0o600)` + `os.fchmod` + `os.fdopen`, no wider-mode window); a crash may leave them behind | Delete stale `dsh-desktop-blender-*.json`/`.py` files manually if one is left. |
| `$XDG_RUNTIME_DIR/dsh-desktop-ydotool.sock` (fallback: `$TMPDIR` or `/tmp` with the same file name when `XDG_RUNTIME_DIR` is unset) | Socket of the plugin's private `ydotoold` | Created on first pointer/keycode action by the owning plugin instance; removed on shutdown only when that instance owns the daemon (it never removes a socket it did not create) | `release_all` / plugin unload; a stale socket is replaced on the next start. |
| `/etc/udev/rules.d/99-dsh-desktop-uinput.rules`, `/etc/modules-load.d/dsh-desktop-uinput.conf` | udev access rule and module autoload (systemd) | Only if you run `setup/setup-uinput.sh` | `sudo ./setup/setup-uinput.sh --uninstall` |
| Host memory | Token, pause state, history (12), frame cache, per-session captures (32 sessions) | Until Host restart / plugin reload / eviction | Restart DSH or unload the plugin. |

## Third parties and external tools

- **Model provider** (configured in DSH): receives screenshots, window titles/app names/geometry, error messages, clipboard reads, Blender stdout/stderr, and the typed text/clipboard writes as part of the conversation. Its retention is governed by DSH's provider configuration and the provider's terms.
- **DSH** itself stores conversations and attachments under `$DSH_HOME`; consult DSH's privacy/retention docs for session logs, attachments and any remote sync configured in your profile.
- **System tools**: `hyprctl` asks Hyprland for window/monitor/workspace/cursor information; `grim` captures the screen; `ffmpeg` converts PNG to JPEG locally; `wtype` injects text/keys via the virtual-keyboard protocol; `ydotool`/`ydotoold` inject input through `/dev/uinput`; `wl-copy`/`wl-paste` access the Wayland clipboard. None of them is contacted over the network by the plugin.
- **Blender**: scripts run inside your Blender process with your user's privileges; they may read/write files and use the network. The plugin does not restrict or monitor that.
- **The Web GUI / browser**: the panel and preview are served to your browser by the DSH Host; anyone with authenticated access to the Web GUI (and the panel token for the plugin routes) can see the active window title, history, permissions and preview. Do not expose the Web GUI to untrusted networks.

## Your controls

- **Pause desktop** in the Live desktop panel pauses `desktop` actions and aborts the one in flight (the agent, bash and files keep working); the agent cannot resume. The control lives in the Desktop view; the chat has no pause control.
- **App permissions**: choose *Allow for this session* / *Always allow* / *Deny* / *Always deny*; review and **Forget**/**Ask again**/**Clear permissions** in the panel. Persistent decisions live in the file above; delete it to start clean.
- **Screenshots**: use `approval: all` or `appAccess: ask`; close or move sensitive windows (password managers, private chats, mail) out of the screen before letting the agent capture; prefer `screenshot` with a target window when possible (still a screen region: cover it if you need isolation).
- **Clipboard**: `clipboard` asks as the pseudo-app **Clipboard** in `appAccess: ask`; expect `write` to replace your clipboard; avoid `read` when the clipboard holds secrets.
- **Typing**: `type` puts the text in the conversation (and DSH session log) and sends it to the focused window. The plugin history only records the length; DSH may record the arguments.
- **Blender**: `blender_exec` requires app consent for Blender (`appAccess: ask`) and, by default, a script approval (`blenderExec: ask`); the prompt does not show the script body — read it in the conversation if it matters. The script runs as you.
- **No panel in a profile without Web**: if you do not mount the Web server, there is no preview, no panel and no pause control; the tool still works. The pause relies on Host memory; a Host restart resets it to live.
- **Attachments**: manage DSH's attachment/session store to delete old screenshots; the plugin will not do it.

## Notes on consent persistence

The permissions file is per `$DSH_HOME`; it may contain app names, executable paths and the user's decisions. It is written with mode 0600 (its directory is created with 0700 if it does not exist), atomically; if the file cannot be written the decision still applies to the current session and a warning is logged (persistence is best effort). The file is not synced or uploaded by the plugin. Treat it like any local config file.

## Changes

This document describes 2.0.0. If a future version adds data flows (for example skill registration, extra persistence or telemetry — the project has no plans for telemetry), they will be documented here and in the changelog before release.
