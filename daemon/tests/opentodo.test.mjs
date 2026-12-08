import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, chmodSync, symlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const dir = mkdtempSync(join(tmpdir(), 'vahti-opentodo-'))
process.env.VAHTI_DATA_DIR = dir
writeFileSync(join(dir, 'config.json'), JSON.stringify({ me: 'Sam', fullName: 'Sam', languages: ['English'], workRoots: [] }))
after(() => rmSync(dir, { recursive: true, force: true }))
const { open } = await import('../lib/db.mjs')
const { normalizeServer, validToken, connectOpentodo, disconnectOpentodo, fetchSnapshot, opentodoConnected, readServer, serverPath } = await import('../lib/opentodo.mjs')
const { taskItem, collect } = await import('../collectors/opentodo.mjs')
const { authorization, readScope } = await import('../lib/authorization.mjs')
const { forget } = await import('../lib/privacy.mjs')
const { ownerAuthored } = await import('../lib/evidence-trust.mjs')
const { SOURCES } = await import('../lib/meaning.mjs')
const { save, setSource, SOURCES: SETUP_SOURCES } = await import('../lib/settings.mjs')

const at = Math.floor(Date.parse('2026-12-08T10:00:00Z') / 1000)
const server = 'https://todo.example.test'
const token = 'ot_fakefixturetoken0123456789'
const task = (id, title, due, extra = {}) => ({ id, title, due, project_id: 'p1', priority: 4, ...extra })
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const routes = { '/api/v1/me': { user: { id: 'u' }, encryption: { enabled: false }, agent_excluded_projects: [] },
  '/api/v1/tasks': { tasks: [task('t1', 'Fix the fence', { date: '2026-12-10' }, { description: 'Buy screws first' })] },
  '/api/v1/projects': { projects: [{ id: 'p1', name: 'House' }] } }
const serving = (over = {}) => async (url, init) => {
  assert.equal(init.method, 'GET'); assert.equal(init.redirect, 'error')
  assert.equal(init.headers.Authorization, `Bearer ${token}`)
  const path = new URL(url).pathname
  const body = { ...routes, ...over }[path]
  return body === undefined ? json({}, 404) : body instanceof Response ? body : json(body)
}
const connect = () => connectOpentodo({ server, token, fetcher: serving() })

test('server address and token are validated; secrets are stored owner-only, never in config.json', async () => {
  for (const bad of ['', 'nope', 'http://todo.example.test', 'ftp://x.test', 'https://u:p@todo.example.test', 'https://todo.example.test/?t=1', 'https://todo.example.test/#x'])
    assert.throws(() => normalizeServer(bad), /OPENTODO_SERVER_INVALID/)
  assert.equal(normalizeServer('https://todo.example.test/'), server)
  assert.equal(normalizeServer('https://todo.example.test/ot/'), `${server}/ot`)
  assert.equal(normalizeServer('http://localhost:8080'), 'http://localhost:8080')
  assert.equal(validToken(token), true); assert.equal(validToken('otw_abcdefgh1234'), true)
  for (const bad of ['', 'ot_', 'abc', 'Bearer ot_x', 'ot_ spaces in it', `ot_${'a'.repeat(300)}`]) assert.equal(validToken(bad), false)
  await assert.rejects(() => connectOpentodo({ server, token: 'bad', fetcher: serving() }), /OPENTODO_TOKEN_INVALID/)
  await connect()
  assert.equal(opentodoConnected(), true)
  assert.equal(readServer().token, token)
  const config = readFileSync(join(dir, 'config.json'), 'utf8')
  assert.equal(config.includes(token) || config.includes('todo.example.test'), false)
  chmodSync(serverPath, 0o644); assert.throws(() => readServer()); chmodSync(serverPath, 0o600)
  symlinkSync(serverPath, join(dir, 'link')); assert.throws(() => readServer(join(dir, 'link')))
  disconnectOpentodo()
  assert.equal(opentodoConnected(), false); assert.equal(existsSync(serverPath), false)
})

