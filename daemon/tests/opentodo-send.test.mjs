import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'vahti-opentodo-send-'))
process.env.VAHTI_DATA_DIR = dir
writeFileSync(join(dir, 'config.json'), JSON.stringify({ me: 'Sam', fullName: 'Sam', languages: ['English'], workRoots: [] }))
after(() => rmSync(dir, { recursive: true, force: true }))
const { open, addItems, now } = await import('../lib/db.mjs')
const { connectOpentodo, disconnectOpentodo, mayWrite, noteWrite, opentodoWrite } = await import('../lib/opentodo.mjs')
const { payloadFor, sendCard } = await import('../lib/opentodo-send.mjs')
const { markTask, tasks } = await import('../lib/tasks.mjs')

const server = 'https://todo.example.test/ot'
const token = 'ot_fakefixturetoken0123456789'
const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
const refusal = (status, code) => json({ error: { code, message: 'no' } }, status)

// Answers like OpenTodo: one task per idempotency key, and the stored task when a key comes back.
function fake({ scope = 'full', auth = {}, encrypted = false } = {}) {
  const made = new Map(), posts = []
  const state = { made, posts, scope, auth, encrypted, answer: null }
  state.fetcher = async (url, init) => {
    assert.equal(init.redirect, 'error'); assert.equal(init.headers.Authorization, `Bearer ${token}`)
    if (init.method === 'GET') {
      assert.equal(url, `${server}/api/v1/me`)
      return json({ encryption: { enabled: state.encrypted }, auth: { scope: state.scope, ...state.auth } })
    }
    assert.equal(url, `${server}/api/v1/tasks?default_reminder=true`)
    const key = init.headers['Idempotency-Key']
    assert.match(key, /^[A-Za-z0-9._:-]{1,128}$/)
    posts.push({ key, body: JSON.parse(init.body) })
    if (state.answer) return state.answer(key)
    if (made.has(key)) return json(made.get(key))
    made.set(key, { id: `t${made.size + 1}`, ...JSON.parse(init.body) })
    return json(made.get(key), 201)
  }
  return state
}
function vault(t) { const db = open(':memory:'); t.after(() => db.close()); return db }
function card(db, id, { source = 'whatsapp', due = '', when = null, url = null } = {}) {
  addItems(db, [{ id, source, thread: 'Mia', sender: 'Mia', fromMe: false, ts: now() - 3600, text: `quoted words ${id}`, url }])
  db.prepare("insert into tags (item_id, is_task, due, when_words, summary, model, tagged_at, card, confirmed) values (?, 1, ?, ?, ?, 'test', ?, 'todo', 1)").run(id, due, when, `Finish ${id}`, now())
}
const state = (db, id) => { const t = tasks(db, { days: 365 }).find((x) => x.id === id); return [t.state, t.reason] }
async function connected(t, options) {
  const todo = fake(options)
  await connectOpentodo({ server, token, fetcher: todo.fetcher })
  t.after(disconnectOpentodo)
  return todo
}

test('only the title, the inferred due and the link leave the Mac', () => {
  const base = { summary: ' Paint  the fence ', text: 'the raw message', sender: 'Mia', thread: 'Garden', source: 'whatsapp', due: '', when_words: '', url: null }
  assert.deepEqual(payloadFor(base), { title: 'Paint the fence' })
  assert.deepEqual(payloadFor({ ...base, due: '2026-12-24' }).due, { date: '2026-12-24' })
  assert.deepEqual(payloadFor({ ...base, due: '2026-12-24', when_words: 'at 14:00' }).due, { date: '2026-12-24', time: '14:00' })
  assert.equal(payloadFor({ ...base, due: 'next Friday', when_words: 'at 14:00' }).due, undefined)
  assert.equal(payloadFor({ ...base, url: 'https://example.com/m' }).description, 'https://example.com/m')
  assert.equal(payloadFor({ ...base, url: 'javascript:alert(1)' }).description, undefined)
  assert.throws(() => payloadFor({ ...base, summary: ' ' }), /OPENTODO_EMPTY_CARD/)
})

test('which tokens may add a task', () => {
  for (const scope of ['full', 'admin', 'app']) assert.equal(mayWrite({ auth: { scope } }), true)
  assert.equal(mayWrite({ auth: { scope: 'agent', writes_allowed: true } }), true)
  assert.equal(mayWrite({ auth: { scope: 'agent', writes_allowed: false } }), false)
  assert.equal(mayWrite({ auth: { scope: 'read' } }), false)
  assert.equal(mayWrite({}), true) // a server too old to have scopes
})

test('the first send warns once, then the card goes and closes; a new connection warns again', async (t) => {
  const db = vault(t), todo = await connected(t)
  card(db, 'one', { due: '2026-12-24' }); card(db, 'two'); card(db, 'three')
  const send = (id, acknowledge) => sendCard(db, id, { acknowledge, fetcher: todo.fetcher })
  assert.deepEqual(await send('one'), { needsWarning: true })
  assert.equal(todo.posts.length, 0)
  assert.deepEqual(await send('one', true), { ok: true })
  assert.deepEqual(todo.posts[0].body, { title: 'Finish one', due: { date: '2026-12-24' } })
  assert.deepEqual(state(db, 'one'), ['done', 'Sent to OpenTodo'])
  assert.deepEqual(await send('two'), { ok: true })
  await assert.rejects(send('two'), /OPENTODO_ALREADY_SENT/)
  await connectOpentodo({ server, token, fetcher: todo.fetcher })
  assert.deepEqual(await send('three'), { needsWarning: true })
})

