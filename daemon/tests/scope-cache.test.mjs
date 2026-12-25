import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
process.env.VAHTI_DATA_DIR = mkdtempSync(join(tmpdir(), 'vahti-scope-cache-'))
after(() => rmSync(process.env.VAHTI_DATA_DIR, { recursive: true, force: true }))
const { open, addItems, now } = await import('../lib/db.mjs')
const { readScope, authorization, permits } = await import('../lib/authorization.mjs')
const { forget } = await import('../lib/privacy.mjs')

const ids = (db, auth) => readScope(db, auth).prepare('select id from items order by id').all().map((r) => r.id)
const message = (id, source, thread) => ({ id, source, thread, sender: thread, fromMe: false, ts: now(), text: `Library return for ${thread}`, meta: {} })

test('the cached scope follows new messages, Forget and a changed off-list at once', () => {
  const db = open(':memory:')
  try {
    addItems(db, [message('a', 'whatsapp', 'Nika'), message('b', 'whatsapp', 'Filip'), message('c', 'imessage', 'Tea')])
    const all = authorization(null, [])
    assert.deepEqual(ids(db, all), ['a', 'b', 'c'])
    assert.deepEqual(ids(db, all), ['a', 'b', 'c'], 'a repeated read uses the same answer')
    addItems(db, [message('d', 'whatsapp', 'Borna')])
    assert.deepEqual(ids(db, all), ['a', 'b', 'c', 'd'], 'a new message is readable at once')
    forget(db, { id: 'b' })
    assert.deepEqual(ids(db, all), ['a', 'c', 'd'], 'a forgotten message disappears at once')
    assert.deepEqual(ids(db, authorization(null, ['whatsapp'])), ['c'], 'a switched off source disappears at once')
    assert.deepEqual(ids(db, all), ['a', 'c', 'd'])
  } finally { db.close() }
})

test('the kept list follows another process, writes taken back, a rewritten row and numbers no longer kept', () => {
  const db = open(), other = open()
  try {
    const all = authorization(null, []), noSlack = authorization(null, ['screen'])
    addItems(db, [message('a', 'whatsapp', 'Nika'), message('b', 'notifications', 'Filip')])
    assert.deepEqual([ids(db, all), ids(db, noSlack)], [['a', 'b'], ['a', 'b']])
    other.prepare("update items set meta = '{\"app\":\"slack\"}' where id = 'b'").run()
    assert.deepEqual([ids(db, all), ids(db, noSlack)], [['a', 'b'], ['a']], 'a row that turns out to be from a switched off app goes')
    db.exec('begin')
    db.prepare("insert into items (id, source, thread, sender, from_me, ts, text) values ('c', 'whatsapp', 'Tea', 'Tea', 0, 1, 'Hi')").run()
    assert.deepEqual(ids(db, all), ['a', 'b', 'c'])
    db.exec('rollback')
    addItems(other, [message('d', 'whatsapp', 'Borna')])
    assert.deepEqual(ids(db, all), ['a', 'b', 'd'], 'what was taken back is gone and what took its number is there')
    addItems(other, [message('e', 'whatsapp', 'Iva'), message('f', 'whatsapp', 'Jan')])
    other.prepare("delete from items where id = 'a'").run()
    other.exec('delete from scope_changes where seq < (select max(seq) from scope_changes)')
    assert.deepEqual(ids(db, all), ['b', 'd', 'e', 'f'])
    forget(other, { source: 'whatsapp', thread: 'Iva' })
    assert.deepEqual(ids(db, all), ['b', 'd', 'f'], 'Forget in another process counts at once')
  } finally { db.close(); other.close() }
})

test('a reader that may not see everything gets neither Vahti\'s reasons nor what was settled for it', () => {
  const db = open(':memory:')
  try {
    addItems(db, [message('a', 'whatsapp', 'Nika'), message('b', 'whatsapp', 'Filip')])
    const settle = db.prepare('insert into task_state (item_id, status, changed_at, reason) values (?, ?, ?, ?)')
    settle.run('a', 'done', now(), 'Tea wrote that it is returned'); settle.run('b', 'handled', now(), 'Tea did it')
    const read = (auth) => readScope(db, auth).prepare('select item_id, status, reason from task_state order by item_id').all().map((r) => ({ ...r }))
    assert.equal(read(authorization(null, [])).length, 2)
    assert.deepEqual(read(authorization(null, ['imessage'])), [{ item_id: 'a', status: 'done', reason: null }])
  } finally { db.close() }
})

test('many different scopes leave only a few cached tables behind', () => {
  const db = open(':memory:')
  try {
    addItems(db, [message('a', 'whatsapp', 'Nika')])
    for (const off of ['mail', 'calls', 'imessage', 'screen', 'git', 'browser', 'discord']) assert.deepEqual(ids(db, authorization(null, [off])), ['a'])
    assert.equal(db.prepare("select count(*) n from temp.sqlite_master where name like 'vahti_scope_%' and type = 'table'").get().n, 4)
  } finally { db.close() }
})

test('an allowed list leaves everything else out', () => {
  assert.equal(permits(authorization(null, []), 'mail'), true)
  assert.equal(permits(authorization(['mail'], []), 'mail'), true)
  assert.equal(permits(authorization(['mail'], []), 'whatsapp'), false)
  assert.equal(permits(authorization(['mail'], ['mail']), 'mail'), false)
  for (const bad of ["mail') or 1", 'Mail', '', 7]) assert.throws(() => authorization([bad], []), /INVALID_AUTHORIZATION/, String(bad))
  const db = open(':memory:')
  try {
    addItems(db, [message('a', 'whatsapp', 'Nika'), message('b', 'imessage', 'Filip')])
    db.prepare("insert into task_state (item_id, status, changed_at, reason) values ('b', 'done', ?, 'Tea wrote so')").run(now())
    const reader = readScope(db, authorization(['imessage'], []))
    assert.deepEqual(reader.prepare('select id from items').all().map((r) => r.id), ['b'])
    assert.equal(reader.prepare('select reason from task_state').get().reason, null)
  } finally { db.close() }
})
