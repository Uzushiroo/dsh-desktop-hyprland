/**
 * Native Hyprland computer-use for DeepSeek Harness.
 *
 * Registers the `desktop` tool and the "Live desktop" panel. The engine is not
 * a third-party native driver: it uses the system binaries (`grim`, `ffmpeg`,
 * `hyprctl`, `wtype`, `ydotool`, `wl-clipboard`) with fixed argv, timeouts and
 * AbortSignal support. The only live state is the panel stop (which the tool
 * cannot resume), the panel token, the action history and each session's last
 * capture.
 *
 * @module dsh-desktop-hyprland
 */
import { installApproval } from './src/approval.js'
import { createCapture } from './src/capture.js'
import { resolveConfig } from './src/config.js'
import * as hypr from './src/hypr.js'
import { createInput } from './src/input.js'
import { createPermissionStore } from './src/permissions.js'
import { installRoutes } from './src/routes.js'
import { createState } from './src/state.js'
import { createTool, PLUGIN_VERSION } from './src/tool.js'

export const name = 'dsh-desktop-hyprland'

/** Services: without the tool registry the plugin has nothing to do. */
export const inject = ['tools']

/**
 * Activate the plugin.
 * @param {object} ctx - plugin context.
 * @param {object} [rawConfig] - config from the bundle/profile patch row.
 */
export function apply(ctx, rawConfig = {}) {
  const config = resolveConfig(rawConfig)
  const state = createState(config, { version: PLUGIN_VERSION })
  const capture = createCapture(config)
  const input = createInput(config)
  const permissions = createPermissionStore({ env: process.env })

  ctx.tools.register(createTool({ ctx, config, state, capture, input, hypr, env: process.env }))
  installApproval(ctx, { config, state, permissions, hypr, env: process.env, logger: ctx.logger })

  // The panel needs the Web server (web profile). In a profile without Web the
  // plugin still works, just without a panel.
  ctx.inject(['webServer'], webCtx => {
    const disposeRoutes = installRoutes(webCtx, { state, config, capture, hypr, input, permissions })
    const offInject = webCtx.on('webserver/index-inject', table => {
      table.push({
        kind: 'global',
        name: '__DSH_DESKTOP__',
        value: { token: state.token, intervalMs: config.frameIntervalMs, version: state.version },
      })
    })
    return () => {
      try {
        offInject()
      } catch {
        // the event may have no subscribers while tearing down
      }
      disposeRoutes()
    }
  })

  // Release held inputs and close the private ydotoold when the plugin unloads.
  ctx.effect(() => () => input.shutdown(), 'dsh-desktop-hyprland: close input')

  ctx.logger?.info?.('dsh-desktop-hyprland: tool "desktop" registered')
}
