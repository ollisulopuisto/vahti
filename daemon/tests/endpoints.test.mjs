// What the app and the daemon's own pages ask for, against what the daemon answers: a removed or renamed endpoint
// fails here instead of in someone's window.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { signedFetch } from '../lib/http-auth.mjs'

const dir = mkdtempSync(join(tmpdir(), 'vahti-endpoints-'))
process.env.VAHTI_DATA_DIR = dir
const { open, now } = await import('../lib/db.mjs')
const { serve } = await import('../lib/server.mjs')
const { tokenPath } = await import('../lib/config.mjs')
const secret = 'b'.repeat(64)
writeFileSync(tokenPath, secret)
const db = open(':memory:')
const server = await serve(db, { port: 0 })
after(() => { server.close(); db.close(); rmSync(dir, { recursive: true, force: true }) })
const call = (path, body) => signedFetch(secret, `http://127.0.0.1:${server.address().port}${path}`, body && { method: 'POST', body: JSON.stringify(body) })

test('the daemon answers every endpoint the app and its pages call', () => {
  const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
  const inside = (folder, kind) => readdirSync(new URL(`../../${folder}/`, import.meta.url)).filter((f) => kind.test(f)).map((f) => read(`${folder}/${f}`))
  const lists = [...read('app/Store.swift').match(/enum TaskList[^{]*\{[\s\S]*?\n {2}case ([^\n/]+)/)[1].matchAll(/\w+/g)].map((m) => m[0])
  const called = new Set([...inside('app', /\.swift$/), ...inside('daemon/ui', /\.(?:html|js)$/)].flatMap((code) =>
    [...code.matchAll(/["'`]\/api\/([^"'`?\s]*)/g)].map((m) => m[1])).filter(Boolean)
    .flatMap((path) => path.includes('\\(list.rawValue)') ? lists.map((l) => path.replace('\\(list.rawValue)', l)) : [path]))
  const source = read('daemon/lib/server.mjs')
  const served = new Set([...source.matchAll(/url\.pathname === ["']\/api\/([^"']+)["']/g)].map((m) => m[1]))
  assert.ok(called.size > 35, `only ${called.size} calls found`)
  assert.deepEqual([...called].filter((path) => !served.has(path) && !/^setup\/./.test(path)), [])
})

test('putting a conversation away keeps its words, and nothing else can be done to it', async () => {
  db.prepare("insert into chats (key, ts, q, a, agent, seconds) values ('chat:1', ?, 'When is dinner?', 'At seven.', 'vahti', 1)").run(now())
  const listed = async () => (await (await call('/api/conversations')).json()).conversations.map((c) => c.key)
  assert.deepEqual(await listed(), ['chat:1'])
  assert.equal((await call('/api/chat', { key: 'chat:1' })).status, 400)
  assert.deepEqual(await listed(), ['chat:1'])
  assert.equal((await call('/api/chat', { key: 'chat:1', archive: true })).status, 200)
  assert.deepEqual(await listed(), [])
  assert.equal((await (await call('/api/chat?key=chat:1')).json()).turns.length, 1)
})
