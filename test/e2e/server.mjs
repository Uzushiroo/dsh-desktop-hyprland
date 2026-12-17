#!/usr/bin/env node
// Harness e2e de input para dsh-desktop: servidor HTTP local + registro de eventos.
// Sin dependencias npm (Node >= 20, ESM).
//
//   node test/e2e/server.mjs [--port 8791] [--out <eventos.jsonl>] [--host 127.0.0.1] [--verbose]
//
// Rutas:
//   GET  /           public/index.html (la página de pruebas)
//   POST /event      agrega un evento JSON (lo escribe como línea JSONL en --out)
//   GET  /events     devuelve la lista de eventos como JSON
//   POST /reset      borra los eventos en memoria, trunca el archivo y reinicia seq
//
// El archivo --out se trunca al arrancar: cada corrida empieza limpia.
// Cierre limpio con Ctrl-C / SIGTERM.

import { createServer } from 'node:http'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const INDEX_HTML = resolve(HERE, 'public/index.html')
const DEFAULT_PORT = 8791
const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_OUT = resolve(HERE, '.out/events.jsonl')
const MAX_BODY_BYTES = 256 * 1024

function usage() {
  return `Uso: node test/e2e/server.mjs [opciones]

Opciones:
  -p, --port <n>     puerto TCP 0..65535 (default ${DEFAULT_PORT}; 0 = lo elige el sistema)
      --host <addr>  interfaz de escucha (default ${DEFAULT_HOST})
  -o, --out <path>   archivo JSONL de eventos (default: <test/e2e>/.out/events.jsonl; si lo pasás, relativo a cwd)
  -v, --verbose      loguear cada evento recibido por stdout
  -h, --help         mostrar esta ayuda

Rutas HTTP:
  GET  /             página de pruebas (public/index.html)
  POST /event        agrega un evento JSON: {type: "...", ...}
  GET  /events       lista de eventos (JSON array)
  POST /reset        limpia eventos en memoria y trunca el archivo`
}

function fail(message) {
  console.error(`error: ${message}\n`)
  console.error(usage())
  process.exit(2)
}

function parseArgs(argv) {
  const opts = { port: DEFAULT_PORT, host: DEFAULT_HOST, out: DEFAULT_OUT, verbose: false, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') {
      opts.help = true
      continue
    }
    if (arg === '-v' || arg === '--verbose') {
      opts.verbose = true
      continue
    }
    const match = /^(--port|-p|--host|--out|-o)(?:=(.*))?$/.exec(arg)
    if (match) {
      let value = match[2]
      if (value === undefined) {
        value = argv[i + 1]
        if (value === undefined) fail(`falta el valor para ${match[1]}`)
        i += 1
      }
      if (match[1] === '--port' || match[1] === '-p') {
        if (!/^\d+$/.test(value)) fail(`--port inválido: ${value}`)
        const port = Number(value)
        if (port > 65535) fail(`--port fuera de rango (0..65535): ${value}`)
        opts.port = port
      } else if (match[1] === '--host') {
        if (value.length === 0) fail('--host vacío')
        opts.host = value
      } else {
        if (value.length === 0) fail('--out vacío')
        opts.out = resolve(process.cwd(), value)
      }
      continue
    }
    fail(`opción desconocida: ${arg}`)
  }
  return opts
}

const opts = parseArgs(process.argv.slice(2))
if (opts.help) {
  console.log(usage())
  process.exit(0)
}

// ---------------------------------------------------------------------------
// Estado en memoria + archivo JSONL
// ---------------------------------------------------------------------------

/** @type {Array<Record<string, any>>} */
const events = []
const outPath = opts.out

function ensureOutDir() {
  mkdirSync(dirname(outPath), { recursive: true })
}

try {
  ensureOutDir()
  writeFileSync(outPath, '')
} catch (error) {
  console.error(`error: no se pudo preparar el archivo de eventos ${outPath}: ${error.message}`)
  process.exit(1)
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

function send(res, status, headers, body) {
  res.writeHead(status, {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  })
  res.end(body)
}

function sendJson(res, status, value, headers = {}) {
  const body = JSON.stringify(value)
  send(
    res,
    status,
    {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      ...headers,
    },
    body,
  )
}

function serveIndex(req, res) {
  let html
  try {
    html = readFileSync(INDEX_HTML)
  } catch (error) {
    return sendJson(res, 500, { error: 'index_unavailable', detail: error.code ?? error.message })
  }
  send(
    res,
    200,
    { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': html.length },
    req.method === 'HEAD' ? '' : html,
  )
}

function readBody(req, limit) {
  return new Promise((resolvePromise, reject) => {
    const chunks = []
    let size = 0
    let tooLarge = false
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        tooLarge = true
        chunks.length = 0
        return
      }
      if (!tooLarge) chunks.push(chunk)
    })
    req.on('end', () => {
      if (tooLarge) {
        reject(Object.assign(new Error('body too large'), { code: 'BODY_TOO_LARGE' }))
        return
      }
      resolvePromise(Buffer.concat(chunks).toString('utf8'))
    })
    req.on('error', reject)
    req.on('aborted', () => reject(Object.assign(new Error('request aborted'), { code: 'ABORTED' })))
  })
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

