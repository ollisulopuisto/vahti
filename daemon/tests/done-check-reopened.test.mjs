import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'vahti-reopened-fixture-'))
process.env.VAHTI_DATA_DIR = dir
writeFileSync(join(dir, 'config.json'), JSON.stringify({ me: 'Sam', languages: ['English', 'Croatian'], online: false, workRoots: [] }))
after(() => rmSync(dir, { recursive: true, force: true }))
const { open, addItems, now } = await import('../lib/db.mjs')
const { tasks, markTask } = await import('../lib/tasks.mjs')
const { evidence, evidenceUntil, resolvePending, recordCompletion } = await import('../lib/resolve.mjs')
const { modelFixture } = await import('./model-fixture.mjs')
await modelFixture({ decision: false })

const DAY = 86400
const date = (ts) => new Date(ts * 1000).toISOString().slice(0, 10)

// A promise to pay in a one-to-one WhatsApp chat with Nika Horvat, days ago.
function promise(t, { age = 5 * DAY, due = null } = {}) {
  const db = open(':memory:'); t.after(() => db.close())
  const ts = now() - age
  addItems(db, [{ id: 'promise', source: 'whatsapp', thread: 'Nika Horvat', sender: 'Sam', fromMe: true, ts, text: 'Platit ću ti račun danas' }])
  const id = db.prepare("select id from items where id like 'promise%'").get().id
  db.prepare("insert into tags(item_id,is_task,summary,due,card,model,tagged_at) values (?,1,'Pay Nika Horvat for the invoice',?,'promise','fixture',?)")
    .run(id, due ?? date(ts), ts)
  return { db, id, card: () => tasks(db, { days: 14, stateRevision: true }).find(r => r.id === id) }
}
const mail = (id, ts, text, extra = {}) => ({ id, source: 'mail', thread: 'Ponuda', sender: 'Nika Horvát', fromMe: false, ts, text,
  meta: { client: 'apple-mail', bodyKind: 'plain', body: text, ownerSent: false, to: [{ name: 'Sam', email: 'sam@example.test' }] }, ...extra })

test('an overdue card keeps reading evidence for three days past its due date', t => {
  const { db, card } = promise(t, { due: date(now() - DAY) })
  assert.ok(evidenceUntil(card()) >= now() - 60)
  addItems(db, [mail('late', now() - 3600, 'Hvala, uplata je stigla.')])
  assert.ok(evidence(db, card()).some(l => l.line.includes('uplata je stigla')))
})

test('mail with the same person counts as evidence, accents and all', t => {
  const { db, card } = promise(t, { age: DAY })
  addItems(db, [mail('offer', now() - 3600, 'Šaljem ponudu, fakturu nakon uplate.'),
    mail('stranger', now() - 3000, 'Newsletter', { sender: 'Someone Else' })])
  const lines = evidence(db, card())
  assert.ok(lines.some(l => l.line.includes('fakturu nakon uplate')))
  assert.ok(!lines.some(l => l.line.includes('Newsletter')))
  assert.equal(lines.filter(l => l.line.includes('fakturu')).length, 1)
})

test('a card the owner reopened is checked again, only against what came after the reopen', async t => {
  const { db, id, card } = promise(t, { age: DAY })
  addItems(db, [mail('before', now() - 7200, 'Old thread about the invoice.')])
  markTask(db, id, 'open')
  db.prepare('update task_state set changed_at = ? where item_id = ?').run(now() - 3600, id)
  addItems(db, [mail('after', now() - 600, 'Hvala, uplata je stigla.')])
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original })
  let shown = null
  globalThis.fetch = async (url, options) => {
    if (String(url).endsWith('/api/version')) return new Response('{}')
    const prompt = JSON.parse(options.body).messages
    if (!shown) shown = prompt[1].content
    return new Response(JSON.stringify({ message: { content: JSON.stringify(shown.includes('uplata je stigla') ? { done: true, line: 1 } : { done: false }) } }))
  }
  await resolvePending(db, 4, { now: true })
  assert.ok(shown, 'the reopened card reached the done-check')
  assert.ok(!shown.includes('Old thread about the invoice'))
  assert.equal(card().state, 'looks_done')
})

