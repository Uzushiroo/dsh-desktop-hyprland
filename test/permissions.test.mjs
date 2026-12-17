import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createPermissionStore, defaultPermissionsPath } from '../src/permissions.js'
import { tempDir } from './helpers.mjs'

function makeStore(dir, now = () => 1700000000000) {
  return createPermissionStore({ filePath: join(dir, 'storages', 'dsh-desktop-permissions.json'), now })
}

test('permissions: session grants are scoped to the agent session', () => {
  const dir = tempDir()
  const store = makeStore(dir)
  assert.equal(store.check('s1', 'firefox'), undefined)
  store.allowSession('s1', { key: 'Firefox', name: 'firefox', exe: '/usr/lib/firefox' })
  assert.equal(store.check('s1', 'firefox'), 'allow')
  assert.equal(store.check('s2', 'firefox'), undefined)
  store.denySession('s2', { key: 'firefox', name: 'firefox' })
  assert.equal(store.check('s2', 'firefox'), 'deny')
  assert.equal(store.check('s1', 'firefox'), 'allow')
  const list = store.list()
  assert.equal(list.length, 1)
  // s1 allowed and s2 denied the same app: the panel shows the restrictive
  // decision; revoking clears both.
  assert.equal(list[0].decision, 'deny')
  assert.equal(list[0].scope, 'session')
  assert.equal(store.revoke('firefox'), true)
  assert.equal(store.check('s1', 'firefox'), undefined)
  assert.equal(store.check('s2', 'firefox'), undefined)
})

test('permissions: always allow persists atomically with mode 0600 and survives a new store', () => {
  const dir = tempDir()
  const store = makeStore(dir)
  store.allowAlways('s1', { key: 'Blender', name: 'Blender', exe: '/usr/bin/blender' })
  const path = join(dir, 'storages', 'dsh-desktop-permissions.json')
  const stat = statSync(path)
  assert.equal(stat.mode & 0o777, 0o600)
  const parsed = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(parsed.version, 1)
  assert.deepEqual(parsed.apps.blender, { name: 'Blender', exe: '/usr/bin/blender', decision: 'allow', updatedAt: 1700000000000 })

  const reopened = makeStore(dir)
  assert.equal(reopened.check('another-session', 'blender'), 'allow')
  const list = reopened.list()
  assert.equal(list[0].scope, 'always')
  assert.equal(list[0].decision, 'allow')
  assert.equal(list[0].exe, '/usr/bin/blender')
})

test('permissions: always deny persists and denies new sessions', () => {
  const dir = tempDir()
  const store = makeStore(dir)
  store.denyAlways('s1', { key: 'foot', name: 'foot' })
  assert.equal(store.check('s1', 'foot'), 'deny')
  const reopened = makeStore(dir)
  assert.equal(reopened.check('s9', 'foot'), 'deny')
  assert.equal(store.list()[0].decision, 'deny')
  assert.equal(store.list()[0].scope, 'always')
})

test('permissions: revoke removes session and persistent decisions; reset clears everything', () => {
  const dir = tempDir()
  const store = makeStore(dir)
  store.allowAlways('s1', { key: 'firefox', name: 'firefox' })
  store.allowSession('s2', { key: 'foot', name: 'foot' })
  store.denySession('s1', { key: 'blender', name: 'Blender' })
  assert.equal(store.revoke('firefox'), true)
  assert.equal(store.check('s1', 'firefox'), undefined)
  assert.equal(store.check('s2', 'firefox'), undefined)
  assert.equal(store.revoke('firefox'), false)
  assert.equal(store.revoke('foot'), true)
  assert.equal(store.check('s2', 'foot'), undefined)
  assert.deepEqual(store.list().map(entry => entry.key), ['blender'])
  assert.equal(store.reset(), true)
  assert.deepEqual(store.list(), [])
  assert.equal(store.check('s1', 'blender'), undefined)
  const reopened = makeStore(dir)
  assert.deepEqual(reopened.list(), [])
})

