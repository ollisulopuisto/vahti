import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'vahti-coming-up-'))
process.env.VAHTI_DATA_DIR = dir
writeFileSync(join(dir, 'config.json'), JSON.stringify({ me: 'Sam', languages: ['English', 'Croatian'], online: false, workRoots: [] }))
after(() => rmSync(dir, { recursive: true, force: true }))
const { open, addItems, now } = await import('../lib/db.mjs')
const { brief, dayRange, events, hideEvent, plusDays, today } = await import('../lib/tasks.mjs')
const { candidates } = await import('../lib/headsup.mjs')
const { group, parse, plans } = await import('../lib/plans.mjs')

const at = (iso, h = 10) => dayRange(iso)[0] + h * 3600
const row = (item_id, day, what, starts = '', more = {}) =>
  ({ item_id, source: 'whatsapp', thread: 'Fencing club', ts: at(day) - 86400, what, day, starts, ends: '', weekly: 0, cancelled: 0, ...more })

test('two one-off plans on the same weekday that share a word are not a weekly series', () => {
  // A Tuesday meetup at a kindergarten, and five weeks later a different Tuesday "Meeting".
  const plans = group([row('a', '2028-02-01', 'Meeting at kindergarten', '15:00'), row('b', '2028-03-07', 'Meeting', '12:00')])
  // Each keeps its own name, day and time, so hiding one leaves the other.
  assert.deepEqual(plans.map((p) => [p.what, p.days, p.starts, p.weekly, p.items]),
    [['Meeting at kindergarten', ['2028-02-01'], '15:00', false, ['a']], ['Meeting', ['2028-03-07'], '12:00', false, ['b']]])
})

test('a one-off that shares a word with a series stays out of it, and a cancelled week stays in it', () => {
  const [series, dinner, ...rest] = group([row('a', '2028-02-04', 'Fencing training', '17:00'), row('b', '2028-02-11', 'Fencing training', '17:00'),
    row('c', '2028-02-18', 'Fencing dinner', '20:00'), row('d', '2028-02-25', 'Training', '', { cancelled: 1 })])
  assert.equal(rest.length, 0)
  assert.deepEqual([series.what, series.weekly, series.items, [...series.off]], ['Fencing training', true, ['a', 'b', 'd'], ['2028-02-25']])
  assert.deepEqual([dinner.what, dinner.weekly, dinner.items], ['Fencing dinner', false, ['c']])
})

test('the same plan named in different weeks still repeats', () => {
  const [p] = group([row('a', '2028-02-04', 'Fencing training', '17:00'), row('b', '2028-02-18', 'Fencing training', '17:00')])
  assert.equal(p.weekly, true)
})

test('a date like 12.12. is not a time that dates a plan to the day it was sent', () => {
  const item = { id: 'x', ts: at('2028-11-14'), text: 'subota 12.12. mi je jedina slobodna do bozica' }
  assert.equal(parse('{"plan": true, "when": "", "start": "12:00", "what": "Meeting"}', item).is_plan, 0)
  const same = { id: 'y', ts: at('2028-11-14'), text: 'Danas trening u 17.30, tko dolazi?' }
  assert.equal(parse('{"plan": true, "when": "", "start": "17:30", "what": "Training"}', same).day, '2028-11-14')
})

test('a time still dates a plan when it ends the sentence, or is said on a twelve-hour clock', () => {
  const day = (text, start) => parse(JSON.stringify({ plan: true, when: '', start, what: 'Training' }), { id: 'z', ts: at('2028-11-14'), text }).day
  assert.equal(day('Treenit klo 17.30.', '17:30'), '2028-11-14')
  assert.equal(day('Meet you at 3:30 pm', '15:30'), '2028-11-14')
  assert.equal(day('Training, 5 pm', '17:00'), '2028-11-14')
  assert.equal(day('Training, 5 pm', '18:00'), '')
  assert.equal(day('Bussi klo 8.05.', '08:05'), '2028-11-14')
  assert.equal(day('Vapaa vain 8.05.', '08:05'), '')
  // am and pm say which half of the day it is.
  assert.equal(day('Meet you at 3:30 pm', '03:30'), '')
  assert.equal(day('Run at 5 am', '17:00'), '')
  assert.equal(day('Run at 5 a.m.', '05:00'), '2028-11-14')
  assert.equal(day('Meet you at 3:30  pm', '03:30'), '')
  assert.equal(day('Run at 5  am', '05:00'), '2028-11-14')
  assert.equal(day('Run at 13 am', '13:00'), '')
  // A number that ends a name or a code is no time.
  assert.equal(day('Room17 pm', '17:00'), '')
  assert.equal(day('Build v2.30 is out', '02:30'), '')
  assert.equal(day('Treenit klo17.30', '17:30'), '2028-11-14')
  assert.equal(day('Open 5-6 pm', '18:00'), '2028-11-14')
  assert.equal(day('Lunch 12 pm', '12:00'), '2028-11-14')
  assert.equal(day('Vapaa vain 14.11.2028', '14:11'), '')
})

