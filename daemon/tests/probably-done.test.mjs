import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.VAHTI_DATA_DIR = mkdtempSync(join(tmpdir(), 'vahti-probably-done-'))
const { open } = await import('../lib/db.mjs')
const { brief, briefMoment, briefText, glanceOf, plusDays, today } = await import('../lib/tasks.mjs')
const { briefEvidence } = await import('../lib/evidence-trust.mjs')
const { speech } = await import('../lib/speak.mjs')

const t0 = today(), at = Math.floor(Date.now() / 1000)
function fixture(cards) {
  const db = open(':memory:')
  for (const [id, due, status] of cards) {
    db.prepare("insert into items (id, source, thread, sender, from_me, ts, text) values (?, 'imessage', ?, 'Nika', 0, ?, ?)").run(id, `chat ${id}`, at - 3600, `Please handle ${id}`)
    db.prepare("insert into tags (item_id, is_task, model, summary, due, card, tagged_at) values (?, 1, 'test', ?, ?, 'todo', ?)").run(id, `Handle ${id}`, due, at)
    if (status) db.prepare('insert into task_state (item_id, status, changed_at, reason) values (?, ?, ?, ?)').run(id, status, at, `Because of ${id}`)
  }
  return db
}
const ids = (rows) => rows.map((r) => r.id).sort()

test('what Vahti thinks is settled has its own list and is on no other', () => {
  const b = brief(fixture([
    ['open-today', t0], ['open-late', plusDays(t0, -1)],
    ['done-today', t0, 'looks_done'], ['done-late', plusDays(t0, -1), 'looks_done'], ['done-soon', plusDays(t0, 2), 'looks_done'],
    ['done-undated', null, 'looks_done'], ['unneeded', t0, 'looks_unneeded'], ['done-far', plusDays(t0, 30), 'looks_done'],
  ]))
  assert.deepEqual(ids(b.probablyDone), ['done-late', 'done-soon', 'done-today', 'done-undated', 'unneeded'])
  assert.deepEqual(ids(b.today.tasks), ['open-today'])
  assert.deepEqual(ids(b.forgotten), ['open-late'])
  assert.deepEqual([...b.open, ...b.soon.tasks, ...b.maybe], [])
  assert.equal(briefMoment(b).line.match(/\d+ things? waiting/)[0], '2 things waiting')
  assert.equal(glanceOf(b).text, '1 overdue')
})

test('with only settled cards left, nothing is waiting, and they still show with why', () => {
  const b = brief(fixture([['paid', t0, 'looks_done'], ['late', plusDays(t0, -1), 'looks_unneeded']]))
  assert.equal(glanceOf(b), null)
  assert.deepEqual(b.day, [])
  assert.match(briefMoment(b).text, /Nothing waiting on you/)
  assert.match(speech(b), /Nothing is waiting on you/)
  assert.match(briefText(b), /Probably done, for you to confirm\n- Handle .*: Because of/)
  assert.match(briefEvidence(b), /Probably done, not confirmed:\n.*Handle paid/s)
})

test('someone writing again brings back only what is still yours', () => {
  const db = fixture([['send-open', t0], ['send-done', t0, 'looks_done'], ['send-unneeded', t0, 'looks_unneeded']])
  db.prepare('update items set from_me = 1').run()
  for (const id of ['send-open', 'send-done', 'send-unneeded']) {
    db.prepare("insert into items (id, source, thread, sender, from_me, ts, text) values (?, 'imessage', ?, 'Nika', 0, ?, 'Any news?')").run(`${id}-again`, `chat ${id}`, at - 60)
  }
  assert.deepEqual(brief(db).owed.map((o) => o.card.id), ['send-open'])
})

test('the panel and the window list them apart from what waits on you', () => {
  const orb = readFileSync('../app/Orb.swift', 'utf8'), views = readFileSync('../app/Views.swift', 'utf8')
  assert.match(orb, /ForEach\(probablyDone\) \{ c in\s+HomeRow\(.*store\.mark\(c, c\.confirmStatus\).*evidence: c\.reason\)/)
  assert.match(views, /Panel\(title: "Probably done"/)
  // A reminder already out ends too, once Vahti thinks its card is settled.
  assert.match(orb, /over = card\.needsConfirmation \|\| \["done"/)
  assert.doesNotMatch(orb + views, /Button\("Confirm"\)|doneHelp == "Confirm"/)
})
