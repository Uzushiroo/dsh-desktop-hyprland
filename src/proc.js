/**
 * Bounded execution of system binaries.
 *
 * Every command has a timeout, a maximum buffer and an optional AbortSignal.
 * A hung `grim` or `ffmpeg`, or a cancelled tool call, cannot hang the tool or
 * the Harness process. No shell is ever used: argv is always passed as an
 * array, so model text is never interpreted as shell syntax.
 *
 * @module dsh-desktop-hyprland/proc
 */
import { spawn } from 'node:child_process'

const DEFAULT_TIMEOUT_MS = 15000
const DEFAULT_MAX_BUFFER = 64 * 1024 * 1024

function abortError() {
  const error = new Error('operation cancelled')
  error.name = 'AbortError'
  error.code = 'ABORTED'
  return error
}

/**
 * Spawn one command and collect its output with timeout, buffer cap and
 * cooperative cancellation.
 * @param {string} file - binary to execute.
 * @param {string[]} args - already separated arguments.
 * @param {object} [options]
 * @param {Buffer|string} [options.input] - stdin payload.
 * @param {number} [options.timeoutMs]
 * @param {number} [options.maxBuffer]
 * @param {'utf8'|'buffer'} [options.encoding]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {AbortSignal} [options.signal]
 * @returns {Promise<string|Buffer>}
 */
export function spawnCollect(file, args, options = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER
  const encoding = options.encoding ?? 'utf8'
  const signal = options.signal

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError())
      return
    }

    let settled = false
    let child
    try {
      child = spawn(file, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: options.env ?? process.env,
      })
    } catch (error) {
      reject(error)
      return
    }

    const chunks = []
    const errors = []
    let size = 0
    let timer

    const cleanup = () => {
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
      signal?.removeEventListener('abort', onAbort)
    }
    const kill = () => {
      try {
        child.kill('SIGKILL')
      } catch {
        // already gone
      }
    }
    const finish = (error, value) => {
      if (settled) return
      settled = true
      cleanup()
      if (error === null) resolve(value)
      else reject(error)
    }
    const abort = () => {
      kill()
      finish(abortError(), undefined)
    }
    const onAbort = () => abort()

    timer = setTimeout(() => {
      kill()
      finish(new Error(`${file} exceeded ${timeoutMs} ms`), undefined)
    }, timeoutMs)
    timer.unref?.()
    signal?.addEventListener('abort', onAbort, { once: true })

    const append = (target, chunk) => {
      size += chunk.length
      if (size > maxBuffer) {
        kill()
        finish(new Error(`${file} produced more than ${maxBuffer} bytes of output`), undefined)
        return
      }
      target.push(chunk)
    }

    child.stdout?.on('data', chunk => append(chunks, Buffer.from(chunk)))
    child.stderr?.on('data', chunk => append(errors, Buffer.from(chunk)))
    child.on('error', error => {
      if (error?.code === 'ENOENT') {
        const missing = new Error(`${file} is not installed or not on PATH`)
        missing.code = 'ENOENT'
        finish(missing, undefined)
        return
      }
      finish(error, undefined)
    })
    child.on('close', code => {
      if (settled) return
      const stdout = Buffer.concat(chunks)
      const stderr = Buffer.concat(errors).toString('utf8').trim()
      if (code !== 0) {
        const error = new Error(`${file} exited with code ${code}${stderr === '' ? '' : `: ${stderr.slice(0, 400)}`}`)
        error.code = code
        error.stderr = stderr
        error.stdout = stdout
        finish(error, undefined)
        return
      }
      finish(null, encoding === 'buffer' ? stdout : stdout.toString('utf8'))
    })

    child.stdin?.on('error', () => {})
    if (options.input !== undefined) child.stdin?.end(options.input)
    else child.stdin?.end()
  })
}

/**
 * Run a command and return its stdout as text.
 * @param {string} file
 * @param {string[]} args
 * @param {object} [options]
 * @returns {Promise<string>}
 */
export function run(file, args, options = {}) {
  return spawnCollect(file, args, { ...options, encoding: 'utf8' })
}

/**
 * Run a command and return its stdout as a Buffer.
 * @param {string} file
 * @param {string[]} args
 * @param {object} [options]
 * @returns {Promise<Buffer>}
 */
export async function runBuffer(file, args, options = {}) {
  const stdout = await spawnCollect(file, args, { ...options, encoding: 'buffer' })
  return Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout)
}

/**
 * Run a command feeding stdin and return stdout as a Buffer.
 * @param {string} file
 * @param {string[]} args
 * @param {Buffer|string} input
 * @param {object} [options]
 * @returns {Promise<Buffer>}
 */
export async function runWithInput(file, args, input, options = {}) {
  const stdout = await spawnCollect(file, args, { ...options, input, encoding: 'buffer' })
  return Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout)
}

/**
 * Bounded sleep, cancellable through AbortSignal.
 * @param {number} ms
 * @param {AbortSignal} [signal]
 * @returns {Promise<void>}
 */
export function sleep(ms, signal) {
  if (ms <= 0) {
    if (signal?.aborted) return Promise.reject(abortError())
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortError())
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    if (signal?.aborted) return onAbort()
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
