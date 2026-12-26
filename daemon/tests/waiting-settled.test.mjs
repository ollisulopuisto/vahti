import './owner.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
const { open, addItems, now } = await import('../lib/db.mjs')
const { config } = await import('../lib/config.mjs')
const { brief, markTask, waiting } = await import('../lib/tasks.mjs')
const { resolveWaiting } = await import('../lib/resolve.mjs')
const { modelFixture } = await import('./model-fixture.mjs')
await modelFixture({ decision: false })

// You asked two people for something; in both chats someone has written since, and the model takes it for the answer.
function vault(t) {
  const db = open(':memory:'); t.after(() => db.close())
  const ask = (id, thread, ago) => {
    addItems(db, [{ id, source: 'whatsapp', thread, sender: config.me, fromMe: true, ts: now() - ago, text: 'Send me the floor plan please', meta: { group: true } },
      { id: `${id}-after`, source: 'whatsapp', thread, sender: 'Somebody', fromMe: false, ts: now() - ago + 60, text: 'All sorted, floor plan is done', meta: { group: true } }])
    db.prepare("insert into tags (item_id, is_task, summary, model, tagged_at) values (?, 0, ?, 'test', ?)").run(id, `${config.me} asks Priya to send the floor plan`, now())
  }
  ask('a', 'Site', 9000); ask('b', 'Office', 8000)
  let asked = 0
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (!new URL(url).pathname.endsWith('/api/chat')) return { ok: true, json: async () => ({}) }
    asked++
    return { ok: true, json: async () => ({ message: { content: '{"done": true, "line": 1, "why": "sent"}' } }) }
  })
  return { db, asked: () => asked }
}
const recheck = (db) => db.prepare('update tags set checked_at = 0').run()

test('a message that reads like the answer says so on the line, and the line stays until you settle it', async (t) => {
  const { db, asked } = vault(t)
  assert.deepEqual(waiting(db).map((w) => [w.id, w.reason]), [['b', undefined], ['a', undefined]])
  assert.equal((await resolveWaiting(db, 1)).resolved, 1)
  const [first, second] = brief(db).waiting
  assert.equal(first.id, 'a', 'what still waits comes first')
  assert.equal(first.reason, undefined)
  assert.equal(second.id, 'b')
  assert.match(second.reason, /^Looks done: .*Somebody: All sorted/)
  assert.equal(db.prepare("select count(*) n from task_state where status = 'handled'").get().n, 0)
  recheck(db)
  await resolveWaiting(db)
  assert.equal(asked(), 2, 'what already looks done is not asked about again')
})

test('your word settles it either way', async (t) => {
  const { db } = vault(t)
  assert.equal((await resolveWaiting(db)).resolved, 2)
  markTask(db, 'a', 'open'); markTask(db, 'b', 'done')
  assert.deepEqual(waiting(db).map((w) => [w.id, w.reason]), [['a', undefined]])
  recheck(db)
  assert.equal((await resolveWaiting(db)).resolved, 0, 'the same message does not undo "Not yet"')
  assert.deepEqual(waiting(db).map((w) => [w.id, w.reason]), [['a', undefined]])
})
