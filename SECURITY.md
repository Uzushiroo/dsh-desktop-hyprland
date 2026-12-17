# Security policy

`dsh-desktop-hyprland` gives an agent real keyboard/mouse input and screenshots on a Hyprland desktop. This file is the short version of the security model and the reporting process. The detailed analysis is in [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md); data flows are in [docs/PRIVACY.md](docs/PRIVACY.md).

## Supported versions

| Version | DSH range | Status |
| --- | --- | --- |
| `2.0.x` | `>=0.3.0-rc.2 <0.4.0` | Supported (first public release line). |
| `1.x` | — | Private development builds; never published, not supported. |

Security fixes go to the latest `2.0.x`. DSH is a developer preview; the plugin declares `engines.dsh` but cannot guarantee its API stable across DSH releases.

## Reporting a vulnerability

**Use GitHub Security Advisories** on this repository: **Security → Report a vulnerability** (`https://github.com/Uzushiroo/dsh-desktop-hyprland/security/advisories/new`). There is **no personal email** for security reports.

Please do not open a public issue for a vulnerability. Include:

- plugin version (`desktop` `status` or `package.json`), DSH version, Hyprland version, distribution and Node version;
- the affected action or component (e.g. `launch` approval, panel route, app consent, `blender_exec`);
- minimal reproduction steps or a proof of concept that does not harm a real desktop;
- impact and what an attacker gains.

Reports are handled on a best-effort basis, without a bug bounty or a formal SLA. You will get an acknowledgement and, when a fix is ready, credit in the advisory unless you prefer otherwise. Avoid attaching real screenshots, tokens, window titles or other personal data.

## What is in scope

- approval and per-app consent decisions (`src/approval.js`, `src/launch.js`, `src/permissions.js`, `src/windows.js`, `src/pending-consent.js`) — bypasses, ways to act without the required prompt, selector changes that land on an app the user did not consent to (TOCTOU), or ways to persist a grant/denial the user did not choose;
- the capture/coordinate lifecycle (`src/capture.js`, `src/geometry.js`, `src/state.js`) — acting on stale or wrong coordinates, cross-session capture mix-ups, `CAPTURE_*`/`WINDOW_*`/`FOREGROUND_CHANGED` bypasses;
- input handling (`src/input.js`, `src/proc.js`) — argument injection, stuck buttons/keys, daemon/socket ownership, clipboard handling;
- the panel HTTP routes and token (`src/routes.js`) and the client module (`client/index.js`) — authentication bypass, token leakage in URLs/logs, CSRF, state exposure beyond the documented fields, XSS;
- `blender_exec` — wrapper/quoting problems beyond the documented "arbitrary Python by design";
- `setup/setup-uinput.sh` — installing permissions broader than requested, modifying or removing other packages' rules, unsafe root handling;
- docs, skill and defaults that **overpromise** a security property the code does not provide.

## What is by design (not a vulnerability)

These are documented limits of the model, not bugs to report; see [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md) for the reasoning.

- **The plugin is not a sandbox.** The agent can see the screen, click, type and press keys; `blender_exec` runs arbitrary Python as your user (files, network) once approved. The real control is the human watching and the **Pause desktop** button.
- **Same-user trust.** A process running as your desktop user can read the panel token from the page, the permissions file, the DSH attachments, and — depending on your udev setup — `/dev/uinput`. The plugin cannot defend against a malicious process of the same user, a malicious DSH host/profile, or root.
- **Pause desktop only pauses `desktop`.** Bash, file, web and subagent tools keep working; already-delivered input is not undone.
- **The approval UI is on the same desktop.** The plugin does not exclude the DSH window from captures or input, and does not block a parallel session from operating the approval dialog. This is a known design limit; report it only if you find a way to bypass the approval/consent logic itself.
- **Screenshots are unredacted and durable.** They go to the model provider and stay in DSH's attachment store. The panel preview shows the same screen to anyone with access to the Web GUI.
- **`approval: none`** removes approval and app-consent prompts. A user choosing it accepts autonomous operation.
- **`appAccess: "autonomous"`** removes per-app questions while keeping `launch`/`blender_exec` approval rules.
- **Terminals added to `launchAllowlist`** are equivalent to allowing command execution together with `type`. The default list excludes them; adding one is the user's explicit choice.
- **`/dev/uinput` mode 0666** (if the user runs the setup script with `--mode 0666`) lets any local process inject input. The default on systemd is `TAG+="uaccess"`; the group mode `input` can also grant read access to physical input devices.
- **Prompt injection through screen content** (window titles, pages, clipboard) is inherent to computer use; the skill tells the model to treat it as data, but a model can be fooled. Review what the agent does with untrusted content.
- **Concurrency.** Several sessions/subagents share one desktop and can interleave actions; the pause is global by design.
- **`close` may close a window with unsaved work** in `mutations` mode (subject to app consent); the app decides whether to show a save dialog. `blender_exec` can save/overwrite/quit Blender; the plugin does not guard the `.blend`.
- **DSH or system binary flaws** (Hyprland, ydotool, wtype, grim, wl-clipboard, DSH itself) are out of scope for this repository — report them upstream.

## Hardening checklist for users

1. Keep `approval: mutations`, `appAccess: ask` and `blenderExec: ask` unless you have a specific reason not to.
2. Do not put terminals or script interpreters on `launchAllowlist`; prefer a minimal list.
3. Use `--uaccess` (default on systemd) rather than `--mode 0666`; only use `--group input` where `uaccess` is unavailable, knowing it can expose `/dev/input/event*`.
4. Do not expose the DSH Web GUI to an untrusted network; the panel token and the preview travel through the authenticated Web GUI.
5. Watch the agent while it works; **Pause desktop** in the Live desktop panel is the real brake.
6. Review and forget app permissions in the panel; the persistent decisions live in `$DSH_HOME/storages/dsh-desktop-permissions.json` (0600).
7. Keep credentials, password managers and private chats out of the screen while the agent is capturing; screenshots are unredacted.
8. Review what `blender_exec` scripts can read/write before approving them; only run scripts you intend.
9. Pin installs to a commit SHA and read the diff before upgrading; `2.0.0` is the first public release.
10. DSH attachments keep captures; manage them according to your DSH profile and your own retention policy.

## Disclosure

Please allow a reasonable window for a fix before publishing details. Advisories are published through GitHub Security Advisories on this repository.
