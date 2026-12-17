import test from 'node:test'
import assert from 'node:assert/strict'
import { createCapture, unionRect } from '../src/capture.js'
import { resolveConfig } from '../src/config.js'

function makeCapture(options = {}) {
  const grimCalls = []
  const jpegCalls = []
  const capture = createCapture(resolveConfig({ modelImageWidth: 1568, jpegQuality: 4, ...(options.config ?? {}) }), {
    grim: async input => {
      grimCalls.push(input)
      return Buffer.from('png')
    },
    toJpeg: async (png, width, quality, opts) => {
      jpegCalls.push({ width, quality, signal: opts?.signal })
      return Buffer.from(`jpeg-${width}`)
    },
  })
  return { capture, grimCalls, jpegCalls }
}

test('capture: unionRect covers negative origins and several monitors', () => {
  assert.equal(unionRect([]), undefined)
  assert.deepEqual(unionRect([{ x: 0, y: 0, width: 1920, height: 1080 }]), { x: 0, y: 0, width: 1920, height: 1080 })
  assert.deepEqual(
    unionRect([
      { x: -1920, y: 0, width: 1920, height: 1080 },
      { x: 0, y: 0, width: 1920, height: 1080 },
    ]),
    { x: -1920, y: 0, width: 3840, height: 1080 },
  )
})

test('capture: screen capture uses the focused monitor, grim -o and a bounded width', async () => {
  const { capture, grimCalls, jpegCalls } = makeCapture()
  const monitor = { name: 'eDP-1', x: 0, y: 0, width: 1920, height: 1080 }
  const result = await capture.captureScreen({ monitor, monitors: [monitor], width: 1568 })
  assert.deepEqual(grimCalls[0], { output: 'eDP-1', signal: undefined })
  assert.equal(jpegCalls[0].width, 1568)
  assert.equal(jpegCalls[0].quality, 4)
  assert.deepEqual(result.region, { x: 0, y: 0, width: 1920, height: 1080 })
  assert.equal(result.monitor.name, 'eDP-1')
  assert.equal(result.jpeg.toString(), 'jpeg-1568')

  // never upscales a small region
  const small = makeCapture()
  await small.capture.captureScreen({ monitor: { name: 'small', x: 0, y: 0, width: 800, height: 600 }, width: 1280 })
  assert.equal(small.jpegCalls[0].width, 800)
  assert.equal(small.grimCalls[0].output, 'small')
})

test('capture: screen capture without a monitor captures every output and reports the union', async () => {
  const { capture, grimCalls, jpegCalls } = makeCapture()
  const monitors = [
    { name: 'left', x: -1920, y: 0, width: 1920, height: 1080 },
    { name: 'right', x: 0, y: 0, width: 1920, height: 1080 },
  ]
  const result = await capture.captureScreen({ monitors, width: 1280 })
  assert.deepEqual(grimCalls[0], { output: undefined, signal: undefined })
  assert.equal(jpegCalls[0].width, 1280)
  assert.deepEqual(result.region, { x: -1920, y: 0, width: 3840, height: 1080 })
})

test('capture: window capture asks grim for the logical rectangle and keeps its origin', async () => {
  const { capture, grimCalls, jpegCalls } = makeCapture()
  const window = { id: '0x1', x: 100, y: 50, width: 1200, height: 800 }
  const result = await capture.captureWindow(window, { width: 1568 })
  assert.deepEqual(grimCalls[0], { geometry: { x: 100, y: 50, width: 1200, height: 800 }, signal: undefined })
  assert.equal(jpegCalls[0].width, 1200)
  assert.deepEqual(result.region, { x: 100, y: 50, width: 1200, height: 800 })
  assert.equal(result.window.id, '0x1')
  assert.equal(result.kind, 'window')
})

test('capture: custom width, jpeg quality and abort signal are forwarded; bad geometry is rejected', async () => {
  const { capture, jpegCalls } = makeCapture({ config: { jpegQuality: 7 } })
  const controller = new AbortController()
  await capture.captureWindow({ id: '0x1', x: 0, y: 0, width: 900, height: 700 }, { width: 640, signal: controller.signal })
  assert.equal(jpegCalls[0].width, 640)
  assert.equal(jpegCalls[0].quality, 7)
  assert.equal(jpegCalls[0].signal, controller.signal)
  await assert.rejects(() => capture.captureWindow({ id: '0x2', x: 0, y: 0, width: 0, height: 100 }), /no usable geometry/)
  await assert.rejects(() => capture.captureWindow({ id: '0x3', x: 0, y: 0, width: 100, height: -5 }), /no usable geometry/)
})

test('capture: a tiny region never asks ffmpeg for an invalid scale', async () => {
  const { capture, jpegCalls } = makeCapture()
  await capture.captureWindow({ id: '0x1', x: 0, y: 0, width: 10, height: 10 }, { width: 1568 })
  assert.equal(jpegCalls[0].width, 64)
})
