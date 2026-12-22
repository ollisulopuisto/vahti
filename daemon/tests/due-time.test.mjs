import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

// A home of its own, so the collector reads the stand-in Calendar database below and never a real one.
const root = mkdtempSync(join(tmpdir(), 'vahti-due-'))
process.env.HOME = root
process.env.VAHTI_DATA_DIR = join(root, 'vault')
mkdirSync(process.env.VAHTI_DATA_DIR, { recursive: true })
after(() => rmSync(root, { recursive: true, force: true }))
const { open, addItems, now } = await import('../lib/db.mjs')
const { brief, briefText, tasks, events, today, plusDays, dayRange } = await import('../lib/tasks.mjs')
const { syncReminders } = await import('../lib/reminders.mjs')
const { collect } = await import('../collectors/calendar.mjs')

const APPLE = 978_307_200
const calendar = join(root, 'Library/Group Containers/group.com.apple.calendar')
mkdirSync(calendar, { recursive: true })
const day = plusDays(today(), 1)
const at = (h, d = day) => dayRange(d)[0] + h * 3600
const cal = new DatabaseSync(join(calendar, 'Calendar.sqlitedb'))
cal.exec(`create table Calendar (ROWID integer primary key, title text);
  create table Location (ROWID integer primary key, title text);
  create table CalendarItem (ROWID integer primary key, summary text, all_day integer, hidden integer, status integer, completion_date real, start_date real, end_date real, calendar_id integer, location_id integer);
  create table OccurrenceCache (event_id integer, occurrence_start_date real, occurrence_date real, occurrence_end_date real);
  insert into Calendar values (1, 'Home')`)
const event = (id, text, allDay, start, end) => {
  cal.prepare('insert into CalendarItem values (?, ?, ?, 0, 0, null, ?, ?, 1, null)').run(id, text, allDay, start - APPLE, end - APPLE)
  cal.prepare('insert into OccurrenceCache values (?, ?, ?, ?)').run(id, start - APPLE, start - APPLE, end - APPLE)
}
event(1, 'Kite fitting', 0, at(14), at(15))
event(2, 'Lucija visits', 1, at(0), at(24))
event(3, 'Conference', 0, at(9), at(17, plusDays(day, 2)))
cal.close()

test('a timed event knows when it ends; an all-day one and one that runs for days do not', (t) => {
  const db = open(':memory:'); t.after(() => db.close())
  collect(db)
  const end = Object.fromEntries(events(db, day, day).map((e) => [e.text, e.end]))
  assert.deepEqual(end, { 'Kite fitting': at(15), 'Lucija visits': undefined, Conference: undefined })
})

test('tomorrow\'s line says when an event ends, or that it lasts all day', (t) => {
  const db = open(':memory:'); t.after(() => db.close())
  collect(db)
  const keep = db.prepare("insert into heads_up (key, important, label, at) values (?, 1, '', ?)")
  for (const e of events(db, day, day)) if (e.text !== 'Conference') keep.run(`${e.id}@${day}`, now())
  assert.deepEqual(brief(db).day.map((l) => [l.text, l.when]).sort(), [['Kite fitting', 'Tomorrow 14:00-15:00'], ['Lucija visits', 'Tomorrow, all day']])
})

test('the brief as text says when an event ends too', (t) => {
  const db = open(':memory:'); t.after(() => db.close())
  collect(db)
  const text = briefText(brief(db))
  assert.match(text, /14:00-15:00 Kite fitting/)
  assert.match(text, /all day Lucija visits/)
  assert.match(text, /09:00 Conference/)
})

test('a dated card carries the time it is due, and only a time that was said', (t) => {
  const db = open(':memory:'); t.after(() => db.close())
  const due = plusDays(today(), 3)
  addItems(db, ['w1', 'w2', 'w3'].map((id) => ({ id, source: 'whatsapp', thread: id, sender: id, fromMe: false, ts: now() - 600, text: `bring the drawings, ${id}` })))
  const tag = db.prepare("insert into tags (item_id, is_task, summary, card, due, when_words, model, tagged_at) values (?, 1, ?, 'todo', ?, ?, 'test', ?)")
  const id = (thread) => db.prepare('select id from items where thread = ?').get(thread).id
  tag.run(id('w1'), 'one', due, 'on Friday at 15:00', now())
  tag.run(id('w2'), 'two', due, 'by Friday', now())
  tag.run(id('w3'), 'three', null, null, now())
  const time = Object.fromEntries(tasks(db).map((c) => [c.summary, c.due_time]))
  assert.deepEqual(time, { one: '15:00', two: null, three: null })
})

test('a reminder moved to another time shows the new one', (t) => {
  const db = open(':memory:'); t.after(() => db.close())
  const reminder = { id: 'r', title: 'Water the plants', due: day, list: 'Home', created: now() - 600, done: false }
  syncReminders(db, [{ ...reminder, time: '09:00' }])
  syncReminders(db, [{ ...reminder, time: '17:30' }])
  assert.equal(tasks(db).find((c) => c.source === 'reminders').due_time, '17:30')
})