async function handleEvent(req, res) {
  let raw
  try {
    raw = await readBody(req, MAX_BODY_BYTES)
  } catch (error) {
    if (error.code === 'BODY_TOO_LARGE') {
      return sendJson(res, 413, { error: 'payload_too_large', maxBytes: MAX_BODY_BYTES })
    }
    return // cliente cortó; no hay a quién responder
  }

  let data
  try {
    data = JSON.parse(raw)
  } catch {
    return sendJson(res, 400, { error: 'invalid_json' })
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return sendJson(res, 400, { error: 'event_must_be_object' })
  }
  if (typeof data.type !== 'string' || data.type.length === 0) {
    return sendJson(res, 400, { error: 'event_type_required' })
  }

  // seq y recv los pone el servidor (no se pueden pisar desde el cliente).
  const entry = { ...data, seq: events.length + 1, recv: new Date().toISOString() }
  try {
    appendFileSync(outPath, `${JSON.stringify(entry)}\n`)
  } catch (error) {
    return sendJson(res, 500, { error: 'write_failed', detail: error.code ?? error.message })
  }
  events.push(entry)
  if (opts.verbose) console.log(`[#${entry.seq}] ${entry.type}${entry.target ? ` → ${entry.target}` : ''}`)
  sendJson(res, 200, { ok: true, seq: entry.seq, count: events.length })
}

function handleReset(res) {
  const cleared = events.length
  events.length = 0
  try {
    ensureOutDir()
    writeFileSync(outPath, '')
  } catch (error) {
    return sendJson(res, 500, { error: 'write_failed', detail: error.code ?? error.message })
  }
  console.log(`reset: ${cleared} evento(s) borrado(s) · ${outPath}`)
  sendJson(res, 200, { ok: true, cleared })
}

async function handle(req, res) {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  const pathname = url.pathname
  const method = req.method ?? 'GET'

  if (pathname === '/' || pathname === '/index.html') {
    if (method !== 'GET' && method !== 'HEAD') {
      return sendJson(res, 405, { error: 'method_not_allowed', allow: 'GET, HEAD' }, { Allow: 'GET, HEAD' })
    }
    return serveIndex(req, res)
  }
  if (pathname === '/events') {
    if (method !== 'GET' && method !== 'HEAD') {
      return sendJson(res, 405, { error: 'method_not_allowed', allow: 'GET, HEAD' }, { Allow: 'GET, HEAD' })
    }
    const body = JSON.stringify(events)
    return send(
      res,
      200,
      {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'X-Event-Count': String(events.length),
      },
      method === 'HEAD' ? '' : body,
    )
  }
  if (pathname === '/event') {
    if (method !== 'POST') {
      return sendJson(res, 405, { error: 'method_not_allowed', allow: 'POST' }, { Allow: 'POST' })
    }
    return handleEvent(req, res)
  }
  if (pathname === '/reset') {
    if (method !== 'POST') {
      return sendJson(res, 405, { error: 'method_not_allowed', allow: 'POST' }, { Allow: 'POST' })
    }
    return handleReset(res)
  }
  if (pathname === '/favicon.ico') {
    res.writeHead(204, { 'Cache-Control': 'no-store' })
    res.end()
    return
  }
  return sendJson(res, 404, { error: 'not_found', path: pathname })
}

// ---------------------------------------------------------------------------
// Servidor
// ---------------------------------------------------------------------------

const server = createServer((req, res) => {
  handle(req, res).catch((error) => {
    console.error(`error interno: ${error?.stack ?? error}`)
    if (!res.headersSent) sendJson(res, 500, { error: 'internal_error' })
    else res.destroy()
  })
})

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`error: ${opts.host}:${opts.port} ya está en uso. Probá con otro --port.`)
  } else if (error.code === 'EACCES') {
    console.error(`error: permiso denegado para escuchar en ${opts.host}:${opts.port}.`)
  } else {
    console.error(`error: ${error.message}`)
  }
  process.exit(1)
})

let closing = false
function shutdown(signal) {
  if (closing) return
  closing = true
  console.log(`\n${signal}: cerrando…`)
  const finish = () => {
    console.log(`e2e harness: cierre limpio · ${events.length} evento(s) en ${outPath}`)
    process.exit(0)
  }
  const timer = setTimeout(finish, 1500)
  server.close(() => {
    clearTimeout(timer)
    finish()
  })
  // Cortar conexiones keep-alive para que close() no se quede esperando.
  server.closeAllConnections?.()
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))

server.listen(opts.port, opts.host, () => {
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : opts.port
  const base = `http://${opts.host}:${port}`
  console.log('e2e harness · dsh-desktop')
  console.log(`  URL      ${base}/`)
  console.log(`  página   ${INDEX_HTML}`)
  console.log('  rutas    POST /event · GET /events · POST /reset')
  console.log(`  JSONL    ${outPath} (truncado al arrancar)`)
  console.log('  cierre   Ctrl-C / SIGTERM')
  if (opts.host !== '127.0.0.1' && opts.host !== 'localhost' && opts.host !== '::1') {
    console.log(`  aviso    escuchando fuera de loopback (${opts.host})`)
  }
})
