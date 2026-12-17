# Contributing

Thanks for taking the time to improve `dsh-desktop-hyprland`. This is a small, dependency-free plugin with an unusual amount of security surface (it controls the real desktop), so contributions are reviewed mostly for **honesty, least surprise and testability**.

## Ground rules

- **No npm dependencies and no build step.** The plugin is plain ESM on Node ≥ 20 with builtins only. If a change seems to need a package, open an issue first; the dependency-free property is part of what makes this plugin auditable and installable from a git pin.
- **Keep the security model honest.** Do not make the README, skill or comments claim a guarantee the code does not enforce. If you change a policy, update `SECURITY.md`, `docs/SECURITY-MODEL.md`, `docs/PRIVACY.md` and the README tables in the same change. If you cannot enforce something, document it as a limit.
- **Hyprland only.** Linux + Wayland + Hyprland is the supported target (tested on 0.57.0). X11, other compositors and macOS/Windows are out of scope. Don't add a second backend in a drive-by PR; propose it first.
- **No personal data in the repository.** No real window titles, hostnames, usernames, paths, screenshots with private content, tokens, or profile-specific defaults. Demo assets must be captured from a neutral session (see `docs/demo/README.md`).
- **Don't break the defaults.** The shipped config in `cordis.patch.yml` must match `src/config.js` defaults and the README tables. Defaults prioritize safety (`approval: mutations`, `appAccess: ask`, `blenderExec: ask`, no terminals on `launchAllowlist`).
- **English for public artifacts.** `README.md`, `SECURITY.md`, docs, code comments/messages and `skill/SKILL.md` are English; `README.es.md` is the Spanish translation. The panel and locale files are bilingual (es/en).
- **Respect the stop and consent.** An action must never bypass the stop, the approval hook or per-app consent. The tool cannot resume the stop; keep it that way.

## Development setup

```sh
git clone https://github.com/Uzushiroo/dsh-desktop-hyprland.git
cd dsh-desktop-hyprland

# install into a DSH profile for manual testing (use a test profile if you can)
dsh plugin --profile web add link:"$(pwd)"

# headless checks (no Hyprland, no network, no GUI)
npm test
npm run check          # node --check on index.js, client/index.js and src/*.js
npm pack --dry-run     # what git/npm will ship

# optional, read-only, on a real Hyprland session
npm run smoke
```

`npm test` runs `node --test test/*.test.mjs` with `test/helpers.mjs` fakes (fake `hyprctl`/`grim`/`ffmpeg`/`wtype`/`ydotool`/`wl-*`, fake Hyprland JSON, fake `ctx`/`exec`/`userQuestions`, an in-process HTTP server). No Hyprland, no network, no real input. Tests must stay that way and run fast.

Real end-to-end verification (actual clicks/typing/scroll/drag/hotkeys, focus/close/workspaces, consent/approvals, stop, Blender) is manual and documented in [docs/E2E.md](docs/E2E.md) with the harness in `test/e2e/` (`node test/e2e/server.mjs` + the test page in Firefox). CI cannot run it; if your change touches real input, capture, focus or Blender, run the relevant scenarios and say what you ran and what you saw.

## Changing the code