test('plans that only share a word stay apart when one of them is weekly, or both are', () => {
  const names = (rows) => group(rows).map((p) => [p.what, p.weekly, p.starts, p.items])
  const training = row('a', '2028-02-04', 'Fencing training', '17:00', { weekly: 1 })
  assert.deepEqual(names([training, row('b', '2028-02-11', 'Fencing dinner', '20:00')]),
    [['Fencing training', true, '17:00', ['a']], ['Fencing dinner', false, '20:00', ['b']]])
  // The same evening too.
  assert.equal(names([training, row('b', '2028-02-04', 'Fencing dinner', '20:00')]).length, 2)
  assert.deepEqual(names([row('a', '2028-02-04', 'Fencing training', '17:00'), row('b', '2028-02-04', 'Fencing dinner', '20:00', { ts: at('2028-02-03') + 1 }),
    row('c', '2028-02-11', 'Fencing training', '17:00'), row('d', '2028-02-11', 'Fencing dinner', '20:00', { ts: at('2028-02-10') + 1 })]),
  [['Fencing training', true, '17:00', ['a', 'c']], ['Fencing dinner', true, '20:00', ['b', 'd']]])
})

test('a shorter name on the same day is the same plan unless the times differ, and a cancellation reaches the plan it names', () => {
  const [p, ...rest] = group([row('a', '2028-02-04', 'Fencing training', '17:00'), row('b', '2028-02-04', 'Training', '', { ts: at('2028-02-03') + 1 })])
  assert.equal(rest.length, 0)
  assert.deepEqual([p.starts, p.items], ['17:00', ['a', 'b']])
  const nurse = (more) => group([row('a', '2028-02-04', 'School meeting with nurse', '09:00', more), row('b', '2028-02-04', 'School meeting', '16:00', more)])
  assert.deepEqual(nurse().map((x) => [x.starts, x.items]), [['09:00', ['a']], ['16:00', ['b']]])
  assert.equal(nurse({ weekly: 1 }).length, 2)
  // A time from another week is no reason to join this week's.
  const moved = group([row('a', '2028-02-04', 'School meeting with nurse', '16:00'), row('b', '2028-02-11', 'School meeting with nurse', '09:00'),
    row('c', '2028-02-11', 'School meeting', '16:00', { ts: at('2028-02-10') + 1 })])
  assert.deepEqual(moved.map((x) => [x.starts, x.items]), [['09:00', ['a', 'b']], ['16:00', ['c']]])
  // The same name at a new time is still one plan that moved.
  assert.deepEqual(group([row('a', '2028-02-04', 'School meeting', '09:00'), row('b', '2028-02-04', 'School meeting', '16:00')]).map((x) => x.starts), ['16:00'])
  const [training, dinner] = group([row('a', '2028-02-04', 'Fencing training', '17:00', { weekly: 1 }), row('b', '2028-02-11', 'Fencing dinner', '20:00'),
    row('c', '2028-02-11', 'Fencing dinner', '', { cancelled: 1 })])
  assert.deepEqual([...training.off], [])
  assert.deepEqual([...dinner.off], ['2028-02-11'])
})

test('a cancellation that names something else leaves a weekly plan alone', () => {
  const off = (what, name = 'Fencing training') => [...group([row('a', '2028-02-04', name, '17:00', { weekly: 1 }),
    row('b', '2028-02-11', what, '', { cancelled: 1 })])[0].off]
  assert.deepEqual(off('Fencing dinner'), [])
  assert.deepEqual(off('Fencing dinner', 'Fencing'), [])
  assert.deepEqual(off('Training'), ['2028-02-11'])
  // Two plans it could mean: neither is called off.
  const two = group([row('a', '2028-02-04', 'Fencing training', '17:00', { weekly: 1 }), row('b', '2028-02-04', 'Fencing dinner', '20:00', { weekly: 1 }),
    row('c', '2028-02-11', 'Fencing', '', { cancelled: 1 })])
  assert.ok(two.filter((p) => p.starts).every((p) => p.off.size === 0))
})

