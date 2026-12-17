/**
 * Capture orchestration: `grim` for PNG, `ffmpeg` for the JPEG the model or
 * panel sees.
 *
 * A screen capture targets the focused monitor (`grim -o <name>`), matching the
 * monitor whose logical geometry the tool reports. When no monitor can be
 * resolved it falls back to capturing every output. A window capture asks for
 * the target window's logical rectangle (`grim -g`), so the model sees that
 * window instead of the whole desktop.
 *
 * @module dsh-desktop-hyprland/capture
 */
import { capturePng as grimPng } from './grim.js'
import { pngToJpeg } from './jpeg.js'

/** Bounding box of several logical monitor rectangles. */
export function unionRect(monitors = []) {
  if (!Array.isArray(monitors) || monitors.length === 0) return undefined
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const monitor of monitors) {
    left = Math.min(left, monitor.x)
    top = Math.min(top, monitor.y)
    right = Math.max(right, monitor.x + monitor.width)
    bottom = Math.max(bottom, monitor.y + monitor.height)
  }
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/**
 * Create the capturer with the configured quality.
 * @param {object} config - normalized config.
 * @param {{grim?: Function, toJpeg?: Function}} [engines] - injectable for tests.
 */
export function createCapture(config, engines = {}) {
  const grim = engines.grim ?? grimPng
  const toJpeg = engines.toJpeg ?? pngToJpeg

  /** Target JPEG width: never upscale a region, never go below 64 px. */
  function targetWidth(regionWidth, requested) {
    const wanted = Math.round(requested ?? config.modelImageWidth)
    const available = Math.round(Number(regionWidth) || wanted)
    return Math.max(64, Math.min(wanted, available))
  }

  /**
   * Capture the focused monitor (or every output when there is no monitor).
   * @param {{monitor?: object, monitors?: object[], width?: number, signal?: AbortSignal}} [options]
   * @returns {Promise<{jpeg: Buffer, kind: 'screen', region?: object, monitor?: object}>}
   */
  async function captureScreen(options = {}) {
    const { monitor, monitors = [], signal, width } = options
    const png = await grim({ output: monitor?.name, signal })
    const region = monitor !== undefined
      ? { x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height }
      : unionRect(monitors)
    const jpeg = await toJpeg(png, targetWidth(region?.width, width ?? config.modelImageWidth), config.jpegQuality, { signal })
    return { jpeg, kind: 'screen', region, monitor }
  }

  /**
   * Capture the target window's logical rectangle.
   * @param {object} window - normalized window with x/y/width/height.
   * @param {{width?: number, signal?: AbortSignal}} [options]
   * @returns {Promise<{jpeg: Buffer, kind: 'window', region: object, window: object}>}
   */
  async function captureWindow(window, options = {}) {
    const region = {
      x: Number(window.x ?? 0),
      y: Number(window.y ?? 0),
      width: Number(window.width ?? 0),
      height: Number(window.height ?? 0),
    }
    if (region.width <= 0 || region.height <= 0) {
      throw new Error(`window ${window.id} has no usable geometry (${region.width}x${region.height})`)
    }
    const png = await grim({ geometry: region, signal: options.signal })
    const jpeg = await toJpeg(png, targetWidth(region.width, options.width ?? config.modelImageWidth), config.jpegQuality, {
      signal: options.signal,
    })
    return { jpeg, kind: 'window', region, window }
  }

  return { captureScreen, captureWindow }
}