- **Tool actions**: every argument is validated in `src/tool.js` (`validateArgs`). Unknown keys, wrong types and out-of-range values must fail with `INVALID_ARGS`/`UNKNOWN_ACTION` before touching the system. Add tests for each new validation branch.
- **Targets**: use `src/windows.js`; an explicit selector must never fall back to the active window. New actions must decide whether they require a target, a capture, or neither, and consume the capture consistently (`docs/ARCHITECTURE.md#how-one-action-flows`).
- **Coordinates**: use `src/geometry.js`; keep the three spaces (`image`, `screen`, `window`) and the bounds checks. Don't do ad-hoc arithmetic in action handlers.
- **Approval/consent**: policy lives in `src/approval.js` + `src/launch.js` + `src/permissions.js`; the hook and the tool must agree. A new action that observes/controls an app must be added to the app-consent matrix (and to the README/SECURITY-MODEL tables), and a new `launch`-like path must go through `planLaunch`. Add hook tests (allow/ask/deny, app consent, launch bypass attempts such as args/paths/basenames, `approval: all`/`none`).
- **Subprocesses**: always argv arrays through `src/proc.js` (timeouts, `AbortSignal`, process-group kill). Never build a shell string from model input. `launch` is the only command string handed to the compositor; it stays behind `planLaunch`'s charset + allowlist/approval.
- **Held input**: anything that presses a button/key (`click hold_ms`, `drag`, `key down`, `hotkey`) must release it in `finally` and be tracked for `release_all`/abort/stop.
- **State**: `state.note()` details must not contain typed text, clipboard contents or the Blender script body; use lengths. `/state` must never include the token. New panel fields must be added to `statePayload()` in `src/routes.js` and documented in `docs/ARCHITECTURE.md`.
- **Errors**: `fail(CODE, message)` with a stable code; keep `tool.js`'s error table in the README in sync. The model uses codes to decide what to do next; don't reuse a code for a different meaning.
- **Blender**: the wrapper and result file are the verification contract; keep the capture before focus restore and the `finally` cleanup. Don't return success without a result file.
- **Panel**: `client/index.js` is loaded raw in the browser (no JSX, no bundler); use `React.createElement`, theme tokens with fallbacks, and cleanup on dispose/refresh. Keep `window.__ModuleLoader__.load({ id: 'dsh-desktop-hyprland', ... })` and the `desktop` slot ids.
- **Config**: add new keys to `DEFAULTS` in `src/config.js`, `cordis.patch.yml`, the README tables and the tests; invalid values must fall back to safe defaults and never throw. `null`/missing keys use that field's default.
- **Setup script**: `setup/setup-uinput.sh` uses `set -euo pipefail`, writes only its own files, never edits other packages' rules, asks root only when needed and verifies access as the target user. Run `bash -n setup/setup-uinput.sh`; if you can, test `--check`, `--help` and error paths (not just the happy path).
- **Skill**: `skill/SKILL.md` is generic; no personal paths, no machine-specific resolutions or usernames. Describe the safe workflow (observe → target → act → verify), consent/stop rules, common errors and limits. Its frontmatter `name` must stay kebab-case.

## Documentation and changelog

- Update the README tables (actions, config, errors, limits) for any behaviour change; update `README.es.md` too (it is a translation of the same content, not a summary).
- Add a line under `Unreleased` in `CHANGELOG.md` (Keep a Changelog style; create the section if it does not exist). Security-relevant changes go under `Security`. Mention breaking changes explicitly.
- `docs/E2E.md` is the runbook; `docs/demo/README.md` explains the README screenshots. If you add a demo image, follow those rules (neutral content) and keep the repository light.
- If something is intentionally not supported or untested, say so in the README "Honest limits" section. "Not tested on X" is a valid and welcome sentence.

## Commits and pull requests

- Keep commits focused; one logical change per commit is ideal. Conventional-commit prefixes are welcome (`fix:`, `feat:`, `docs:`, `test:`, `refactor:`, `security:`) but not enforced.
- PR description: what changed, why, how you tested it (commands and, for real-desktop changes, which e2e scenarios you ran and what the events showed), and any limits or risks.
- New test coverage is expected for fixes: a regression test that fails before and passes after (unit with fakes is usually enough; e2e is a bonus).
- Do not commit `node_modules/`, `*.tgz`, `test/e2e/.out/`, event logs, browser profiles, screenshots with personal data or local plans/notes. `.gitignore` covers the usual cases; check `git status` and `npm pack --dry-run` before pushing.
- Do **not** bump the version or tag releases in a PR; the maintainer does that.
- Small, reviewable PRs are easier to merge than large refactors. If you plan a bigger change (new actions, a policy change, a second backend), open an issue/discussion first.

## Security issues

Do **not** open a public issue or PR for a vulnerability. Use [GitHub Security Advisories](https://github.com/Uzushiroo/dsh-desktop-hyprland/security/advisories/new) — see [SECURITY.md](SECURITY.md). Never attach real screenshots, tokens, window titles or personal data.

When fixing a security bug, add a regression test (approval bypass attempts, capture staleness, selector fallbacks, token handling, uinput permissions, etc.) and update `SECURITY.md`/`docs/SECURITY-MODEL.md` if the model or guarantees change.

## Upstream DSH

This is a community plugin, not an official DeepSeek project. If you also want a change in DeepSeek Harness itself (for example a Linux computer-use provider), follow DSH's own contribution process — at the time of writing, DSH's `CONTRIBUTING.md` states that external pull requests are not accepted yet; use its issues/discussions and the plugin ecosystem instead.

## License

By contributing, you agree that your contributions are licensed under the MIT License (see [LICENSE](LICENSE)), and that you have the right to submit them. No CLA is required.