test('a refused token, an unreachable server or an encrypted account is never saved', async () => {
  const mine = (response) => () => Promise.resolve(response)
  await assert.rejects(() => connectOpentodo({ server, token, fetcher: mine(new Response('no', { status: 401 })) }), /OPENTODO_TOKEN_REFUSED/)
  await assert.rejects(() => connectOpentodo({ server, token, fetcher: mine(new Response('no', { status: 403 })) }), /OPENTODO_TOKEN_REFUSED/)
  await assert.rejects(() => connectOpentodo({ server, token, fetcher: mine(new Response('no', { status: 500 })) }), /OPENTODO_UNREACHABLE/)
  await assert.rejects(() => connectOpentodo({ server, token, fetcher: () => Promise.reject(Error('down')) }), /OPENTODO_UNREACHABLE/)
  await assert.rejects(() => connectOpentodo({ server, token, fetcher: mine(new Response('<html>', { status: 200 })) }), /OPENTODO_RESPONSE_INVALID/)
  await assert.rejects(() => connectOpentodo({ server, token, fetcher: mine(json({ encryption: { enabled: true } })) }), /OPENTODO_ENCRYPTED/)
  assert.equal(opentodoConnected(), false); assert.equal(existsSync(serverPath), false)
})

test('task normalization: stable id, local-noon dates, timed and zoned dues, skipped states', () => {
  const projects = new Map([['p1', 'House']])
  const item = taskItem(task('t1', 'Fix the fence', { date: '2026-12-10' }, { description: 'Buy screws first', priority: 1 }), projects, at, 'UTC')
  assert.equal(item.id, 'opentodo:t1'); assert.equal(item.source, 'opentodo'); assert.equal(item.thread, 'opentodo:House')
  assert.equal(item.ts, Date.parse('2026-12-10T12:00:00Z') / 1000)
  assert.equal(item.text, 'Fix the fence\n\nBuy screws first')
  assert.deepEqual(item.meta, { due: '2026-12-10', time: null, priority: 1, project: 'House' })
  assert.equal(ownerAuthored(item), true)
  const west = taskItem(task('t1', 'x', { date: '2026-12-10' }), projects, at, 'America/Los_Angeles')
  assert.equal(west.ts, Date.parse('2026-12-10T20:00:00Z') / 1000)
  const timed = taskItem(task('t2', 'Call Sam', { date: '2026-12-10', time: '15:30' }), projects, at, 'UTC')
  assert.equal(timed.ts, Date.parse('2026-12-10T15:30:00Z') / 1000); assert.equal(timed.meta.time, '15:30')
  // A due with its own zone is that instant, shown in the owner's timezone: 23:30 in Tokyo is 16:30 in Helsinki (winter, UTC+2) the same day.
  const zoned = taskItem(task('t3', 'x', { date: '2026-12-10', time: '23:30', tz: 'Asia/Tokyo' }), projects, at, 'Europe/Helsinki')
  assert.equal(zoned.ts, Date.parse('2026-12-10T14:30:00Z') / 1000)
  assert.deepEqual([zoned.meta.due, zoned.meta.time], ['2026-12-10', '16:30'])
  assert.equal(taskItem(task('t4', 'x', { date: '2026-12-10' }), new Map(), at, 'UTC').meta.project, 'Inbox')
  for (const bad of [null, { ...task('t5', 'x', { date: '2026-12-10' }), completed_at: 1 }, { ...task('t6', 'x', { date: '2026-12-10' }), deleted_at: 1 },
    task('t7', 'x', null), task('t8', 'x', { date: 'soon' }), task('t9', '  ', { date: '2026-12-10' }), task('', 'x', { date: '2026-12-10' }), task('t10', 'x', { date: '2028-01-01' })])
    assert.equal(taskItem(bad, projects, at, 'UTC'), null)
})

