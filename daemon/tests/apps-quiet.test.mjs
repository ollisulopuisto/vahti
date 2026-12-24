import './owner.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
const { open, now } = await import('../lib/db.mjs')
const { dataDir } = await import('../lib/config.mjs')
const { keepsClipboard, newApps, quietOf, writeLists } = await import('../lib/apps.mjs')
const { changedCode, installed, SECOND } = await import('../lib/second.mjs')
const { ingest } = await import('../lib/server.mjs')

function vault(t, rows) {
  const db = open(':memory:'); t.after(() => db.close())
  if (rows) {
    db.exec('create table apps (bundle text primary key, name text, path text, category text, kind text, confidence real, electron integer, route text, checked_at integer)')
    for (const [bundle, kind, route] of rows) db.prepare('insert into apps (bundle, kind, route) values (?, ?, ?)').run(bundle, kind, route)
  }
  return db
}
const copied = (app, name, text = `copied in ${name}`) => ({ source: 'clipboard', thread: name, text, ts: now(), meta: { app } })
const quietList = (db) => { writeLists(db); return JSON.parse(readFileSync(join(dataDir, 'quiet-apps.json'), 'utf8')) }

test('what is copied in a banking or password app is not kept, even before a scan has seen the app', (t) => {
  const db = vault(t, [['com.example.notes', 'work', 'usage'], ['com.example.money', 'finance', 'never']])
  const kept = (...items) => ingest(db, { items })
  assert.equal(kept(copied('com.example.notes', 'Notes')), 1)
  assert.equal(kept(copied('com.example.money', 'Money')), 0, 'the app may still be on its older list')
  assert.equal(kept(copied('fi.example.new', 'S-Pankki')), 0, 'installed today')
  assert.equal(kept(copied('com.bitwarden.desktop', 'Bitwarden')), 0)
  assert.equal(keepsClipboard(db, undefined, undefined), true)
})

test('before the first scan nothing copied is kept', (t) => {
  assert.equal(ingest(vault(t), { items: [copied('com.example.notes', 'Notes')] }), 0)
})

test('an app the lists do not know has them made again, once; Finder does not', (t) => {
  const db = vault(t, [])
  assert.equal(keepsClipboard(db, 'com.apple.finder', 'Finder'), true)
  assert.equal(newApps(), false)
  assert.equal(keepsClipboard(db, 'com.example.new', 'New'), true)
  assert.equal(newApps(), true)
})

// d1's own files, as they would be on disk, under the hashes Vahti ships.
const list = readFileSync(new URL('../sidecar/d1-model.sha256', import.meta.url), 'utf8').trim().split('\n').map((l) => l.split('  '))

test('every file of d1 that runs has a hash, and any other content is noticed', (t) => {
  assert.ok(list.length > 20)
  for (const [hash, file] of list) { assert.match(hash, /^[a-f0-9]{64}$/); assert.match(file, /^[\w.]+\.(py|json)$/) }
  const files = list.map(([, file]) => file)
  // config.json names the classes to load; they and what they import are all on the list.
  for (const file of ['config.json', 'modeling_d1_lfm3_vl.py', 'native_lfm3_vl.py', 'lfm3.py', 'runner.py', 'prompt.py']) assert.ok(files.includes(file), file)
  const dir = join(dataDir, 'model-code'); mkdirSync(dir, { recursive: true }); t.after(() => rmSync(dir, { recursive: true }))
  const code = [['a.py', 'print(1)'], ['b.py', 'print(2)']].map(([file, text]) => { writeFileSync(join(dir, file), text); return [createHash('sha256').update(text).digest('hex'), file] })
  assert.deepEqual(changedCode(dir, code), [])
  writeFileSync(join(dir, 'b.py'), 'print(3)')
  assert.deepEqual(changedCode(dir, code), ['b.py'])
  rmSync(join(dir, 'a.py'))
  assert.deepEqual(changedCode(dir, code), ['a.py', 'b.py'])
})

test('d1 with other code counts as not installed, so it is not started and Setup offers it again', (t) => {
  mkdirSync(dirname(SECOND.python), { recursive: true }); writeFileSync(SECOND.python, '')
  mkdirSync(SECOND.model, { recursive: true }); writeFileSync(join(SECOND.model, 'model.safetensors'), '')
  t.after(() => { rmSync(SECOND.model, { recursive: true }); rmSync(SECOND.python) })
  for (const [, file] of list) writeFileSync(join(SECOND.model, file), 'import os')
  assert.equal(installed(), false)
})

test('without d1, an app nobody can classify is still read', (t) => {
  const db = vault(t, [['com.example.odd', null, null], ['com.example.money', 'finance', 'never']])
  assert.deepEqual(quietList(db), ['com.example.money'])
  assert.equal(keepsClipboard(db, 'com.example.odd', 'Odd'), true)
})

test('with d1, an app it has yet to classify waits for the answer', () => {
  const rows = [{ bundle: 'com.example.odd', kind: null, route: null }, { bundle: 'com.example.notes', kind: 'work', route: 'usage' }, { bundle: 'com.example.money', kind: 'finance', route: 'never' }]
  assert.deepEqual(quietOf(rows, () => true).map((r) => r.bundle), ['com.example.odd', 'com.example.money'])
  assert.deepEqual(quietOf(rows, () => false).map((r) => r.bundle), ['com.example.money'])
})