test('a lost answer leaves the card open, and sending again finds the same task', async (t) => {
  const db = vault(t), todo = await connected(t)
  card(db, 'lost')
  const dropping = async (url, init) => { const r = await todo.fetcher(url, init); if (init.method === 'POST') throw Error('down'); return r }
  await assert.rejects(sendCard(db, 'lost', { acknowledge: true, fetcher: dropping }), /OPENTODO_UNREACHABLE/)
  assert.equal(state(db, 'lost')[0], 'open')
  assert.deepEqual(await sendCard(db, 'lost', { fetcher: todo.fetcher }), { ok: true })
  assert.equal(todo.made.size, 1)
})

test('a card put back after its task was finished, trashed or purged is added again', async (t) => {
  const db = vault(t), todo = await connected(t)
  for (const [id, gone] of [['trashed', { deleted_at: 1 }], ['finished', { completed_at: 1 }], ['purged', null]]) {
    card(db, id)
    await sendCard(db, id, { acknowledge: true, fetcher: todo.fetcher })
    const { key } = todo.posts.at(-1)
    markTask(db, id, 'open')
    if (gone) Object.assign(todo.made.get(key), gone)
    else todo.answer = (k) => k === key ? refusal(409, 'idempotency_conflict') : json({ id: 'again' }, 201)
    assert.deepEqual(await sendCard(db, id, { fetcher: todo.fetcher }), { ok: true })
    assert.notEqual(todo.posts.at(-1).key, key)
  }
})

test('a lost answer for a replacement finds that replacement again', async (t) => {
  const db = vault(t), todo = await connected(t)
  card(db, 'again')
  const send = (fetcher = todo.fetcher) => sendCard(db, 'again', { acknowledge: true, fetcher })
  const finish = () => { for (const made of todo.made.values()) made.completed_at = 1; markTask(db, 'again', 'open') }
  await send()
  finish()
  const dropsNew = async (url, init) => { const r = await todo.fetcher(url, init); if (r.status === 201) throw Error('down'); return r }
  await assert.rejects(send(dropsNew), /OPENTODO_UNREACHABLE/)
  assert.deepEqual(await send(), { ok: true })
  assert.equal(todo.made.size, 2)
  finish()
  assert.deepEqual(await send(), { ok: true })
  assert.equal(todo.made.size, 3)
})

test('nothing is posted when it cannot be sent, and the card stays open', async (t) => {
  const db = vault(t)
  card(db, 'plain')
  await assert.rejects(sendCard(db, 'plain', { acknowledge: true }), /OPENTODO_NOT_CONNECTED/)
  const todo = await connected(t)
  const send = (id) => sendCard(db, id, { acknowledge: true, fetcher: todo.fetcher })
  card(db, 'theirs', { source: 'opentodo' }); card(db, 'other', { source: 'todoist' })
  await assert.rejects(send('missing'), /OPENTODO_NO_CARD/)
  await assert.rejects(send('theirs'), /OPENTODO_LISTED/)
  await assert.rejects(send('other'), /OPENTODO_LISTED/)
  todo.encrypted = true
  await assert.rejects(send('plain'), /OPENTODO_ENCRYPTED/)
  todo.encrypted = false; todo.scope = 'read'
  assert.equal(opentodoWrite(), true)
  await assert.rejects(send('plain'), /OPENTODO_READ_ONLY/)
  assert.equal(opentodoWrite(), false)
  assert.equal(todo.posts.length, 0)
  assert.equal(state(db, 'plain')[0], 'open')
})

test('server refusals keep the card and say why', async (t) => {
  const db = vault(t), todo = await connected(t)
  card(db, 'kept')
  for (const [answer, error] of [
    [() => refusal(401, 'unauthorized'), /TOKEN_REFUSED/], [() => refusal(403, 'insufficient_scope'), /READ_ONLY/],
    [() => refusal(400, 'invalid_input'), /OPENTODO_REFUSED/], [() => refusal(429, 'rate_limited'), /UNREACHABLE/],
    [() => new Response('bad gateway', { status: 502 }), /UNREACHABLE/], [() => new Response('<html>'), /UNREACHABLE/],
  ]) {
    todo.answer = answer
    await assert.rejects(sendCard(db, 'kept', { acknowledge: true, fetcher: todo.fetcher }), (e) => error.test(e.message) && !e.message.includes(token))
    assert.equal(state(db, 'kept')[0], 'open')
  }
})

test('a double click makes one task', async (t) => {
  const db = vault(t), todo = await connected(t)
  card(db, 'twice')
  const send = () => sendCard(db, 'twice', { acknowledge: true, fetcher: todo.fetcher })
  const results = await Promise.allSettled([send(), send()])
  assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'rejected'])
  assert.match(results[1].reason.message, /OPENTODO_IN_FLIGHT/)
  assert.equal(todo.posts.length, 1)
})

test('noting the token\'s rights never connects a disconnected server', () => {
  disconnectOpentodo(); noteWrite(true)
  assert.equal(opentodoWrite(), false)
})