test('fetchSnapshot reads me, tasks and projects with the bearer token and only GET', async () => {
  await connect()
  const snap = await fetchSnapshot({ serverFile: serverPath }, { fetcher: serving() })
  assert.equal(snap.tasks.length, 1); assert.equal(snap.projects[0].name, 'House'); assert.deepEqual(snap.hidden, [])
  await assert.rejects(() => fetchSnapshot({ serverFile: serverPath }, { fetcher: serving({ '/api/v1/tasks': new Response('no', { status: 401 }) }) }), /OPENTODO_TOKEN_REFUSED/)
  await assert.rejects(() => fetchSnapshot({ serverFile: serverPath }, { fetcher: serving({ '/api/v1/tasks': { tasks: 'x' } }) }), /OPENTODO_RESPONSE_INVALID/)
  await assert.rejects(() => fetchSnapshot({ serverFile: serverPath }, { fetcher: () => Promise.reject(Error('down')) }), /OPENTODO_UNREACHABLE/)
  disconnectOpentodo()
})

test('opt-in collector reads once, deduplicates, obeys scope, off-switch, hidden projects and forget', async t => {
  const db = open(':memory:'); t.after(() => db.close())
  save({ opentodo: null }); let calls = 0
  assert.equal(await collect(db, { get: () => { calls++ } }), 0); assert.equal(calls, 0)
  await connect()
  const snap = { tasks: [task('t1', 'Fix the fence', { date: '2026-12-10' }), task('t2', 'Secret', { date: '2026-12-10' }, { project_id: 'hidden' })], projects: [{ id: 'p1', name: 'House' }], hidden: ['hidden'] }
  const get = async () => { calls++; return snap }
  assert.equal(await collect(db, { get, at, force: true }), 1)
  assert.equal(await collect(db, { get, at, force: true }), 0)
  assert.deepEqual(db.prepare('select id from items').all().map((r) => r.id), ['opentodo:t1'])
  assert.equal(readScope(db, authorization(['mail'])).prepare('select * from items').all().length, 0)
  assert.equal(readScope(db, authorization(['opentodo'])).prepare('select * from items').all().length, 1)
  assert.equal(SOURCES.includes('opentodo'), true); assert.equal(SETUP_SOURCES.some((s) => s.id === 'opentodo'), true)
  setSource('opentodo', false)
  const before = calls
  assert.equal(await collect(db, { get, at: at + 400, force: true }), 0); assert.equal(calls, before)
  setSource('opentodo', true)
  forget(db, { id: 'opentodo:t1' })
  assert.equal(await collect(db, { get, at: at + 800, force: true }), 0)
  assert.equal(db.prepare('select * from items').all().length, 0)
})

test('completing or deleting a task clears its future card; a reschedule updates it in place and reopens a done card', async t => {
  const db = open(':memory:'); t.after(() => db.close())
  await connect()
  const one = (due, extra = {}) => async () => ({ tasks: [task('t1', 'Fix the fence', { date: due }, extra)], projects: [], hidden: [] })
  await collect(db, { get: one('2026-12-10'), at, force: true })
  db.prepare("insert into task_state (item_id, status, changed_at, reason, completion_origin) values (?, 'done', ?, 'ticked', 'owner')").run('opentodo:t1', at)
  assert.equal(await collect(db, { get: one('2026-12-17'), at: at + 400, force: true }), 1)
  assert.equal(db.prepare('select * from items').all().length, 1) // same card, not a clone
  assert.equal(db.prepare('select * from task_state where item_id = ?').all('opentodo:t1').length, 0)
  assert.equal(db.prepare('select due from tags where item_id = ?').get('opentodo:t1').due, '2026-12-17')
  await collect(db, { get: one('2026-12-17', { completed_at: 1 }), at: at + 800, force: true })
  assert.equal(db.prepare('select * from items').all().length, 0)
})
