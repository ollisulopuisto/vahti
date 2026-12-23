import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'vahti-elsewhere-'))
process.env.VAHTI_DATA_DIR = dir
writeFileSync(join(dir, 'config.json'), JSON.stringify({ me: 'Sam', fullName: 'Sam', languages: ['English'], workRoots: [], phoneReminders: true }))
after(() => rmSync(dir, { recursive: true, force: true }))
const { open, addItems, now } = await import('../lib/db.mjs')
const { brief, daysText, donePage, markTask, plusDays, tasks, today } = await import('../lib/tasks.mjs')
const { phoneItems } = await import('../lib/phone.mjs')
const { save } = await import('../lib/settings.mjs')

const SOURCES = ['todoist', 'opentodo', 'whatsapp']
const DAYS = { late: -1, today: 0, soon: 2 }
function vault(t) {
  const db = open(':memory:'); t.after(() => db.close())
  const tag = db.prepare("insert into tags (item_id, is_task, summary, card, due, confirmed, model, tagged_at) values (?, 1, ?, 'todo', ?, 1, 'test', ?)")
  for (const source of SOURCES) for (const [name, days] of Object.entries(DAYS)) {
    const id = `${source}:${name}`
    addItems(db, [{ id, source, thread: `${source} ${name}`, sender: 'Mia', fromMe: source !== 'whatsapp', ts: now() - 7200, text: `Paint the ${name} fence for ${source}` }])
    tag.run(id, `Paint the ${name} fence for ${source}`, plusDays(today(), days), now())
  }
  return db
}
const sources = (list) => [...new Set(list.map((t) => t.source))]

test('the brief lists what came from a chat, not what Todoist or OpenTodo already holds', (t) => {
  const b = brief(vault(t))
  assert.deepEqual(b.forgotten.map((x) => x.id), ['whatsapp:late'])
  assert.deepEqual(b.today.tasks.map((x) => x.id), ['whatsapp:today'])
  assert.deepEqual(b.soon.tasks.map((x) => x.id), ['whatsapp:soon'])
  assert.doesNotMatch(JSON.stringify([b.day, b.glanceAbout, b.ahead]), /todoist|opentodo/)
})

test('Done leaves them out too', (t) => {
  const db = vault(t)
  for (const source of SOURCES) markTask(db, `${source}:today`, 'done')
  assert.deepEqual(donePage(db).cards.map((c) => c.id), ['whatsapp:today'])
  assert.deepEqual(sources(brief(db).done), ['whatsapp'])
})

test('they are not copied to Apple Reminders', (t) => {
  save({ phoneReminders: true })
  const { items } = phoneItems(vault(t), { decisionAvailable: false })
  assert.deepEqual(items.map((i) => i.id).sort(), ['whatsapp:soon', 'whatsapp:today'])
})

test('Ask still knows them, overdue ones included', (t) => {
  const db = vault(t)
  assert.deepEqual(sources(tasks(db)).sort(), [...SOURCES].sort())
  const text = daysText(db, today(), plusDays(today(), 2))
  for (const source of SOURCES) for (const name of Object.keys(DAYS)) assert.equal(text.split(`the ${name} fence for ${source}`).length, 2, `${source} ${name} once`)
})