test('your reply to their address counts even when the mail has no name for them', t => {
  const { db, card } = promise(t, { age: DAY })
  addItems(db, [{ id: 'reply', source: 'mail', thread: 'Re: Ponuda', sender: 'Sam', fromMe: true, ts: now() - 600, text: 'Re: Ponuda\nBok Nika, plaćeno!',
    meta: { client: 'apple-mail', bodyKind: 'plain', body: 'Bok Nika, plaćeno!', ownerSent: true, to: [{ email: 'nika.horvat@example.test', name: '' }] } }])
  assert.ok(evidence(db, card()).some(l => l.line.includes('plaćeno')))
})

test('a one-to-one Solmu promise also counts mail with that person, a group does not', t => {
  const db = open(':memory:'); t.after(() => db.close())
  const ts = now() - DAY
  const add = (id, group) => {
    addItems(db, [{ id, source: 'solmu', thread: `solmu:${id}`, sender: 'Sam', fromMe: true, ts, text: 'Platit ću ti račun danas',
      meta: { chatTitle: 'Nika Horvat', group } }])
    const item = db.prepare('select id from items where id like ?').get(`${id}%`).id
    db.prepare("insert into tags(item_id,is_task,summary,due,card,model,tagged_at) values (?,1,'Pay Nika Horvat for the invoice',?,'promise','fixture',?)")
      .run(item, date(ts), ts)
    return tasks(db, { days: 14 }).find(r => r.id === item)
  }
  const single = add('solmu-single', false), group = add('solmu-group', true)
  addItems(db, [mail('solmu-mail', now() - 3600, 'Šaljem ponudu, fakturu nakon uplate.')])
  assert.ok(evidence(db, single).some(l => l.line.includes('fakturu nakon uplate')))
  assert.ok(!evidence(db, group).some(l => l.line.includes('fakturu nakon uplate')))
})

test('a reopened card is not closed again by the commit that was already judged before the reopen', async t => {
  const db = open(':memory:'); t.after(() => db.close())
  const ts = now() - DAY
  addItems(db, [{ id: 'fix', source: 'whatsapp', thread: 'Nika Horvat', sender: 'Sam', fromMe: true, ts, text: 'I will fix the export bug' },
    { id: 'commit', source: 'git', thread: 'vahti', sender: 'Sam', fromMe: true, ts: ts + 600, text: 'Fix the export bug', url: 'https://github.com/o/r/commit/abc123' }])
  const id = db.prepare("select id from items where id like 'fix%'").get().id
  db.prepare("insert into tags(item_id,is_task,summary,due,card,model,tagged_at) values (?,1,'Fix the export bug',?,'promise','fixture',?)").run(id, date(ts), ts)
  markTask(db, id, 'open')
  db.prepare('update task_state set changed_at = ? where item_id = ?').run(now() - 3600, id)
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original })
  const prompts = []
  globalThis.fetch = async (url, options) => {
    if (String(url).endsWith('/api/version')) return new Response('{}')
    prompts.push(JSON.stringify(JSON.parse(options.body).messages))
    return new Response(JSON.stringify({ message: { content: JSON.stringify({ done: false, commit: 1, fixes: true }) } }))
  }
  await resolvePending(db, 4, { now: true })
  assert.ok(!prompts.some(p => p.includes('Commits in the hour after')), 'the pre-reopen commit is not offered again')
  assert.equal(db.prepare('select status from task_state where item_id = ?').get(id).status, 'open')
})

test('a reminder reopened here stays open until Reminders hears about it', t => {
  const db = open(':memory:'); t.after(() => db.close())
  const ts = now() - DAY
  addItems(db, [{ id: 'reminders:r1', source: 'reminders', thread: 'Reminders', sender: 'Sam', fromMe: true, ts, text: 'Pay the invoice' }])
  const id = db.prepare("select id from items where id like 'reminders:%'").get().id
  db.prepare("insert into tags(item_id,is_task,summary,due,card,model,tagged_at) values (?,1,'Pay the invoice',?,'todo','fixture',?)").run(id, date(ts), ts)
  markTask(db, id, 'open')
  recordCompletion(db, { id, card: 'todo', source: 'reminders' }, null, 'Looks done: evidence')
  assert.equal(db.prepare('select status from task_state where item_id = ?').get(id).status, 'open')
})

test('a completion check cannot overwrite a reopen made after it took its snapshot', t => {
  const { db, id, card } = promise(t, { age: DAY })
  const snapshot = card()
  assert.equal(snapshot.status, null)
  markTask(db, id, 'open')
  recordCompletion(db, snapshot, null, 'Looks done: earlier evidence')
  assert.equal(card().status, 'open')
})

