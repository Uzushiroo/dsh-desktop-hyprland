/**
 * Coordinate mapping between the three spaces the tool exposes.
 *
 *   - "image":  pixels of the last screenshot attached to the model;
 *   - "screen": logical pixels of the Hyprland layout (what the compositor uses
 *               for window positions, monitor `at` and cursor dispatchers);
 *   - "window": local logical pixels inside one window (0..width-1, 0..height-1).
 *
 * Captures are taken with `grim -s 1`, so image pixels map linearly to logical
 * coordinates: `screen = capture.origin + image * (capture.size / image.size)`.
 * The model-facing image is usually downscaled, hence the per-axis factor.
 *
 * @module dsh-desktop-hyprland/geometry
 */
import { fail } from './errors.js'

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

/**
 * Map an image-space point to logical screen coordinates.
 * @param {object} capture - per-session capture metadata.
 * @param {number} x
 * @param {number} y
 */
export function mapImagePoint(capture, x, y) {
  if (capture === undefined) {
    throw fail('CAPTURE_REQUIRED', 'space:"image" needs a fresh screenshot in this session; call action "screenshot" first')
  }
  const ix = clamp(Number(x), 0, Math.max(0, capture.imageWidth - 1))
  const iy = clamp(Number(y), 0, Math.max(0, capture.imageHeight - 1))
  return {
    x: capture.x + ix * (capture.width / capture.imageWidth),
    y: capture.y + iy * (capture.height / capture.imageHeight),
    imageX: ix,
    imageY: iy,
  }
}

/**
 * Map a window-local point to logical screen coordinates.
 * @param {object} window
 * @param {number} x
 * @param {number} y
 */
export function mapWindowPoint(window, x, y) {
  if (window === undefined) {
    throw fail('TARGET_REQUIRED', 'space:"window" needs a target window (window_id, app or title)')
  }
  const width = Number(window.width ?? 0)
  const height = Number(window.height ?? 0)
  // Local pixels are 0..width-1 / 0..height-1: x=width would land on the first
  // pixel of a neighbouring tiled window, outside the target's own area.
  const lx = clamp(Number(x), 0, Math.max(0, width - 1))
  const ly = clamp(Number(y), 0, Math.max(0, height - 1))
  return {
    x: Number(window.x ?? 0) + lx,
    y: Number(window.y ?? 0) + ly,
    localX: lx,
    localY: ly,
  }
}

/**
 * True when a logical point lies inside at least one monitor rectangle.
 * @param {{x: number, y: number}} point
 * @param {Array<{x:number,y:number,width:number,height:number}>} monitors
 */
export function insideAnyMonitor(point, monitors = []) {
  return monitors.some(monitor => {
    const { x, y, width, height } = monitor
    return point.x >= x && point.x <= x + width && point.y >= y && point.y <= y + height
  })
}

/**
 * True when a logical point lies inside a window rectangle (inclusive edges).
 * Used to keep pointer actions on the application the user consented to.
 * @param {{x: number, y: number}} point
 * @param {{x?: number, y?: number, width?: number, height?: number}} window
 */
export function insideWindow(point, window) {
  const x = Number(window?.x ?? 0)
  const y = Number(window?.y ?? 0)
  const width = Number(window?.width ?? 0)
  const height = Number(window?.height ?? 0)
  if (!(width > 0 && height > 0)) return false
  // Strict right/bottom edges: the pixel at x+width belongs to the neighbour.
  return point.x >= x && point.x < x + width && point.y >= y && point.y < y + height
}

/**
 * Map one requested point into logical screen coordinates.
 * @param {'image'|'screen'|'window'} space
 * @param {{x: number, y: number}} point
 * @param {{capture?: object, target?: object, monitors?: object[]}} context
 */
export function mapPoint(space, point, context = {}) {
  const kind = space ?? 'image'
  if (kind === 'image') return mapImagePoint(context.capture, point.x, point.y)
  if (kind === 'window') return mapWindowPoint(context.target, point.x, point.y)
  if (kind === 'screen') {
    const x = Number(point.x)
    const y = Number(point.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw fail('INVALID_ARGS', 'screen coordinates must be finite numbers')
    }
    const monitors = context.monitors ?? []
    if (monitors.length > 0 && !insideAnyMonitor({ x, y }, monitors)) {
      const bounds = monitors.map(monitor => `${monitor.name ?? 'monitor'} (${monitor.x},${monitor.y} ${monitor.width}x${monitor.height})`).join(', ')
      throw fail('COORDINATES_OUT_OF_BOUNDS', `(${Math.round(x)}, ${Math.round(y)}) is outside every monitor: ${bounds}`)
    }
    return { x, y }
  }
  throw fail('INVALID_ARGS', `unknown coordinate space ${JSON.stringify(space)}; use "image", "screen" or "window"`)
}

/** True when a window's geometry changed beyond a one-pixel rounding tolerance. */
export function geometryChanged(a, b) {
  if (a === undefined || b === undefined || a === null || b === null) return false
  return (
    Math.abs(Number(a.x ?? 0) - Number(b.x ?? 0)) > 1 ||
    Math.abs(Number(a.y ?? 0) - Number(b.y ?? 0)) > 1 ||
    Math.abs(Number(a.width ?? 0) - Number(b.width ?? 0)) > 1 ||
    Math.abs(Number(a.height ?? 0) - Number(b.height ?? 0)) > 1
  )
}

/** Stable geometry snapshot used for staleness checks. */
export function geometryOf(window) {
  if (window === undefined || window === null) return undefined
  return {
    id: window.id,
    app: window.app,
    title: window.title,
    x: Number(window.x ?? 0),
    y: Number(window.y ?? 0),
    width: Number(window.width ?? 0),
    height: Number(window.height ?? 0),
  }
}
