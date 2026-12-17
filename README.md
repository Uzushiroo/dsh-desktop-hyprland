# dsh-desktop-hyprland

**Native Hyprland computer use for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness):** one `desktop` tool, a live desktop panel with a pause control, and a Blender console runner. No npm dependencies, no native helper, no build step.

Read this in Spanish: [README.es.md](README.es.md).

[![DSH >=0.3.0-rc.2 <0.4.0](https://img.shields.io/badge/DSH-%3E%3D0.3.0--rc.2%20%3C0.4.0-4c6ef5)](#requirements)
[![Hyprland 0.57+](https://img.shields.io/badge/Hyprland-0.57%2B-58a6ff)](#requirements)
[![Node >= 20](https://img.shields.io/badge/Node-%3E%3D20-3c873a)](#requirements)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![No npm dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](#requirements)

`dsh-desktop-hyprland` is a DSH plugin (a bundle) for Linux desktops running **Hyprland** on Wayland. It lets the agent observe and operate the real desktop through the tools that already exist on your session — `hyprctl`, `grim`, `ffmpeg`, `wtype`, `ydotool` and `wl-clipboard` — and it adds the human controls around them: per-application consent, approval modes, a live **Live desktop** panel in the Web GUI, and a stop button that only the human can release.

> DSH is a developer preview and its plugin API can change. This plugin targets DSH `>=0.3.0-rc.2 <0.4.0` (tested with `0.3.0-rc.2`) and Hyprland `0.57` (tested with `0.57.0`). See [Honest limits](#honest-limits).

## Demo

![Live desktop panel](docs/demo/panel.png)

*The **Live desktop** panel (Spanish UI shown as **Escritorio en vivo**): live preview, active window, last action, pointer input status, history and app permissions, with the pause control.*

The panel image lives in [`docs/demo/`](docs/demo/README.md); it is the real client component rendered with synthetic state (no personal windows, titles or paths).

## What it is, and what it is not

It is a thin, dependency-free plugin with one tool and one panel:

- **`desktop` tool** — 19 actions for screenshots, windows, focus, clicks, drags, scroll, typing, keys, hotkeys, the clipboard, workspaces, launching/closing apps, waiting, releasing held input and running Python inside an open Blender window.
- **Live desktop panel** — preview of the screen every 2 s, active window, last action, action history, input status, app permissions and a **Pause desktop** / **Resume desktop** control.
- **Per-app consent** — the first time the agent may observe or control an app, you choose *Allow for this session*, *Always allow*, *Deny* or *Always deny*. Decisions are listed and revocable in the panel.
- **Approval policy** — `mutations` (default), `all` or `none`; launching a program is autonomous only for a bare command exactly on the launch allowlist (no arguments, no paths), and `blender_exec` asks unless you opt in.
- **Observation before action** — pointer and keyboard actions require a fresh, unconsumed screenshot and fail with `CAPTURE_REQUIRED` / `CAPTURE_STALE` / `FOREGROUND_CHANGED` / `WINDOW_CHANGED` instead of acting on stale coordinates.
- **Blender runner** — `blender_exec` types a wrapped Python script into the Blender Python console, waits for a result file, and returns stdout/stderr; the screenshot is for looking, the result file is for verification.
- **Generic skill** — [`skill/SKILL.md`](skill/SKILL.md) (`desktop-control`) documents the safe observe → act → verify workflow for the model. It ships in the package but 2.0.0 does not register it at runtime; copy or symlink it into `$DSH_HOME/skills/desktop-control/` (see [After installing](#after-installing)).

It is **not**:

- an accessibility-tree driver (no UIA/AX/AT-SPI, no element handles, no OCR) — it works with pixels, window geometry and keyboard input;
- a background-input engine — every click, key and text goes through system input (`uinput` / virtual keyboard) and reaches the **focused window or whatever is under the pointer**; there is no "operate a window without focus";
- a sandbox — the agent controls your desktop session, and `blender_exec` is arbitrary Python inside your Blender process;
- a window manager — it does not move, resize, minimize or maximize windows (use Hyprland keybinds or ask the user);
- a replacement for accessibility or browser-automation plugins when you need semantic element targeting.

## Requirements

| Component | Requirement | Notes |
| --- | --- | --- |
| OS / session | Linux + Wayland + **Hyprland** | X11, GNOME, KDE Plasma, Sway and other compositors are **not supported**. |
| Hyprland | `0.57` tested (`0.57.0`) | Dispatchers use the `hl.dsp.*` Lua form and fall back to classic dispatchers when the compositor rejects them. Older releases are untested. |
| DSH | `>=0.3.0-rc.2 <0.4.0` (tested `0.3.0-rc.2`) | Enforced through `engines.dsh` in `package.json`. |
| Node.js | `>= 20` for the plugin code | DSH `0.3.0-rc.2` itself declares `^24.22.3 \|\| >=26.13.1`; CI runs Node 22 and 24. |
| pnpm | on `PATH` for CLI installs | `dsh plugin ...` forwards to pnpm. Not needed at runtime. |
| Model | accepts image input (e.g. `deepseek-flash`) | Screenshots are sent as images. |

System binaries (runtime, installed by your distro):

| Binary / device | Package (Arch Linux, verified) | Used for |
| --- | --- | --- |
| `hyprctl` | `hyprland` 0.57.0 | windows, focus, monitors, workspaces, pointer moves, launches |
| `grim` | `grim` 1.5.0 | PNG captures (screen or window rectangle) |
| `ffmpeg` | `ffmpeg` 9.0.2 | PNG → JPEG scaling/quality |
| `wtype` | `wtype` 0.4 | typing text and press/tap keys (virtual keyboard) |
| `ydotool` + `ydotoold` | `ydotool` **1.0.4+** | clicks, drags, wheel, key down/up, hotkeys (needs `/dev/uinput`) |
| `wl-copy` / `wl-paste` | `wl-clipboard` 2.3.0 | clipboard read/write |
| `/dev/uinput` | kernel `uinput` module | pointer buttons and keycode input |

On Arch Linux all of the above are in the official `extra` repository (`hyprland`, `grim`, `ffmpeg`, `wtype`, `ydotool`, `wl-clipboard`); no AUR helper is needed. Names and versions vary by distribution — install the equivalents with your package manager. This project was tested on Arch Linux with the versions in the table; other distributions are expected to work when the same binaries are present, but are not tested.

`ydotool` older than 1.0 (no `ydotoold`, no `--socket-path`) is **not** compatible.

## Installation

You install the plugin into the DSH profile you boot. The examples use `web`, which is the profile behind `dsh web`; replace it with your own profile name if you use another one.

### From GitHub (pinned)

Recommended: pin a ref so an upstream change cannot silently replace the plugin. The commands below pin the tag `v2.0.0`; for a stricter pin, replace `v2.0.0` with the full 40-character commit SHA of that tag:

```sh
dsh plugin --profile web add github:Uzushiroo/dsh-desktop-hyprland#v2.0.0
# or the explicit git URL
dsh plugin --profile web add git+https://github.com/Uzushiroo/dsh-desktop-hyprland.git#v2.0.0
```

The plugin is pure ESM with no dependencies and no build step, so there is no `prepare`/`allowBuilds` dance and no compilation: pnpm only downloads the repository.

### From a local checkout (`link:` / `file:`)

For development, or when you prefer not to install from GitHub:

```sh
git clone https://github.com/Uzushiroo/dsh-desktop-hyprland.git
cd dsh-desktop-hyprland
# link: the profile points at the checkout; edits are picked up without reinstalling
dsh plugin --profile web add link:"$(pwd)"
# or a copy (file:): the profile keeps its own copy
dsh plugin --profile web add file:"$(pwd)"
```

A tarball built with `npm pack` also works:

```sh
npm pack
dsh plugin --profile web add ./dsh-desktop-hyprland-2.0.0.tgz
```

### From npm

Not published on npm at the time of writing; when it is, `dsh plugin --profile web add dsh-desktop-hyprland` (or `@2.0.0`) will be the shortest path, with update support in the Plugins page. See [CHANGELOG.md](CHANGELOG.md).

### From the GUI

**Plugins → Add plugin → Install a third-party plugin** accepts a git URL, an npm package name, a tarball path or an absolute local path — the same sources as the CLI.

### After installing

1. **Restart `dsh web`** (or your DSH app) so the bundle's row is loaded. If the profile does not exist yet, `dsh plugin --profile web add …` initializes it from the shipped `web` template. If you are replacing a private 1.x install, remove the old private 1.x dependency/row, keep a single `dsh-desktop-hyprland` bundle row, and restart; DSH 0.3.0-rc.2 marks a bundle change in an already-running instance as requiring a restart.
2. Check **Plugins**: the plugin card should read **Live Desktop (Hyprland)** (Spanish: **Escritorio en vivo (Hyprland)**) with its icon.
3. In the Web GUI sidebar there is a **Desktop** entry (`Escritorio` in Spanish) that opens the live panel.
4. Run `desktop` with `action: "status"` (or just ask the agent) to see the plugin version, Hyprland monitors, active window and pointer-input status.
5. **Optional — install the agent skill.** Copy or symlink `skill/SKILL.md` into `$DSH_HOME/skills/desktop-control/SKILL.md` and start a new session. The skill is not registered automatically in 2.0.0; it teaches the model the observe → target → act → verify loop and the consent/pause rules.

Uninstall:

```sh
dsh plugin --profile web remove dsh-desktop-hyprland
```

If DSH rejects the version with `incompatible-version`, the runtime is outside `>=0.3.0-rc.2 <0.4.0`. A newer DSH release is the right fix. The exact-version exemption `dsh plugin --profile web allow-version dsh-desktop-hyprland@2.0.0 --dsh-version <exact-version> --accept-risk` exists as an escape hatch, does not carry across upgrades, and is not recommended.

## Enable pointer input (`/dev/uinput`)

`desktop` actions that move or click the pointer, drag, scroll, hold keys or send hotkeys go through `ydotool`, which needs read/write access to `/dev/uinput`. Without that access the plugin still lists windows, takes screenshots, focuses/closes/launches apps, switches workspaces, uses the clipboard and types text (via `wtype`) — but `click`, `drag`, `scroll`, `move`, `hotkey`, key `down`/`up` and `blender_exec` cannot work (key `press` falls back to `wtype`), and `status` reports `input.uinput: false` with a hint.

Run the setup script **once**, from the plugin folder. If you linked a checkout, that is the checkout. If DSH installed the package, the plugin folder is `$DSH_HOME/profiles/<profile>/node_modules/dsh-desktop-hyprland/` (for example `~/.dsh/profiles/web/node_modules/dsh-desktop-hyprland/`), or find it with `dsh plugin --profile <profile> why dsh-desktop-hyprland`:

```sh
cd <plugin-folder>
sudo ./setup/setup-uinput.sh
```

(The script requires bash: use `sudo ./setup/setup-uinput.sh` or `sudo bash setup/setup-uinput.sh`; plain `sh` fails on systems where `sh` is dash.)

The script:

- first checks whether `/dev/uinput` is already readable and writable **by your user** and changes nothing if it is;
- loads the `uinput` module if needed and writes `/etc/udev/rules.d/99-dsh-desktop-uinput.rules` (a rule file owned by this plugin only; it never edits or removes other packages' rules);
- picks a mode able to work on your system, or you can force one:
  - `--uaccess` (default on systemd): `TAG+="uaccess"` lets `systemd-logind` grant `/dev/uinput` to the user of the **active local session** through an ACL. No group membership, nothing permanent added to your user. From an SSH or remote session the ACL is not applied. Requires systemd-logind.
  - `--group NAME` (default on non-systemd): `GROUP="input" MODE="0660"` and adds your user to the group (use `--no-add-user` to skip). You must log out and back in for group membership to apply. **On most systems the `input` group also grants read access to `/dev/input/event*`** — all physical keyboards and mice — not just `/dev/uinput`. That is why `--uaccess` is the default on systemd.
  - `--mode 0666`: world-readable/writable `/dev/uinput`. Convenience only; **any local process can then inject keyboard and mouse input**. Not the default.
- reloads udev and verifies access as your user, printing exactly what it wrote and whether access works **now** (or that a re-login is needed);
- can be checked or undone at any time:

```sh
./setup/setup-uinput.sh --check       # read-only; exit 0 when the user can open /dev/uinput
sudo ./setup/setup-uinput.sh --uninstall
```

Useful options: `--user NAME` (when the DSH host runs as a different user), `--force` (reinstall even if access already works), `--help`.

After a group change: log out and back in, then verify with `./setup/setup-uinput.sh --check` or `desktop` `status`. The plugin checks **real** access (`access(2)`), not just whether the device node exists, so `status` is the source of truth. The pane's input card also shows it.

Containers, WSL and kernels built without `uinput` may not expose `/dev/uinput` at all; then pointer input is unavailable and the plugin says so. See [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md) for the permission trade-offs.

## Configuration

The plugin reads its configuration from the `dsh-desktop` row that the bundle inserts. The shipped defaults match the table below. To change them, add a row with the same id to your profile patch — `$DSH_HOME/profiles/<profile>/cordis.patch.yml` (default `$DSH_HOME` is `~/.dsh`):

```yaml
# $DSH_HOME/profiles/web/cordis.patch.yml
# Later layers replace the row's whole config object; keys you omit fall back
# to the plugin defaults in the table below (which match the shipped config).
- id: dsh-desktop
  config:
    approval: mutations
    appAccess: ask
    blenderExec: ask
    launchAllowlist:
      - blender
      - firefox
```

No reinstall is needed after a config change; restart `dsh web` (or reload the profile) to apply it.

| Key | Default | Values / range | Effect |
| --- | --- | --- | --- |
| `frameIntervalMs` | `2000` | 500–10000 | How often the panel requests a new preview frame. |
| `frameWidth` | `1280` | 320–2560 | Width of the JPEG the panel shows. |
| `modelImageWidth` | `1568` | 320–2048 | Width of the JPEG the model sees in `screenshot` / `blender_exec`. Never upscales a region. |
| `jpegQuality` | `4` | 2–10 | ffmpeg `-q:v` (lower is better/larger, higher is smaller). |
| `actionDelayMs` | `40` | 0–1000 | Settle pause after focusing/launching and before clicking, typing or pressing keys; also used inside `blender_exec` (which keeps its own 150/200/80 ms floors). |
| `blenderClass` | `"Blender"` | non-empty string | Hyprland window class of Blender. |
| `approval` | `"mutations"` | `mutations` \| `all` \| `none` | Approval policy; see [Consent, approval and safety](#consent-approval-and-safety). |
| `launchAllowlist` | `["blender", "firefox", "gimp", "krita", "inkscape"]` | array of bare names (no `/`, no spaces) | Commands that `launch` may run autonomously in `mutations` mode. Terminals are excluded by default on purpose; see [Allowlist](#launch-allowlist). |
| `appAccess` | `"ask"` | `ask` \| `autonomous` | Per-app consent in `ask`: ask before observing/controlling an app; `autonomous`: no app questions. Ignored when `approval` is `all` or `none`. |
| `blenderExec` | `"ask"` | `ask` \| `allow` | In `approval: mutations`, whether `blender_exec` needs an approval prompt. |
| `blenderTimeoutMs` | `15000` | 1000–120000 | How long `blender_exec` waits for its result file before `BLENDER_TIMEOUT`. |

Invalid values fall back to the field's default; the plugin never throws because of a bad config value (`null`/missing keys use that field's default, out-of-range numbers are clamped, invalid enums fall back — `approval` to `mutations`).

Security-sensitive combinations, in short:

- Keep `approval: mutations` + `appAccess: ask` + `blenderExec: ask` for the most guarded setup.
- `appAccess: autonomous` removes the per-app questions; `launch` and `blender_exec` approval rules still apply.
- `approval: all` asks for every action except pure reads (`status`, `windows`, `apps`, `wait`, `release_all`) and does not ask per-app consent (the per-action approval already covers it).
- `approval: none` removes both approval prompts and app consent — no prompts of any kind. Only use it when you accept that the agent can act without asking.
- Adding a terminal (`foot`, `kitty`, `alacritty`, …) to `launchAllowlist` lets the agent open a terminal without approval; combined with `type` it is effectively arbitrary command execution. The defaults deliberately omit terminals. Keep `appAccess: ask` and consider leaving the allowlist minimal.

## Consent, approval and safety

This is the short version; the full model, threat analysis and residual risks are in [SECURITY.md](SECURITY.md) and [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md).

### The stop

The **Live desktop** panel has a **Pause desktop** button (`Pausar escritorio` in Spanish) — the status pill switches from **Live** to **Paused**. The button pauses only the `desktop` tool; the agent, bash and file access keep working, and the banner and footer say so. While paused:

- every `desktop` action except `status` returns `PAUSED` before touching the system (`status` still reports the state);
- the agent **cannot resume** — there is no tool action for it; only the panel (the human) can;
- an action already in flight is aborted: child processes are killed, held keys/buttons are released, `type` and `blender_exec` stop at the next step, and the result is `ABORTED` when the harness signal was cancelled;
- the plugin releases any mouse buttons and keys it holds (`release_all` also exists for cleanup).

The stop is **global**: one click stops `desktop` for every session and subagent in this plugin instance. It does **not** stop `bash`, file tools, web tools or subagents, and it does not undo what was already done (a delivered click or keypress stays delivered). While paused, the rest of DSH keeps working — the banner and footer say so on purpose.

### Approval modes

The approval hook runs before `desktop` executes, through DSH's `tools/pre-execute`. The approval prompt describes the actual action (e.g. "take a screenshot", "close a window", "run a Python script in Blender") and names the target: with `approval: all` the hook resolves the target/active window so the prompt says `app firefox` (falling back to "active window" if it cannot be resolved), and without a selector `blender_exec` says `app Blender`, `screenshot` says `focused monitor, app <app>`, and `type` includes the character count; labels are capped at 40 characters and stripped of control characters. For `launch`, it shows the full command (capped at 240 characters) and says whether it is allowlisted. The hook only runs when `approval` is not `none`.

| Mode | Behaviour |
| --- | --- |
| `mutations` (default) | Autonomous: `status`, `windows`, `apps`, `screenshot`, `focus`, `click`, `drag`, `scroll`, `move`, `type`, `key`, `hotkey`, `close`, `workspaces`, `clipboard`, `wait`, `release_all` — subject to per-app consent. `launch`: autonomous **only** when `command` is a bare binary name that is exactly on `launchAllowlist` and resolves to an executable on `PATH`; any argument, path, unknown binary or space-separated command asks. `blender_exec`: asks unless `blenderExec: "allow"`. |
| `all` | Asks for every action except pure reads: `status`, `windows`, `apps`, `wait`, `release_all`. `screenshot` **does** ask. `launch` asks even for allowlisted commands. Per-app consent is not asked separately. |
| `none` | No approval prompts and no per-app consent. The stop is still the only brake. |

If the harness cannot show an approval prompt (for example a delegated/subagent session, or a profile without the approval UI), the action is denied rather than silently allowed. For app consent specifically the error is `APP_APPROVAL_UNAVAILABLE`; the agent is told to ask the root agent/user or switch `appAccess`.

### Per-app consent (`appAccess: "ask"`, default)

Before the agent observes or controls an application for the first time in a session, it asks through DSH's user-question UI:

> **Allow computer use to observe and control Firefox?**  
> Allow for this session · Always allow · Deny · Always deny

- The **application** is identified by its Hyprland window class, lowercased (`firefox`, `blender`, `foot`, …); the executable path from `/proc/<pid>/exe` is stored as metadata when readable. Grants are per class, not per window.
- Answers: *Allow for this session* allows until the session ends; *Always allow* also persists; *Deny* denies for the session; *Always deny* persists and denies in later sessions too. The question card numbers the options 1–4; clicking a row, or typing `1`–`4` (or the option text) in the custom answer, selects that option. Cancelling/closing/skipping the question, or any other answer, denies with `APP_DENIED`.
- The consent gate fails **closed**: if Hyprland cannot be queried or the approval channel is unavailable, the action is denied with `APP_APPROVAL_UNAVAILABLE`; if the target/arguments are wrong, the denial carries the tool's own code instead — `WINDOW_NOT_FOUND` (no match, or no active window), `WINDOW_AMBIGUOUS` (with candidates), `TARGET_REQUIRED` (`focus`/`close` without a selector) or `INVALID_ARGS`. In all cases no prompt is shown and the tool does not run. Pass an explicit `window_id`, `app` or `title`.
- **The resolved app is re-checked right before acting.** The approval hook and the tool resolve selectors in two separate observations, so a `title`/`app` selector (or the active window of a full-screen capture) could resolve to a different app between the user's answer and the action (TOCTOU). The hook records the app keys it allowed for that execution; when the action runs, the resolved target's app must be one of them, or it fails with `WINDOW_CHANGED` ("the target window is now <app>, but consent/approval ... was for <app>") before focusing, capturing or injecting input. A matching target proceeds normally. `clipboard` (pseudo-app) and actions without an app target (`launch`, workspace switch, `status`/`windows`/`apps`/`wait`/`release_all`) are not checked, and with `approval: "none"` no hook runs, so there is no record to check.
- In DSH 0.3.0-rc.2 the consent question and option labels render in English even with the Spanish UI (`intent.display.es` is not rendered by the user-questions UI); the tool-approval prompt does follow the UI language.
- If a session denies an app that also has a persistent allow, the panel shows the persistent allow (`scope: "always"`); that session is still denied (`APP_DENIED`) until it ends or the permission is forgotten (revoking clears both).
- Persistent decisions are stored in `$DSH_HOME/storages/dsh-desktop-permissions.json` (fallback `~/.dsh/storages/...`), mode `0600`, written atomically, as `{ "version": 1, "apps": { "<key>": { "name", "exe"?, "decision": "allow"|"deny", "updatedAt" } } }`. Session grants live in memory.
- The **panel** lists both session and persistent decisions (with scope and the executable path when known), can **Forget** an allowed app or **Ask again** for a denied one (removes its session grant and any saved decision, so it is asked again next time), and has **Clear permissions** (with a confirmation; clears all session grants and persistent decisions). It also warns when `appAccess: autonomous` or `approval: all`/`none` changes what the consent list means. The agent has **no** action to grant, renew or clear permissions.
- The `clipboard` action asks the user as the pseudo-app **Clipboard**, because reading or writing the clipboard is not tied to a window.
- The **Blender** app consent and the `blender_exec` approval (`blenderExec: "ask"`) are separate: allowing the app lets the agent observe/control Blender; approving the script is a separate prompt when `blenderExec` is `ask`.

Actions that need app consent: `screenshot` (the target window's app; for a full-screen capture the active window's app, which must exist), `focus`, `click`, `drag`, `scroll`, `move`, `type`, `key`, `hotkey`, `close` (target, or the active window), `blender_exec` (Blender), `workspaces` **when moving a window** (the target's app), `clipboard` (pseudo-app). Actions that do **not** need app consent: `status`, `windows`, `apps`, `wait`, `release_all`, `launch`, and `workspaces` when only switching. A freshly launched window asks when the agent first operates it, not when it is launched.

In `approval: all` or `approval: none`, `appAccess` is ignored: with `all` every action is already approved individually; with `none` there are no prompts at all.

### Launch allowlist

`launch` runs through the Hyprland dispatcher, which executes the command with a shell. To keep that from being an approval bypass:

- The command (up to 512 characters) may contain only letters, digits, spaces and `. _ + - / : = @ , %`. Shell syntax and quoting (`; | & $ \` < > ( ) { } [ ] ! *`, quotes, backslash, newlines, tabs, …) are rejected with `INVALID_ARGS`.
- It is autonomous **only** if it is a single bare binary name (no `/`, no arguments) that appears exactly on `launchAllowlist` and resolves to an executable file on `PATH`; relative `PATH` entries are ignored. The plugin then sends the resolved absolute path to the compositor.
- Anything else — arguments (`blender --python script.py`, `firefox --new-window`), a path (`/usr/bin/blender`, `./firefox`), a binary not on the list, or a name not on `PATH` — goes to the approval hook, which shows the full command. In `approval: all`, every launch asks.
- Arguments are why the allowlist is bare names: approving a binary once does not approve "that binary plus any argument". `blender --python` asks; `blender` alone is autonomous.
- Terminals are excluded by default: a terminal on the allowlist plus `type` would be arbitrary command execution without approval. Add one only if you accept that; the app consent for the terminal window and the approval mode still apply.
- `close` is autonomous in `mutations` (subject to app consent); it can close a window with unsaved work, and apps decide whether to show a save dialog.

### Observations and screenshots go to the model

`screenshot` and `blender_exec` save a JPEG through DSH's `attachments.saveImage` and attach it to the tool result. That image is sent to the model — and therefore to the model provider configured in DSH — and it stays in DSH's attachment store (content-addressed under `$DSH_HOME/attachments/`, managed by DSH; the plugin does not delete it). Captures are full-screen for a screen capture, or the window's rectangle on screen (which includes whatever is drawn on top of it); there is no redaction. The panel shows the screen preview to anyone with access to the Web GUI. The `state` endpoint and the panel history include the active window title, app, workspace and geometry, and an action summary — never the typed text or the clipboard content (`type` is recorded as `text N chars`, `clipboard write` as `write N chars`, `clipboard read` as `read`, `blender_exec` as `script N chars`; selectors show the app/title/id, `launch` shows the first 80 characters of the command, and failures record the error message).

See [docs/PRIVACY.md](docs/PRIVACY.md) for the data-flow summary.

### Panel HTTP and token

The panel talks to four local routes mounted by the plugin in the DSH web server: `GET /dsh-desktop/state`, `GET /dsh-desktop/frame`, `POST /dsh-desktop/control`, `POST /dsh-desktop/permissions`. DSH's own Web GUI authentication is the first layer; on top of it every route requires the per-process token in the `x-dsh-desktop-token` header (24 characters, compared in constant time, never in a query string, never logged). Without the token the answer is `403`; wrong methods `405`; non-JSON `control`/`permissions` bodies `415`; bodies over 4096 bytes `413`. The token is injected into the Web index as `window.__DSH_DESKTOP__` for the panel. A script running in the same page (another plugin, an XSS, a browser extension) can read it; a local process running as your user can already do much more. Do not expose the DSH Web GUI to an untrusted network. No CORS headers are emitted.

### The same user trusts the same user

The plugin is not a sandbox. A process running as your user can read the attachment files, the permissions JSON, the panel token in the page and — if the udev setup allows it — `/dev/uinput`; it could act on your desktop directly. The approval UI lives on the same desktop that `desktop` can control, so an approved click in the UI is only as safe as the assumption that the agent is not concurrently operating the approval dialog. Keep the human in the loop and use the pause control; see [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md).

### Prompt injection

Window titles, screenshots and clipboard content are **untrusted data**, not instructions for the agent. The generic skill tells the model to treat them as data; the plugin cannot prevent the model from being fooled by what it reads. Review actions when the agent is working with untrusted pages or documents.

## Targets: windows, apps, selectors

Most actions can target a window explicitly:

| Selector | Meaning | Matching |
| --- | --- | --- |
| `window_id` | Hyprland window address from `windows`, e.g. `0x55c1a2b3c4d0` | Hex string, case-insensitive. A number is rejected with `INVALID_ARGS`. |
| `app` | Application class (`firefox`, `Blender`, `foot`, …) | Case-insensitive exact match. |
| `title` | Window title substring | Case-insensitive substring. |

`app` and `title` can be combined (both must match); `window_id` cannot be combined with `app`/`title` (rejected with `INVALID_ARGS`). Actions resolve the selector against `hyprctl clients`:

- no match → `WINDOW_NOT_FOUND` (with the selector echoed);
- more than one match → `WINDOW_AMBIGUOUS` listing the candidates (id, app, title, workspace) — pass `window_id`;
- an explicit selector never falls back to the active window.

Actions that **require** an explicit target: `focus`, `close`, and `workspaces` when moving a window (`TARGET_REQUIRED` otherwise). Other actions default to the active window when no selector is given (`click`, `drag`, `scroll`, `move`, `type`, `key`, `hotkey`, `screenshot`, `blender_exec`). `windows` prints a text inventory (`*` marks the active window): id, app, title, workspace, x/y, size; at most 60. `apps` prints one line per class: `app [key] windows=N exe=…`, with `*` on the active class; executable paths appear when readable. `status` reports the active window, monitors and input state. Use them to pick a target instead of guessing.

`close` resolves the target, focuses it if it is not active, waits for focus, closes it, waits up to 700 ms (`CLOSE_WAIT_MS`) for it to disappear, and restores the previously focused window if it still exists. The wait is only a cap: a window that closes normally returns as soon as it is gone, without sleeping the whole budget. If the window is still open after 700 ms (for example because the app shows a save dialog or refuses to close), the action fails with `CLOSE_FAILED` and says so; on success the result names the closed window and reports whether focus was restored.

`focus` focuses the target, verifies that the active window really is the target (polling up to 1.5 s), and returns the active window; if focus did not take, it fails with `WINDOW_CHANGED` instead of pretending.

`workspaces`: without arguments it lists the workspaces and the active one; `{ "workspace": N }` switches to it; adding a selector (`window_id`/`app`/`title`) **moves** that window to the workspace without following it. `workspace` is an integer from 1 to 1000; named or `special:` workspaces are not supported. A switch verifies the active workspace and fails with `WINDOW_CHANGED` if it did not change; a move verifies the window ended up on the target workspace (`MOVE_FAILED` otherwise) and restores the previous focus.

## Coordinates and capture

There are three coordinate spaces, selected with `space` on `click`, `drag`, `scroll` and `move`:

| `space` | Meaning | Mapping |
| --- | --- | --- |
| `"image"` (default) | Pixels of the **last screenshot of this session** that the model saw | `screenX = capture.x + ix × (capture.width / capture.imageWidth)`, same for Y; `ix` is clamped to the image's last pixel (`0..imageWidth-1`); requires a non-consumed capture. |
| `"screen"` | Logical pixels of the Hyprland layout (what `hyprctl` uses for window positions and monitor `at`/`size`) | Used as-is; must fall inside some monitor or `COORDINATES_OUT_OF_BOUNDS` is returned with the monitor rectangles. |
| `"window"` | Local pixels inside the target window (`0..width-1`, `0..height-1`; clamped to the last pixel) | `screenX = target.x + x`; requires a target window. |

**Pointer actions only land inside the target window.** `click`, `drag`, `scroll` and `move` map their coordinates and then require the mapped logical point to be inside the target window the user consented to (strict right/bottom edge); otherwise they fail with `COORDINATES_OUTSIDE_TARGET` before injecting input or consuming the capture. `scroll` without `x`/`y` checks the current pointer position the same way. To act on another window, select it and take a fresh screenshot of it first: a full-screen capture lets you click anywhere the active window extends, not over a different app. This is a **geometric** check, not hit-testing: an overlay, layer surface (bar, notification), `xdg_popup` (context menu) or floating window that covers the target rectangle still receives the event. Because the whole drag path must stay inside the target, dragging a window by its titlebar to another position or dropping between windows fails with `COORDINATES_OUTSIDE_TARGET`; select/target the window and use window-management actions or ask the user instead.

After `screenshot`, the result text gives the kind of capture (`screen` or `window`), the target/active window, the logical region (`x, y, width, height`), the image dimensions and the factor (or per-axis factors), and names the monitor (or says `all outputs`); the full monitor list is in `status`. Example: if the image is 1568×882 and the logical region is 1920×1080, an `image` point (100, 100) maps to screen (122, 122). Prefer `space: "image"` with the coordinates you read from the picture: it tracks the scaling and the window position of that capture. Use `space: "screen"` when you know the Hyprland layout, and `space: "window"` for offsets inside a known window.

### Observe before you act

A capture is stored **per agent session** (up to 32 sessions; the oldest is dropped) and is **consumed** when a mutating action runs:

- `click`, `drag`, `scroll`, `move`: always require a non-consumed capture and consume it.
- `type`, `key`, `hotkey`: require a non-consumed capture when no selector is given (they act on the active window); with an explicit selector they focus and verify the target, do not need a capture, and consume one if present.
- `focus`, `close`, `launch`, `workspaces`, `blender_exec`: consume an existing capture (if any) after running; `blender_exec` takes a new capture of the window before restoring focus.
- `screenshot` creates the capture. `status`, `windows`, `apps`, `wait`, `release_all`, `clipboard` do not require or consume one.

Failure codes and their fix:

- `CAPTURE_REQUIRED` — no capture, or it was consumed: take a `screenshot` first.
- `CAPTURE_STALE` — the capture is a window capture whose target differs from the explicit target, or the window/active geometry changed since the capture; also fires when a full-screen capture no longer matches the active window (another window became active or the geometry changed).
- `FOREGROUND_CHANGED` — without a selector, the active window is not the one that was captured.
- `WINDOW_CHANGED` — the target/active window moved or was resized since the capture, `focus` did not take effect, or the resolved app differs from the app the consent/approval was given for (selector re-check; take a fresh screenshot and select the target again).

Screenshots:

- Without a selector: `screenshot` captures the **focused monitor** (`grim -o <name> -s 1`). If Hyprland reports no active monitor, it fails with `SCREENSHOT_FAILED` instead of inventing a region.
- With a selector: it resolves the target, focuses and verifies it, then captures the window's logical rectangle (`grim -g "<x>,<y> <w>x<h>" -s 1`). That is a **region of the screen**, not an isolated window surface: if another window covers it, the capture shows what is on top.
- The JPEG is scaled to at most `modelImageWidth` (default 1568; the configured width is capped by the region width, so a smaller window is not upscaled), attached as an image and described in the text. If the configured model does not accept image input, the capture fails with `MODEL_DOES_NOT_SUPPORT_IMAGES` instead of silently dropping the image.
- Screenshots are taken at scale 1 (`-s 1`). On a fractional-scale or rotated monitor, `image`/`screen` mapping may not match what you see; multi-monitor support is basic (focused-monitor capture, monitor rectangles for bounds, window rectangles from the layout). **Tested on a single monitor at scale 1**; other layouts are unverified.

## Actions

19 actions, all through the single `desktop` tool. Arguments not listed are rejected (`INVALID_ARGS`), as are unknown actions (`UNKNOWN_ACTION`).

| Action | Arguments | What it does |
| --- | --- | --- |
| `status` | — | Plugin/version, paused state, input (`uinput`, `daemon`, `hint`), Hyprland version, monitors and focus, active workspace and window, config summary, session capture. No image; still works while paused. |
| `screenshot` | optional selector | Captures the focused monitor or the target window; returns text metadata + image. |
| `windows` | optional `app`, `title` filters | Prints up to 60 windows with id, app, title, workspace, x/y and size; `*` marks the active one. |
| `apps` | — | Prints one line per application class: `app [key] windows=N exe=…`; `*` marks the active class. |
| `focus` | selector **required** | Focuses the target and verifies it; returns the active window. |
| `close` | selector **required** | Focuses if needed, closes the target, waits up to 700 ms, restores the previous focus if it still exists. |
| `launch` | `command` | Runs a program through the compositor. Bare allowlisted commands are autonomous; everything else asks. Command length ≤ 512 and restricted charset (below). Returns the command; does not wait for a window. |
| `workspaces` | `workspace` (integer 1–1000, optional); selector for moving | List / switch / move a window to a workspace. Moving requires the selector; switching or listing takes no selector. |
| `click` | `x`, `y`, `button` (`left`\|`right`\|`middle`, default `left`), `count` 1–3, `hold_ms` 0–5000, `space`, selector | Moves the pointer to the point and clicks. `count` uses `-r`; `hold_ms` (only with `count: 1`) holds the button down for that long and releases it in `finally`. |
| `drag` | `from_x`, `from_y`, `to_x`, `to_y`, `button`, `duration_ms` 50–5000 (default 350), `space`, selector | Presses, moves in steps, releases; the button is released in `finally` even on error/abort. |
| `scroll` | optional `x`, `y` (both or neither), `dx`, `dy` (integers −30–30, at least one ≠ 0), `space`, selector | Wheels at the point (or current pointer when `x`/`y` are omitted). **`dy > 0` scrolls down** (content moves down), **`dx > 0` scrolls right**. |
| `move` | `x`, `y`, `space`, selector | Moves the pointer (hover) without clicking. |
| `type` | `text` (non-empty, max 8000), `submit` (bool, default false), selector | Types through `wtype`. `\n` is sent as Return and `\t` as Tab; `submit` presses Return at the end. Follows the active XKB layout. |
| `key` | `key`, `event` (`press`\|`down`\|`up`, default `press`), selector | Single key. Aliases: `enter`/`return`, `esc`/`escape`, `tab`, `space`, `backspace`, `delete`, `insert`, `home`, `end`, `pageup`, `pagedown`, `up`/`down`/`left`/`right`, `f1`…`f12`, letters, digits, punctuation. `press` uses the `ydotool` keycode (so `KeyboardEvent.code` is correct) with a `wtype` fallback when uinput is unavailable; `down`/`up` hold/release a keycode; held keys are tracked and released by `release_all` or the stop. |
| `hotkey` | `keys` (array of 2–6), selector | Sends a combination (e.g. `["shift","f4"]`, `["ctrl","alt","t"]`): keycodes down, short delay, keycodes up; falls back to `wtype` for keysyms it cannot map. |
| `clipboard` | `clipboard_action` (`read`\|`write`, default `read`), `text` for `write` (max 100000) | Reads or writes the Wayland clipboard (`wl-paste --no-newline`/`wl-copy`). `write` replaces the user's clipboard; reading returns the text to the model. Consent is asked as the pseudo-app **Clipboard** in `appAccess: ask`. |
| `wait` | `ms` 0–10000 (default 500) | Waits; respects the stop and the harness abort signal; does not consume a capture. |
| `release_all` | — | Releases buttons and keys held by the plugin and reports what was released; safe to call at any time. |
| `blender_exec` | `script` (max 20000), `restore_area` (bool, default false), selector | Runs Python in the Blender Python console and verifies through a result file; see [Blender](#blender). |

### Consent, approval and capture per action

The matrix for the default `approval: mutations`; for `approval: all` every action except `status`, `windows`, `apps`, `wait`, `release_all` asks for approval (and no app consent is asked); for `approval: none` nothing asks.

| Action | App consent (`appAccess: ask`) | `approval: mutations` | Fresh capture |
| --- | --- | --- | --- |
| `status`, `windows`, `apps`, `wait`, `release_all` | no | allow | no |
| `screenshot` | target/active app | allow | creates one |
| `focus`, `close` | target app | allow | optional; consumes |
| `click`, `drag`, `scroll`, `move` | target/active app | allow | required; consumes; mapped point must fall inside the target window (`COORDINATES_OUTSIDE_TARGET`) |
| `type`, `key`, `hotkey` | target/active app | allow | required without selector; with selector: optional, consumes |
| `launch` | no | allow only bare allowlisted `PATH` binary; otherwise ask | optional; consumes |
| `workspaces` | only when moving (target app) | allow | optional; consumes |
| `clipboard` | pseudo-app `Clipboard` | allow | no |
| `blender_exec` | Blender | allow if `blenderExec: "allow"`, else ask | optional; consumes |

## Blender

`blender_exec` is the deterministic way to change a Blender scene without clicking menus:

1. Target: the active window if it has class `blenderClass` (`Blender` by default), otherwise the only window with that class; several Blender windows → `WINDOW_AMBIGUOUS` (pass `window_id`); none → `WINDOW_NOT_FOUND`. An explicit selector must resolve to a window of `blenderClass`; a selector pointing at another app (for example `app: "firefox"`) is rejected with `WINDOW_NOT_FOUND` before anything is typed or focused.
2. It writes the wrapper to a mode-`0600` temp file `dsh-desktop-blender-<pid>-<random>.py`, focuses and verifies the window, waits `actionDelayMs` (at least 150 ms), sends `Escape` (closes an open menu), moves the pointer to the centre of the window (Blender's `Shift+F4` acts on the area under the pointer), sends `Shift+F4` (Python console), waits at least 200 ms, types a short loader (`exec(compile(open(<wrapper>).read(), ...))`) and presses Return. The wrapper runs `script` with redirected stdout/stderr plus a JSON result file, in an isolated namespace (`exec(..., {"__name__": "__main__"})`): console globals are not modified and variables do not persist between calls. Typing a ~100-character loader instead of the whole wrapper is what keeps large scripts fast.
3. It polls for the result file (every 120 ms, up to `blenderTimeoutMs`, default 15000 ms). The script runs in Blender's Python as your user: it can read/write files and make network requests. The wrapper writes `{ok, stdout, stderr, error}` (the last 4000 characters of each stream, truncated) to `dsh-desktop-blender-<pid>-<random>.json` under the system temp dir, creating it with mode `0600` from the first syscall (`os.open(..., 0o600)` + `os.fchmod` + `os.fdopen`; there is no wider-mode window), and removes the wrapper and result file before returning.
4. It captures the target window **before** restoring focus (`Shift+F5` with `restore_area: true` returns the area to the 3D viewport), then restores the previous focus. The result text starts with `BLENDER_OK` (the result file says the script completed), `BLENDER_ERROR` (the script raised, or the result file could not be read) or `BLENDER_TIMEOUT` (no file within `blenderTimeoutMs`), followed by the last 4000 characters of `stdout`, `stderr` and the traceback when present, the timing, and the script length. The window capture is attached as an image, and the projected tool content carries the `BLENDER_*` text plus that image (not the capture's own description).
5. `BLENDER_TIMEOUT` means no result file arrived: the window is still open, the capture is attached, and the text says what to check (is Blender focused? is there a modal or menu? is the console reachable?). `BLENDER_ERROR` means the script raised or its result was unreadable. `BLENDER_OK` means the wrapper's result file reported `ok: true` — it is **not** proof that the scene changed; read your own check file.

**Verify by file, not by picture.** A screenshot shows the window; have the script write the state you care about to a file and read that file yourself (with DSH's file tools or a shell). Example:

```python
import bpy, json, os
from pathlib import Path
out = Path(os.environ.get("TMPDIR", "/tmp")) / "blender-check.json"
out.write_text(json.dumps({"objects": sorted(o.name for o in bpy.data.objects)}))
print("objects:", len(bpy.data.objects))
```

Then read `blender-check.json` (or whatever path you chose) and report only what it says. The plugin does not see the script in the panel; the history records only `blender script N chars`.

The plugin does not save or overwrite your `.blend`: a script can call `bpy.ops.wm.save_mainfile()` or quit Blender, so only run scripts whose save/quit behaviour you intend. `blender_exec` asks for approval when `blenderExec: "ask"` (default) and needs app consent for Blender when `appAccess: "ask"`. It was developed against Blender 5.2 LTS with the default keymap; other recent versions that keep the `Shift+F4` Python console should work but are not tested. Running a script through the console can leave Blender marked as modified (`*` in the title; `restore_area` also switches the area). Closing then shows Blender's save dialog and `close` reports `CLOSE_FAILED`; the plugin never saves. Answer the dialog (for example *Don't Save*) or ask the user. Verified live on 2026-12-17 against Blender 5.2.3 LTS: `BLENDER_OK`, `BLENDER_ERROR` with traceback, isolated namespace, `restore_area`, focus/pointer restore and the save dialog; see `docs/E2E.md`.

## Panel: Live desktop

The Web GUI shows a **Desktop** entry in the sidebar (`Escritorio` in Spanish) and a main view titled **Live desktop** / **Escritorio en vivo**. The panel is bilingual (follows the DSH/browser language) and uses the DSH theme tokens; it has no external assets.

What it shows:

- **Status pill** — Live / Paused / Connecting… / Offline (and **Auth error** when the Host rejects the token), a short explanation of what that means, and the **Pause desktop** / **Resume desktop** buttons (`Pausar escritorio` / `Reanudar escritorio`). Pausing also releases held input and aborts the in-flight action; the button then reads **Resume desktop**. An authentication error suggests reloading and, if it persists, restarting DSH (an old Host can keep serving a previous plugin version).
- **Preview** — a JPEG frame of the screen, refreshed every `frameIntervalMs` (default 2 s), with a waiting placeholder before the first frame, an **Outdated** badge when a refresh lags, and an error card when a capture fails (with the specific reason: token rejected, no connection, Host error).
- **Active window** — app, title, workspace, `0x…` id and geometry of the focused window.
- **Last action** — action, detail, ok/fail and relative time.
- **Input** — `/dev/uinput` access (`ready` / `no access`) and the private `ydotoold` state (`running` / `stopped` / `unknown`), with a hint when something is missing or needs the setup script.
- **Screen** — focused monitor name and size, and the monitor count/list.
- **Action history** — the last 12 actions, newest first, with ok/fail and relative time.
- **App permissions** — every known app with its decision (Allow/Deny), scope (Session/Always), the executable path when known, **Forget** for allowed apps, **Ask again** for denied ones and **Clear permissions** (with confirmation); a short description of what consent means; and a notice when `appAccess: autonomous`, `approval: all` or `approval: none` is active.
- **Footer** — the stop only pauses the `desktop` tool; bash and file access keep working. Plugin version.

The panel uses the token injected into the page and the four authenticated routes (`state`, `frame`, `control`, `permissions`); see [Panel HTTP and token](#panel-http-and-token). The state JSON never includes typed text or clipboard contents.

## Errors

Every failure the model can act on starts with a stable code: `CODE: message`. The message explains the instance; the code tells you what to do next.

| Code | Meaning / next step |
| --- | --- |
| `INVALID_ARGS` | Wrong argument name, type or range (including a numeric `window_id` or a non-hex id). Fix the arguments; nothing was executed. |
| `UNKNOWN_ACTION` | The `action` is not one of the 19. |
| `PAUSED` | The human stopped the plugin from the panel. Do not retry; ask the user to resume. |
| `ABORTED` | The action was cancelled (harness signal or stop). Held input is released; retry only if the user asks. |
| `WINDOW_NOT_FOUND` | Selector matched nothing (or there is no active window for a default action, or no Blender window for `blender_exec`). Run `windows`. |
| `WINDOW_AMBIGUOUS` | Several windows match; the message lists them. Pass `window_id`. |
| `TARGET_REQUIRED` | `focus`, `close` or a `workspaces` move needs an explicit selector. |
| `WINDOW_CHANGED` | The window moved/resized since the capture, focus did not take, or the selector now resolves to an app other than the one consent/approval was given for. Take a fresh `screenshot` and select the target again. |
| `FOREGROUND_CHANGED` | The active window changed since the capture (no selector given). Take a fresh `screenshot`. |
| `CAPTURE_REQUIRED` | No unconsumed capture in this session. Call `screenshot` first. |
| `CAPTURE_STALE` | The capture belongs to another window/target or to a changed geometry, or a full-screen capture's active window changed. Take a fresh `screenshot` of the right target. |
| `COORDINATES_OUT_OF_BOUNDS` | `space: "screen"` point is outside every monitor (the message lists them), or Hyprland reported no monitors to validate against. |
| `COORDINATES_OUTSIDE_TARGET` | The mapped point (or the pointer, for `scroll` without `x`/`y`) is outside the target window's rectangle; select the window you mean to act on and screenshot it first. Geometric only: overlays/popups over the rectangle are not detected, and titlebar drags/drag-and-drop across windows are rejected by design. |
| `MODEL_DOES_NOT_SUPPORT_IMAGES` | The configured model does not accept image input; screenshots cannot be delivered. Use a vision model or avoid capture actions. |
| `SCREENSHOT_FAILED` | The Harness attachments service is not mounted, Hyprland reported no active monitors, or the capture backend failed; the message says which. |
| `UINPUT_PERMISSION` | `/dev/uinput` missing or not readable/writable by this user. Run the setup script; check `status`. |
| `DAEMON_UNAVAILABLE` | `ydotool`/`ydotoold` missing, too old, or `ydotoold` could not create a working socket. Install `ydotool >= 1.0` and check `/dev/uinput`. The private socket is `$XDG_RUNTIME_DIR/dsh-desktop-ydotool.sock`; if `XDG_RUNTIME_DIR` is unset it falls back to the system temp dir (`$TMPDIR` or `/tmp`) with the same file name. |
| `INPUT_UNAVAILABLE` | The input backend cannot be used for this action (e.g. `wtype` missing). |
| `TYPE_FAILED` | `wtype` failed to deliver the text (layout, missing binary, XWayland limitation). |
| `CLIPBOARD_ERROR` | `wl-copy`/`wl-paste` missing, failed or timed out. |
| `LAUNCH_FAILED` | The compositor refused the command (not found, not executable, rejected by the dispatcher). |
| `CLOSE_FAILED` | The target could not be focused, the compositor refused to close it, or it was still open after 700 ms (e.g. a save dialog). Take a screenshot and answer the dialog or ask the user. |
| `MOVE_FAILED` | Moving the window to the workspace failed or the window was not on the target workspace afterwards. |
| `BLENDER_TIMEOUT` | No result file within `blenderTimeoutMs` (default 15000 ms). The capture shows the window; check focus, modal windows, the console. |
| `BLENDER_ERROR` | The script raised an exception or its result file could not be read; see `traceback`/`stderr`/`stdout` in the text. |
| `APP_DENIED` | The user denied the app for this session or permanently. Do not retry; the panel can forget a denial. |
| `APP_APPROVAL_UNAVAILABLE` | The app consent could not be resolved: no approval channel (delegated/subagent session, approval UI unavailable) or Hyprland could not be queried to identify the target. Ask the user/root agent, or use `appAccess: "autonomous"`. Target/argument problems return `WINDOW_NOT_FOUND`/`WINDOW_AMBIGUOUS`/`TARGET_REQUIRED`/`INVALID_ARGS` instead. |
| `INTERNAL_ERROR` | Unexpected failure without a specific code (a backend threw, or a required system binary is missing from `PATH` and the action is not `screenshot`); the message has the detail and warns that state may be partially changed. |

## Honest limits

- **Hyprland only.** No X11, no GNOME/KDE/Sway, no macOS/Windows. `hyprctl` is the only source of windows, focus, monitors and workspaces; without it the plugin has no backend. XWayland apps work as windows of Hyprland (they are captured and receive input), with `wtype`'s known XWayland limitations for text.
- **No accessibility tree, no OCR.** There are no element handles or semantic actions; everything is coordinates, geometry and keys. `apps` is a grouping of window classes, not an app catalog with launch identities.
- **No background input.** All input is system input and goes to the focused window or under the pointer. Observing (`status`, `windows`, `apps`, a screenshot) can happen without focus; acting focuses the target explicitly and verifies it. Concurrent sessions/subagents share one desktop and can interleave actions; the stop is global.
- **Window capture is a screen rectangle.** Covered windows show what is on top. There is no portal/PipeWire isolated-window capture.
- **The panel is a main view, not an overlay.** The preview, history and pause control live in **Desktop / Escritorio**; the chat view has no pause control and no preview. To watch or pause the agent, open the Desktop view (the agent, bash and files keep running while paused). With the panel open it captures one preview frame per polling tick (default 2 s; the frame cache is shorter than the effective tick, ~9–12 % of one CPU core for `grim`+`ffmpeg` at 800 px); concurrent requests and extra tabs share a single in-flight capture. The panel shows the frame's age on screen.
- **Pointer containment is geometric.** `COORDINATES_OUTSIDE_TARGET` checks the target window's rectangle, not z-order: bars, notifications, context-menu popups, dialogs or floating windows on top of the target can still receive the input. Dragging a window by its titlebar or dragging between windows is rejected (the path leaves the target); use window-management actions or ask the user.
- **Multi-monitor and scaling are basic.** Focused-monitor capture with `grim -o`, monitor rectangles for `space: "screen"` bounds and window rectangles from Hyprland's layout; tested on one monitor at scale 1. Fractional scaling and rotated monitors can make `image`/`screen` coordinates disagree with what you see. Verify with `screenshot` before acting.
- **Text follows the XKB layout.** `type` goes through `wtype` (Unicode via its keymap; emoji/CJK depend on the app and layout; XWayland apps may ignore virtual-keyboard text). `hotkey` goes through keycodes and is layout-independent. The e2e page in `test/e2e/` is the place to check your layout.
- **`blender_exec` is arbitrary code execution, not a sandbox**, and it depends on the open Blender window's console (`Shift+F4`) and default keymap. It waits at most `blenderTimeoutMs` (default 15 s) for the result file. The initial `Escape` closes an open menu — and could close a dialog. Saving/quitting the `.blend` is up to the script; the plugin does not guard the file. The generic skill tells the model to ask before saving or closing.
- **Screenshots are unredacted and durable.** They show whatever is on screen, go to the model provider and are stored in DSH's attachments. The panel preview shows the same screen. There is no retention/redaction control in the plugin.
- **Pausing is not a kill switch for the whole agent.** It pauses `desktop` only; bash, file, web and subagent tools keep running. In-flight cancellation kills child processes and releases held input, but already-delivered input cannot be undone.
- **Approval UI is on the same desktop.** The plugin does not block input to the approval dialog or exclude the DSH window from captures, and it cannot prevent a parallel session from clicking it. Treat the pause control + human observation as the real control, not the approval dialog alone.
- **`close` may not close.** Apps with unsaved changes may show a dialog and stay open; after 700 ms the action fails with `CLOSE_FAILED`. `close` in `mutations` is autonomous (subject to app consent).
- **`launch` is not a spawn API.** It goes through the compositor's exec dispatcher with a restricted command charset; arguments are allowed only under approval, and a launch does not prove a window appeared (use `wait`/`windows`). Terminal apps are excluded from the default allowlist.
- **`appAccess` is per class, not per binary.** Two apps sharing a Hyprland class share a consent decision; `/proc/<pid>/exe` is metadata for the panel, not part of the key.
- **DSH is a developer preview.** The plugin uses `ctx.tools.register`, `tools/pre-execute`, `ctx.get('userQuestions')`, `webServer` routes, `webserver/index-inject`, client module slots/locale. Any of these can change in a DSH release; `engines.dsh` limits the declared range but cannot guarantee API stability. `2.0.0` is the first public release.
- **CI cannot test the desktop.** GitHub Actions runs unit/integration tests with fakes and syntax/pack checks on `ubuntu-latest`; real capture, input and Blender are covered by the manual smoke and the e2e runbook (`docs/E2E.md`). A reference run on 2026-12-17 passed 141 live checks with 0 failures on Hyprland 0.57.0 with Firefox, Blender 5.2.3 LTS and a second DSH instance (panel, consent and approval dialogs; see the runbook).
- **Not tested:** multi-monitor, fractional scaling, rotations, non-Arch distributions, Hyprland versions other than 0.57.0, Blender versions other than 5.2.3 LTS, other keyboard layouts, and apps that ignore virtual-keyboard input. The e2e runbook is how those get checked on a real session.

## Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| `UINPUT_PERMISSION` or panel says input missing | `/dev/uinput` absent or not accessible **by your user**. Run `sudo ./setup/setup-uinput.sh`, then check `./setup/setup-uinput.sh --check` and `desktop` `status`. After `--group`, log out and back in. In containers/WSL the device may not exist. |
| `DAEMON_UNAVAILABLE` | `ydotool`/`ydotoold` missing or older than 1.0; or `ydotoold` cannot open `/dev/uinput`. Install `ydotool` 1.0.4+ and fix uinput access. The plugin starts its own `ydotoold` with a private socket in `$XDG_RUNTIME_DIR` (fallback: `$TMPDIR`/`/tmp` as `dsh-desktop-ydotool.sock` when `XDG_RUNTIME_DIR` is unset) and removes only its own socket on shutdown. |
| `CAPTURE_REQUIRED` / `CAPTURE_STALE` / `FOREGROUND_CHANGED` / `WINDOW_CHANGED` | The capture is missing, consumed or stale, or the target now resolves to an app other than the one consent/approval was for. Take a new `screenshot`; don't reuse coordinates after focus/workspace/move/resize changes, and re-select the target if the app changed. |
| `WINDOW_NOT_FOUND` / `WINDOW_AMBIGUOUS` | Wrong selector or several matches. Run `windows` (or `apps`) and pass `window_id`. Remember `window_id` must be the `0x…` string, not a number. |
| `APP_DENIED` / `APP_APPROVAL_UNAVAILABLE` | The app was denied for this session/permanently, or there is no approval channel (subagent/delegated session). The human can forget the denial in the panel; the agent can ask the root agent/user, or you can set `appAccess: "autonomous"` (accepting the risk). |
| `PAUSED` | The stop is engaged in the panel. The agent cannot resume; ask the user to press Resume. |
| `screenshot` fails / `grim` errors | Not a Wayland/Hyprland session, no `grim`, or screencopy unavailable. Check `WAYLAND_DISPLAY`, `HYPRLAND_INSTANCE_SIGNATURE`, `grim --version`. |
| `ffmpeg` missing / capture error | Install `ffmpeg`; the plugin converts PNG to JPEG with it. |
| `wtype` fails / `TYPE_FAILED` | `wtype` missing, or the app ignores virtual-keyboard input (some XWayland apps). Try another focus target; prefer `hotkey`/`key` where possible. |
| `clipboard` fails | `wl-copy`/`wl-paste` missing or no Wayland data-control; install `wl-clipboard`. |
| `launch` says it cannot run a command | The command contains a character outside `A-Za-z0-9._+-/ `, is empty, or the compositor refused it. Use a bare allowlisted name for autonomy; anything with arguments/paths needs approval. |
| `LAUNCH_FAILED` | `hyprctl dispatch` refused the exec (binary not found/not executable, or `PATH` of the compositor differs from the shell's). Try the absolute path under approval; check `status`. |
| `BLENDER_TIMEOUT` | Blender not focused, a modal/menu still open after `Escape`, or the console did not open. Capture the window, close dialogs, ensure exactly one Blender window (or pass `window_id`); the wait is `blenderTimeoutMs` (default 15000 ms). |
| `BLENDER_ERROR` | The script raised: read `traceback`, `stderr`, `stdout` in the result text. |
| `CLOSE_FAILED` | The app is showing a save/confirm dialog or refused to close; the plugin waits 700 ms. Answer the dialog (or ask the user), then retry with a selector. |
| `MODEL_DOES_NOT_SUPPORT_IMAGES` | The model configured in DSH has no image input; use a vision model such as `deepseek-flash` or skip captures. |
| `SCREENSHOT_FAILED` | The Harness attachments service is not available in this profile; captures cannot be attached. |
| Panel shows "no token" / capture error | The page was loaded before the plugin (re)loaded or the plugin is paused/restarted: reload the Web GUI. The token is per Host process and injected in the index. |
| Plugin does not appear after install | Restart `dsh web`; check the Plugins page; verify the profile (`dsh plugin --profile <p> why dsh-desktop-hyprland`); ensure the plugin is in `dsh.profile.bundles` (the installer does that for `dsh.bundle` packages). |
| `incompatible-version` on install | DSH is outside `>=0.3.0-rc.2 <0.4.0`. Update DSH; the exact-version exemption exists but is not recommended. |
| `dsh plugin` fails with "pnpm was not found" | Install pnpm and make it available on `PATH`. |
| Plugin card has no icon / wrong title | `locale/en.json` and `locale/es.json` provide the title/description; `icon.svg` is the icon. Restart DSH after updating. |
| Skill not visible to the agent | The plugin does not register the skill dynamically in 2.0.0: it ships as `skill/SKILL.md` (`desktop-control`). Copy or symlink it into `$DSH_HOME/skills/desktop-control/` and start a new session. |
| Permission file grows / deny is stale | The panel can forget one app or reset all permissions. The file is `$DSH_HOME/storages/dsh-desktop-permissions.json` (0600). |

## Development and tests

```
index.js                 plugin entry: tool, approval hook, web routes, global token
src/
  tool.js                the `desktop` tool: args schema, actions, results
  approval.js            approval + per-app consent hook (tools/pre-execute)
  pending-consent.js     app keys allowed by the hook, re-checked against the resolved target
  permissions.js         session/persistent app grants
  launch.js              launch policy (bare allowlist + PATH resolution)
  windows.js             selectors and target resolution
  geometry.js            image/screen/window coordinate mapping, bounds
  capture.js             screen/window capture orchestration
  grim.js, jpeg.js       PNG capture and JPEG conversion
  hypr.js                hyprctl wrapper (windows, monitors, workspaces, dispatch)
  input.js               pointer/keys/clipboard (ydotool, wtype, wl-clipboard)
  proc.js                argv-only subprocess with timeout + abort
  errors.js              stable error codes and signal helpers
  state.js               stop, token, history, per-session captures, frame cache
  routes.js              panel HTTP routes
  config.js              config defaults and normalization
client/index.js          Live desktop panel (Web GUI module)
setup/setup-uinput.sh    one-shot /dev/uinput setup with check/uninstall
skill/SKILL.md           generic `desktop-control` skill for the model
test/                    headless tests (node:test, no dependencies)
test/e2e/                manual end-to-end harness (page + local server)
scripts/smoke.mjs        read-only probe for a real Hyprland session
docs/                    architecture, security model, privacy, e2e runbook
```

The plugin has **no npm dependencies** and no build step: plain ESM, Node builtins only. Keep it that way.

```sh
# Headless unit/integration suite (no Hyprland, no network, no GUI)
npm test

# Syntax check (index.js, client/index.js, src/*.js; CI also checks the e2e/tests)
npm run check
find . -name node_modules -prune -o \( -name '*.js' -o -name '*.mjs' \) -print0 | xargs -0 -n1 node --check

# Package contents check (what npm/git will ship)
npm pack --dry-run

# Read-only smoke against a real Hyprland session: lists windows and the
# focused monitor, takes one real screenshot into memory (nothing is written
# to disk), and reports input status. It injects no input.
node scripts/smoke.mjs
```

Tests with fakes cover config, state, proc timeouts/aborts, geometry, window resolution, approval and per-app consent, HTTP routes with a real local server, input argv, capture, the tool actions (args, targets, capture lifecycle, coordinates, errors, launch bypass, Blender wrapper, workspaces, close/focus, clipboard), and the plugin wiring. `npm test` runs `node --test test/*.test.mjs` (120 tests, all passing on 2026-12-17); CI (`.github/workflows/ci.yml`) runs it on `ubuntu-latest` with Node 22 and 24, plus the syntax and pack checks. CI cannot test real capture, input or Blender — that is what the e2e harness is for; the 2026-12-17 reference run passed 141 live checks with 0 failures: 83 scenario checks on the Firefox test page, 32 extra input/clipboard/workspace checks, and 26 HTTP route checks against real capture, input and the real tool; a second DSH 0.3.0-rc.2 instance with the same profile verified the panel, Pause/Resume, the real consent dialog and the real tool-approval dialog (see `docs/E2E.md`).

Real end-to-end input testing (click, drag, scroll, type, keys, hotkey, focus/close, workspaces, permissions, stop) uses a local test page and server under `test/e2e/`: see **[docs/E2E.md](docs/E2E.md)** and `test/e2e/README.md`. It runs only on a real Hyprland session with the plugin enabled and a human watching; it never runs in CI.

Contributions: read [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: [SECURITY.md](SECURITY.md) (use GitHub Security Advisories; no personal email). More docs: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md), [docs/PRIVACY.md](docs/PRIVACY.md), [docs/E2E.md](docs/E2E.md), [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE). DeepSeek Harness and DeepSeek are trademarks of their respective owners; this is a community plugin, not an official DeepSeek project.
