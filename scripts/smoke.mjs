#!/usr/bin/env node
// Read-only smoke test against a real Hyprland session. It inspects windows,
// monitors and input status and takes one screenshot into memory (nothing is
// written to disk and no pointer/keyboard input is injected).
//
//   node scripts/smoke.mjs            # status + one capture
//   node scripts/smoke.mjs --no-capture
//
// Exit code 0 means the read path and the capture pipeline work. A missing
// /dev/uinput or ydotoold is reported but does not fail the smoke: `status`
// is allowed to say "unavailable", and text input can still work via wtype.
import { createCapture } from '../src/capture.js'
import { createInput } from '../src/input.js'
import * as hypr from '../src/hypr.js'
import { resolveConfig } from '../src/config.js'

const args = new Set(process.argv.slice(2))
if (args.has('--help') || args.has('-h')) {
  console.log('usage: node scripts/smoke.mjs [--no-capture]')
  process.exit(0)
}
const config = resolveConfig({})
const capture = createCapture(config)
const input = createInput(config)

try {
  console.log(`plugin config: modelImageWidth=${config.modelImageWidth} frameWidth=${config.frameWidth}`)

  console.log('\n1) input status (no daemon is started by this probe)')
  const status = await input.status()
  console.log(`   uinput=${status.uinput} daemon=${status.daemon}${status.hint === undefined ? '' : ` hint=${status.hint}`}`)

  console.log('\n2) monitors')
  const monitors = await hypr.listMonitors()
  if (monitors.length === 0) throw new Error('hyprctl returned no monitors')
  for (const monitor of monitors) {
    console.log(`   ${monitor.focused ? '*' : ' '} ${monitor.name} ${monitor.width}x${monitor.height} at (${monitor.x},${monitor.y}) scale ${monitor.scale}`)
  }
  const focused = monitors.find(monitor => monitor.focused)

  console.log('\n3) windows')
  const windows = await hypr.listWindows()
  const active = await hypr.activeWindow().catch(() => undefined)
  console.log(`   ${windows.length} window(s); active: ${active === undefined ? 'none' : `${active.app} "${active.title.slice(0, 60)}" [${active.id}] ws ${active.workspace}`}`)

  if (args.has('--no-capture')) {
    console.log('\n4) capture skipped (--no-capture)')
  } else {
    console.log('\n4) one real capture (kept in memory only)')
    const shot = await capture.captureScreen({ monitor: focused, monitors, width: config.modelImageWidth })
    const jpeg = shot.jpeg
    const isJpeg = jpeg.length > 1000 && jpeg[0] === 0xff && jpeg[1] === 0xd8
    console.log(`   ${isJpeg ? 'ok' : 'BAD'} jpeg ${jpeg.length} bytes; region (${shot.region.x},${shot.region.y}) ${shot.region.width}x${shot.region.height}; monitor ${shot.monitor?.name ?? 'all outputs'}`)
    if (!isJpeg) throw new Error('capture did not return a JPEG')
  }

  console.log('\nsmoke: OK (read-only; no input was injected)')
} catch (error) {
  console.error(`\nsmoke: FAILED: ${error?.message ?? error}`)
  process.exitCode = 1
} finally {
  await input.shutdown().catch(() => {})
}