test('permissions: a corrupt or wrong-shaped file behaves as empty without throwing', () => {
  const dir = tempDir()
  const path = join(dir, 'storages', 'dsh-desktop-permissions.json')
  const store = makeStore(dir)
  store.allowAlways('s1', { key: 'firefox', name: 'firefox' })
  writeFileSync(path, '{not json')
  const reopened = makeStore(dir)
  assert.deepEqual(reopened.list(), [])
  writeFileSync(path, JSON.stringify({ version: 1, apps: [] }))
  reopened.reload()
  assert.deepEqual(reopened.list(), [])
  writeFileSync(path, JSON.stringify({ version: 1, apps: { x: { decision: 'weird' } } }))
  reopened.reload()
  assert.equal(reopened.check('s1', 'x'), undefined)
})

test('permissions: list merges session and persistent entries; persistent scope wins', () => {
  const dir = tempDir()
  const store = makeStore(dir)
  store.allowAlways('s1', { key: 'firefox', name: 'firefox' })
  store.allowSession('s2', { key: 'foot', name: 'foot' })
  store.denySession('s3', { key: 'firefox', name: 'firefox' })
  const list = store.list()
  assert.deepEqual(list.map(entry => [entry.key, entry.decision, entry.scope]), [
    ['firefox', 'allow', 'always'],
    ['foot', 'allow', 'session'],
  ])
  // a session denial does not override a persistent allow
  assert.equal(store.check('s3', 'firefox'), 'deny')
  assert.equal(store.check('s4', 'firefox'), 'allow')
})

test('permissions: default path honours DSH_HOME and falls back to ~/.dsh', () => {
  assert.equal(defaultPermissionsPath({ DSH_HOME: '/home/x/.dsh-alt' }), '/home/x/.dsh-alt/storages/dsh-desktop-permissions.json')
  assert.match(defaultPermissionsPath({}), /\/\.dsh\/storages\/dsh-desktop-permissions\.json$/)
})

test('permissions: malformed entries are ignored instead of crashing the panel', () => {
  const dir = tempDir()
  const path = join(dir, 'storages', 'dsh-desktop-permissions.json')
  mkdirSync(join(dir, 'storages'), { recursive: true })
  const store = makeStore(dir)
  writeFileSync(path, JSON.stringify({ version: 1, apps: { x: null, y: { decision: 'weird', name: 'Yed' }, z: { decision: 'allow', name: 'Zed' } } }))
  store.reload()
  const list = store.list()
  assert.deepEqual(list.map(entry => [entry.key, entry.name]), [['z', 'Zed']])
  assert.equal(store.check('s1', 'x'), undefined)
  assert.equal(store.check('s1', 'z'), 'allow')
})

test('permissions: a failed persistent write rolls back instead of granting in memory', () => {
  const dir = tempDir()
  const path = join(dir, 'storages', 'dsh-desktop-permissions.json')
  const store = makeStore(dir)
  store.allowAlways('s1', { key: 'firefox', name: 'firefox' })
  const storageDir = join(dir, 'storages')
  chmodSync(storageDir, 0o500)
  try {
    assert.throws(() => store.allowAlways('s2', { key: 'foot', name: 'foot' }), error => error.code === 'PERMISSIONS_WRITE_FAILED')
    assert.equal(store.check('s2', 'foot'), undefined)
    assert.throws(() => store.revoke('firefox'), error => error.code === 'PERMISSIONS_WRITE_FAILED')
    assert.equal(store.check('s1', 'firefox'), 'allow')
    assert.deepEqual(store.list().map(entry => entry.key), ['firefox'])
    assert.throws(() => store.reset(), error => error.code === 'PERMISSIONS_WRITE_FAILED')
    assert.equal(store.check('s1', 'firefox'), 'allow')
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')).apps.firefox.decision, 'allow')
  } finally {
    chmodSync(storageDir, 0o700)
  }
})
