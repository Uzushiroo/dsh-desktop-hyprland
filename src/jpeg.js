/**
 * PNG -> JPEG conversion with ffmpeg.
 *
 * ffmpeg (already installed on the system) is used instead of an image library:
 * the plugin has no npm dependencies and does not need to decode pixels in
 * JavaScript. Scaling with `-2` for height keeps the aspect ratio and produces
 * an even height.
 *
 * @module dsh-desktop-hyprland/jpeg
 */
import { runWithInput } from './proc.js'

/** Default JPEG quality: readable UI at roughly 100-200 KB per capture. */
const DEFAULT_QUALITY = 4

/**
 * Convert a PNG to a scaled JPEG.
 * @param {Buffer} png - input PNG bytes.
 * @param {number} width - target width; height follows the aspect ratio.
 * @param {number} [quality] - ffmpeg quality (2 best, 10 worst).
 * @param {{signal?: AbortSignal}} [options]
 * @returns {Promise<Buffer>} JPEG bytes.
 */
export async function pngToJpeg(png, width, quality = DEFAULT_QUALITY, options = {}) {
  const target = Math.max(2, Math.round(width))
  const jpeg = await runWithInput(
    'ffmpeg',
    [
      '-loglevel', 'error',
      '-i', 'pipe:0',
      '-vf', `scale=${target}:-2:flags=lanczos`,
      '-f', 'mjpeg',
      '-q:v', String(quality),
      'pipe:1',
    ],
    png,
    { timeoutMs: 20000, signal: options.signal },
  )
  if (jpeg.length === 0) throw new Error('ffmpeg returned no image')
  return jpeg
}