function fixture(t) {
  const db = open(':memory:'); t.after(() => db.close())
  const day = plusDays(today(), 2)
  addItems(db, [
    { id: 'bday', source: 'calendar', thread: 'Calendar', ts: dayRange(day)[0], text: 'Ana rođendan', meta: { allDay: true } },
    { id: 'dentist', source: 'calendar', thread: 'Calendar', ts: dayRange(day)[0] + 9 * 3600, text: 'Dentist', meta: { allDay: false } },
  ])
  const id = (text) => db.prepare("select id from items where source = 'calendar' and text = ?").get(text).id
  return { db, day, bday: id('Ana rođendan'), dentist: id('Dentist') }
}

test('a birthday never becomes a heads-up, even one marked important before', (t) => {
  const { db, day, bday, dentist } = fixture(t)
  assert.deepEqual(candidates(db).map((c) => c.key), [`${dentist}@${day}`])
  const keep = db.prepare('insert or replace into heads_up (key, important, label, at) values (?, 1, ?, ?)')
  keep.run(`${bday}@${day}`, 'Ana\'s birthday', now())
  keep.run(`${dentist}@${day}`, 'Dentist', now())
  assert.deepEqual(brief(db).ahead.map((x) => x.id), [dentist])
})

test('Hide takes a calendar event off Vahti\'s lists', (t) => {
  const { db, day, dentist } = fixture(t)
  assert.ok(hideEvent(db, dentist))
  assert.ok(!events(db, day, day).some((e) => e.id === dentist))
  assert.equal(hideEvent(db, 'calendar:nothing'), false)
})

test('Hide on a plan Vahti misread from a chat removes the whole series', (t) => {
  const db = open(':memory:'); t.after(() => db.close())
  const sent = now() - 2 * 86400
  addItems(db, [{ id: 'm1', source: 'whatsapp', thread: 'Rattus', sender: 'Ivo', fromMe: false, ts: sent, text: 'utorak u 12:00 sastanak' },
    { id: 'm2', source: 'whatsapp', thread: 'Rattus', sender: 'Ivo', fromMe: false, ts: sent + 60, text: 'svaki utorak u 12:00' }])
  const ids = db.prepare("select id from items where thread = 'Rattus' order by ts").all().map((r) => r.id)
  const save = db.prepare("insert into plans (item_id, is_plan, what, day, starts, ends, weekly, cancelled, read_at) values (?, 1, 'Meeting', ?, '12:00', '', 1, 0, ?)")
  for (const id of ids) save.run(id, plusDays(today(), 1), now())
  const [p] = plans(db)
  assert.ok(hideEvent(db, p.id))
  assert.equal(plans(db).length, 0)
})

test('hiding a calendar event does not bring up the chat plan for the same thing', (t) => {
  const { db, day, dentist } = fixture(t)
  addItems(db, [{ id: 'm', source: 'whatsapp', thread: 'Home', sender: 'Ivo', fromMe: false, ts: now() - 86400, text: 'dentist at 9:00' }])
  const item = db.prepare("select id from items where thread = 'Home'").get().id
  db.prepare("insert into plans (item_id, is_plan, what, day, starts, ends, weekly, cancelled, read_at) values (?, 1, 'Dentist', ?, '09:00', '', 0, 0, ?)").run(item, day, now())
  assert.deepEqual(events(db, day, day).filter((e) => !e.allDay).map((e) => e.id), [dentist])
  assert.ok(hideEvent(db, dentist))
  assert.deepEqual(events(db, day, day).filter((e) => !e.allDay), [])
})

test('hiding one plan leaves another in the same chat that only shares its weekday and a word', (t) => {
  const db = open(':memory:'); t.after(() => db.close())
  const sent = now() - 86400
  addItems(db, ['m1', 'm2'].map((id, i) => ({ id, source: 'whatsapp', thread: 'Nursery', sender: 'Ivo', fromMe: false, ts: sent + i, text: `meeting ${id} at 12:00` })))
  const ids = db.prepare("select id from items where thread = 'Nursery' order by ts").all().map((r) => r.id)
  const save = db.prepare("insert into plans (item_id, is_plan, what, day, starts, ends, weekly, cancelled, read_at) values (?, 1, ?, ?, ?, '', 0, 0, ?)")
  save.run(ids[0], 'Meeting at kindergarten', plusDays(today(), 1), '15:00', now())
  save.run(ids[1], 'Meeting', plusDays(today(), 8), '12:00', now())
  assert.ok(hideEvent(db, `plan:${ids[1]}`))
  assert.deepEqual(plans(db).map((p) => [p.what, p.starts]), [['Meeting at kindergarten', '15:00']])
})
