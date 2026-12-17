/**
 * Direct `grim` capture to stdout.
 *
 * `-s 1` asks for one image pixel per logical layout pixel: window geometry,
 * pointer coordinates and `grim -g` regions all use logical coordinates, so the
 * mapping stays linear even with fractional output scaling.
 *
 * @module dsh-desktop-hyprland/grim
 */
import { runBuffer } from './proc.js'

/**
 * Capture a region, one output, or every output as PNG.
 * @param {{output?: string, geometry?: {x:number,y:number,width:number,height:number}, signal?: AbortSignal}} [options]
 * @returns {Promise<Buffer>} PNG bytes.
 */
export async function capturePng(options = {}) {
  const args = ['-t', 'png', '-s', '1']
  if (options.output !== undefined) args.push('-o', String(options.output))
  else if (options.geometry !== undefined) {
    const g = options.geometry
    args.push('-g', `${Math.round(g.x)},${Math.round(g.y)} ${Math.round(g.width)}x${Math.round(g.height)}`)
  }
  args.push('-')
  const png = await runBuffer('grim', args, { timeoutMs: 15000, signal: options.signal })
  if (png.length === 0) throw new Error('grim returned no image')
  return png
}

export default capturePng