test('a second reopen in the same second invalidates the earlier open snapshot', t => {
  const { db, id, card } = promise(t, { age: DAY })
  const instant = Date.now()
  t.mock.method(Date, 'now', () => instant)
  markTask(db, id, 'open')
  const snapshot = card()
  assert.equal(snapshot.status, 'open')
  markTask(db, id, 'done')
  markTask(db, id, 'open')
  recordCompletion(db, snapshot, null, 'Looks done: earlier evidence')
  assert.equal(card().status, 'open')
  assert.equal(card().done_at, snapshot.done_at, 'timestamps really are identical')
  recordCompletion(db, card(), null, 'Looks done: fresh evidence')
  assert.equal(card().status, 'looks_done', 'unchanged fresh snapshots can still complete')
})


// No timers or real model: change the owner state inside the suspended completion check.
const ownerHistories = [
  { name: 'first reopen during the model call', initiallyOpen: false, updates: ['open'] },
  { name: 'done then open in the same second', initiallyOpen: true, updates: ['done', 'open'], sameSecond: true },
  ...[true, false].flatMap(sameSecond => Array.from({ length: 3 }, (_, i) => ({
    name: `initially open, ${i + 1} ${sameSecond ? 'same-second' : 'later'} reopens`,
    initiallyOpen: true, sameSecond, updates: Array(i + 1).fill('open')
  }))),
  ...[false, true].map(initiallyOpen => ({
    name: `no owner update, initially ${initiallyOpen ? 'open' : 'unset'}`, initiallyOpen, updates: []
  }))
]
for (const { name, initiallyOpen, updates, sameSecond } of ownerHistories) {
  test(`completion through the model: ${name}`, async t => {
    const instant = Date.now()
    let wallClock = instant - 3600 * 1000
    t.mock.method(Date, 'now', () => wallClock)
    const { db, id, card } = promise(t, { age: DAY })
    if (initiallyOpen) markTask(db, id, 'open')
    wallClock = instant
    addItems(db, [mail('new-evidence', now() - 600, 'Hvala, uplata je stigla.')])
    const before = card()
    const state = db.prepare('select * from task_state where item_id = ?')
    let stateAtWrite, calls = 0, prompt
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      if (String(url).endsWith('/api/version')) return new Response('{}')
      assert.ok(String(url).endsWith('/api/chat'))
      calls++
      prompt = options.body
      await Promise.resolve()
      // Reuse the stored second for collision cases, independently of the
      // evidence clock (the evidence filter only admits past evidence).
      if (sameSecond) wallClock = before.done_at * 1000
      for (const status of updates) markTask(db, id, status)
      wallClock = instant
      stateAtWrite = state.get(id)
      return new Response(JSON.stringify({ message: { content: JSON.stringify({ done: true, line: 1 }) } }))
    })
    const result = await resolvePending(db, 1, { now: true })
    assert.equal(calls, 1)
    assert.match(prompt, /uplata je stigla/)
    assert.equal(result.checked, 1)
    if (updates.length) {
      assert.equal(result.resolved, 0, 'a verdict from before the reopen cannot settle the card')
      assert.equal(card().status, 'open')
      assert.deepEqual(state.get(id), stateAtWrite)
      if (sameSecond) assert.equal(card().done_at, before.done_at)
    } else {
      assert.equal(result.resolved, 1)
      assert.equal(card().status, 'looks_done')
    }
  })
}

test('legacy task state keeps its data and gains a durable revision', () => {
  const path = join(dir, 'legacy-task-revision.db')
  const old = new DatabaseSync(path)
  old.exec(`create table task_state (item_id text primary key, status text not null,
    changed_at integer not null, reason text, url text, completion_origin text);
    insert into task_state values ('old', 'open', 123, 'kept reason', 'https://example.test/', null)`)
  old.close()
  const state = (db) => ({ ...db.prepare("select * from task_state where item_id = 'old'").get() })
  const db = open(path)
  try {
    assert.deepEqual(state(db), { item_id: 'old', status: 'open', changed_at: 123,
      reason: 'kept reason', url: 'https://example.test/', completion_origin: null, revision: 0 })
    db.exec("update task_state set status = 'open', changed_at = 123 where item_id = 'old'")
    assert.equal(state(db).revision, 1)
  } finally { db.close() }
  const reopened = open(path)
  try {
    assert.equal(state(reopened).revision, 1, 'opening the migrated DB does not reset revisions')
    assert.equal(state(reopened).changed_at, 123)
    reopened.exec("update task_state set status = 'open' where item_id = 'old'")
    assert.equal(state(reopened).revision, 2)
  } finally { reopened.close() }
})
