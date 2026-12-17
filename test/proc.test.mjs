import test from 'node:test'
import assert from 'node:assert/strict'
import { run, runBuffer, runWithInput, sleep, spawnCollect } from '../src/proc.js'

test('proc: run returns stdout and rejects non-zero exits with stderr', async () => {
  const out = await run(process.execPath, ['-e', 'process.stdout.write("hola")'])
  assert.equal(out, 'hola')
  await assert.rejects(
    () => run(process.execPath, ['-e', 'process.stderr.write("boom"); process.exit(3)']),
    error => /exited with code 3: boom/.test(error.message),
  )
})

test('proc: a missing binary reports a clear ENOENT error', async () => {
  await assert.rejects(() => run('dsh-desktop-definitely-not-a-binary', []), error => error.code === 'ENOENT' && /not installed or not on PATH/.test(error.message))
})

test('proc: timeout kills the child and rejects', async () => {
  const started = Date.now()
  await assert.rejects(
    () => run(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], { timeoutMs: 150 }),
    error => /exceeded 150 ms/.test(error.message),
  )
  assert.ok(Date.now() - started < 2000)
})

test('proc: abort kills the child promptly with an AbortError', async () => {
  const controller = new AbortController()
  setTimeout(() => controller.abort(), 50)
  const started = Date.now()
  await assert.rejects(
    () => run(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], { signal: controller.signal }),
    error => error.name === 'AbortError' && error.code === 'ABORTED',
  )
  assert.ok(Date.now() - started < 2000)
  // already-aborted signals reject before spawning
  const aborted = new AbortController()
  aborted.abort()
  await assert.rejects(() => run(process.execPath, ['-e', '0'], { signal: aborted.signal }), error => error.code === 'ABORTED')
})

test('proc: maxBuffer protects against runaway output', async () => {
  await assert.rejects(
    () => run(process.execPath, ['-e', 'process.stdout.write("x".repeat(2000))'], { maxBuffer: 100 }),
    error => /more than 100 bytes/.test(error.message),
  )
})

test('proc: runWithInput feeds stdin and returns a Buffer', async () => {
  const result = await runWithInput(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], Buffer.from('hola ñ'))
  assert.ok(Buffer.isBuffer(result))
  assert.equal(result.toString('utf8'), 'hola ñ')
})

test('proc: runBuffer returns raw bytes', async () => {
  const bytes = await runBuffer(process.execPath, ['-e', 'process.stdout.write(Buffer.from([0, 1, 2, 255]))'])
  assert.deepEqual([...bytes], [0, 1, 2, 255])
})

test('proc: sleep resolves and is cancellable', async () => {
  await sleep(5)
  await sleep(0)
  const controller = new AbortController()
  setTimeout(() => controller.abort(), 20)
  const started = Date.now()
  await assert.rejects(() => sleep(5000, controller.signal), error => error.name === 'AbortError')
  assert.ok(Date.now() - started < 1000)
  const aborted = new AbortController()
  aborted.abort()
  await assert.rejects(() => sleep(10, aborted.signal), error => error.name === 'AbortError')
  // sleep(0) still honours an already-aborted signal
  await assert.rejects(() => sleep(0, aborted.signal), error => error.name === 'AbortError')
})

test('proc: spawnCollect honours env and returns empty output when the child prints nothing', async () => {
  assert.equal(await run(process.execPath, ['-e', 'process.stdout.write(process.env.DSH_TEST_VALUE ?? "")'], { env: { ...process.env, DSH_TEST_VALUE: 'valor' } }), 'valor')
  assert.equal(await spawnCollect(process.execPath, ['-e', '0']), '')
})
