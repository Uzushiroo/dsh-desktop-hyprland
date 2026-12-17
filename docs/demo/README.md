# Demo assets

This folder holds the neutral screenshots used by the top-level README:

| File | What it shows | Where it is linked from |
| --- | --- | --- |
| `panel.png` | The **Live desktop** panel at 1920×1080 (the real client component rendered with synthetic state by the preview harness during development: Blender preview, fake permissions and history, Pause desktop control). | `README.md` and `README.es.md` (Demo section) |

There is no chat screenshot yet: the chat and sidebar show real session titles,
so a neutral `action.png` has to be captured from a fresh session with the
panel open. The READMEs do not link one. A short recording (`demo.gif` or
`demo.webm`) may be added later; the README does not link one yet.

## Rules for capturing them

The screenshots are part of the public repository. Capture them only from a
clean session and check every pixel before committing:

- Use a neutral app or the local e2e test page (`test/e2e/public/index.html`),
  not a real browser session, mail client, chat, file manager or terminal.
- No personal window titles, usernames, hostnames, paths, bookmarks,
  notification popups, desktop widgets, wallpaper details, chat history or
  DSH session titles. Close or hide anything that shows them.
- If you add a chat screenshot (`action.png`), use a fresh session with a
  single neutral user message and no sidebar session names from real work; the
  current `panel.png` is the component preview with synthetic data, not a real
  session.
- The panel itself shows the active window title and the last action; make
  sure both are neutral (for example `Test page — Firefox` and `click`).
- Do not show the panel token, browser devtools, the address bar with tokens,
  or the DSH URL if it contains a hostname you do not want to publish.
- Crop to the relevant area; 1440–1600 px wide PNGs keep the repository light
  (compress with `pngquant`/`oxipng` if needed).
- If a screenshot is missing, remove its link from the README instead of
  shipping a broken image reference.

Suggested commands (in a clean Hyprland session with DSH running):

```sh
# panel only: capture the region of the Web GUI with the desktop panel open
grim -g "<x>,<y> <w>x<h>" docs/demo/panel.png

# chat + panel (only from a fresh neutral session): a full-workspace capture
grim docs/demo/action.png
```

The exact regions depend on your layout; crop afterwards if needed. Never
commit a capture without opening it and reading every visible title and path.
