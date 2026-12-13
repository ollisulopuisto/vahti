import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.VAHTI_DATA_DIR = mkdtempSync(join(tmpdir(), 'vahti-calendar-overlap-'))
const { addItems, now, open } = await import('../lib/db.mjs')
const { planEvents } = await import('../lib/plans.mjs')
const { dayRange, events, isoDay, plusDays, today } = await import('../lib/tasks.mjs')

function fixture(t, calendar, chats) {
  const db = open(':memory:')
  t.after(() => db.close())
  addItems(db, [
    ...calendar.map(({ id, ts, allDay }) => ({ id, ts, source: 'calendar', thread: 'Fixture calendar', sender: 'Calendar', text: id, meta: { allDay } })),
    ...chats.map(({ id }) => ({ id, ts: now(), source: 'whatsapp', thread: id, text: id, sender: 'Fixture' })),
  ])
  const insert = db.prepare('insert into plans values (?, 1, ?, ?, ?, ?, 0, 0, ?)')
  for (const { id, day, time } of chats) insert.run(id, id, day, time, '', now())
  return db
}

const hour = (day, h) => dayRange(day)[0] + h * 3600

test('15 minutes is inclusive, all-day entries do not match, and a near event on another day does not match', (t) => {
  const day = plusDays(today(), 1), previous = plusDays(day, -1)
  const db = fixture(t, [
    { id: 'inclusive', ts: hour(day, 9) + 900 },
    { id: 'too far', ts: hour(day, 11) - 901 },
    { id: 'all day', ts: hour(day, 13), allDay: true },
    { id: 'previous day', ts: dayRange(day)[0] - 60 },
  ], [
    { id: 'exactly-15', day, time: '09:00' },
    { id: 'over-15', day, time: '11:00' },
    { id: 'all-day-neighbor', day, time: '13:00' },
    { id: 'midnight', day, time: '00:01' },
  ])
  assert.deepEqual(events(db, previous, day).filter(e => e.plan).map(e => e.id),
    ['plan:midnight', 'plan:over-15', 'plan:all-day-neighbor'])
})

for (const seed of [7, 19, 31, 53]) {
  test(`calendar lookup returns the same ordered events as a full scan (seed ${seed})`, (t) => {
    let state = seed
    const random = (max) => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 8) % max
    const from = plusDays(today(), 1), to = plusDays(from, 3)
    const calendar = Array.from({ length: 180 }, (_, i) => ({
      id: `event-${i}`, ts: dayRange(plusDays(from, random(4)))[0] + random(22 * 3600), allDay: random(3) === 0,
    }))
    const chats = Array.from({ length: 120 }, (_, i) => ({
      id: `chat-${i}`, day: plusDays(from, random(4)), time: `${String(random(22)).padStart(2, '0')}:${String(random(60)).padStart(2, '0')}`,
    }))
    const db = fixture(t, calendar, chats)
    const stored = db.prepare("select id, thread, ts, text, meta from items where source = 'calendar' order by ts").all()
      .map((e) => ({ ...e, allDay: JSON.parse(e.meta).allDay, day: isoDay(e.ts) }))
    assert.equal(stored.length, calendar.length)
    const plans = planEvents(db, from, to)
    const unmatched = plans.filter((p) => !stored.some((e) => e.day === p.day && !e.allDay && !p.allDay && Math.abs(e.ts - p.ts) <= 900))
    assert.ok(unmatched.length > 0 && unmatched.length < plans.length)
    assert.deepEqual(events(db, from, to), [...stored, ...unmatched].sort((a, b) => a.ts - b.ts))
    assert.deepEqual(events(db, from, to, { sources: ['whatsapp'] }), [...plans].sort((a, b) => a.ts - b.ts))
  })
}
