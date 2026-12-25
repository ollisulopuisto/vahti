// The owner writes Finnish: the days, months and few words Vahti matches itself, in the forms people use in chats.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'vahti-finnish-'))
process.env.VAHTI_DATA_DIR = dir
delete process.env.VAHTI_LANGUAGES
writeFileSync(join(dir, 'config.json'), JSON.stringify({ me: 'Sam', languages: ['Finnish (often casual)'], timezone: 'Europe/Helsinki' }))
after(() => rmSync(dir, { recursive: true, force: true }))
const { resolveDue } = await import('../lib/dates.mjs')
const { mayBePlan, parse } = await import('../lib/plans.mjs')
const { isBirthday, wordRegex } = await import('../lib/lang.mjs')

// Friday 25 December 2026, 14:00 in Helsinki
const friday = Date.UTC(2026, 11, 25, 12) / 1000
const day = (words, text = words) => resolveDue(words, '', friday, text)

test('days of the week in every case they are written in', () => {
  for (const w of ['maanantaina', 'ensi maanantaille', 'maanantaihin mennessä', 'Maanantain', 'maanantai']) assert.equal(day(w), '2026-12-28', w)
  for (const [w, d] of [['tiistaina', '29'], ['keskiviikkona', '30'], ['keskarina', '30'], ['torstain', '31'], ['lauantaiksi', '26'], ['sunnuntaisin', '27']]) assert.equal(day(w), `2026-12-${d}`, w)
  assert.equal(day('perjantaina'), '2027-01-01', 'named on that day it means the next one')
})

test('today, tomorrow and the day after', () => {
  for (const w of ['huomenna', 'huomiselle', 'huomiseksi', 'huominen', 'huomenaamulla', 'huomisaamuna']) assert.equal(day(w), '2026-12-26', w)
  for (const w of ['ylihuomenna', 'ylihuomiseksi']) assert.equal(day(w), '2026-12-27', w)
  for (const w of ['tänään', 'tänä iltana', 'TÄNÄÄN']) assert.equal(day(w), '2026-12-25', w)
  assert.equal(day('hyvää huomenta'), '', 'good morning is no day')
})

test('dates and times the way they are written in Finnish', () => {
  for (const w of ['5. tammikuuta', 'tammikuun 5. päivä', '5.1.', '5.1.2027']) assert.equal(day(w), '2027-01-05', w)
  assert.equal(day('3. marraskuuta'), '2026-11-03')
  assert.equal(day('1. maaliskuuta'), '2027-03-01')
  assert.equal(day('klo 9 maanantaina'), '2026-12-28', 'not the 9th of March')
  assert.equal(day('klo 18 keskiviikkona'), '2026-12-30')
  assert.equal(day('maanantaina klo 9.10.'), '2026-12-28', 'a time, not the 9th of October')
  assert.equal(day('28.12. klo 17-19'), '2026-12-28')
  for (const w of ['klo 18', 'klo 17.30', 'klo 17.30.']) assert.equal(day(w), '2026-12-25', w)
  assert.equal(day('kuun loppuun mennessä'), '2026-12-31')
  assert.equal(day('maaliskuun loppuun'), '', 'not the end of this month')
})

test('a message that sets a day or a time is read for a plan', () => {
  for (const text of ['Hammaslääkäri on siirretty ensi maanantaille', 'Torstain palaveri on peruttu', 'Nähdään huomenna', 'Nähdään klo 18 saunalla', 'saunalle klo 18.']) assert.equal(mayBePlan(text), true, text)
  for (const text of ['Hyvää huomenta!', 'Kiitos, luen sen illalla', 'Maksoin 18 euroa']) assert.equal(mayBePlan(text), false, text)
  const plan = (text, when, start) => parse(JSON.stringify({ plan: true, when, start, end: '', what: 'Sauna' }), { id: 'x', ts: friday, text })
  assert.deepEqual([plan('Nähdään klo 18 saunalla', '', '18:00').day, plan('Nähdään klo 18 saunalla', '', '18:00').starts], ['2026-12-25', '18:00'])
  assert.equal(plan('Nähdään klo 18 saunalla', '', '19:00').is_plan, 0, 'a time the message does not say dates nothing')
  assert.equal(plan('Klo 18.30 sitten', '', '18:00').is_plan, 0)
  // The model's own form of the word: the day is the message's, never today for want of a match.
  assert.equal(plan('Palaveri siirtyy ylihuomiselle, sama aika eli 10.00', 'ylihuomenna', '10:00').day, '2026-12-27')
  assert.equal(plan('Nähdään klo 18 saunalla', 'tänä iltana', '18:00').day, '2026-12-25')
  assert.equal(plan('Nähdään perjantaina klo 18 saunalla', 'huomenna', '18:00').is_plan, 0, 'a day the message does not name')
})

test('paid, due, later and passing on', () => {
  const says = (kind, yes, no) => { for (const t of yes) assert.match(t, wordRegex(kind), t); for (const t of no) assert.doesNotMatch(t, wordRegex(kind), t) }
  says('paid', ['Lasku on maksettu', 'Maksoin sen eilen'], ['Aika on siirretty', 'Maksamme sen'])
  says('owed', ['Eräpäivä 5.1.', 'Lasku erääntyy perjantaina', 'Maksumuistutus'], ['Eräs päivä'])
  says('now', ['Tuu heti', 'korjaa se nyt'], ['nytkin', 'hetipoika'])
  says('later', ['Kysy sitten kun oon kotona', 'ilmoita, kun paketti saapuu', 'Muistuta mua kun olet valmis'], ['Kysy siltä'])
  says('relay', ['Kerro sille että tuun', 'Sano hänelle terveisiä', 'kysy siltä'], ['Kerro minulle'])
  says('says', ['Leo sanoi että se on rikki', 'kuulemma myöhässä'], ['Ota laturi mukaan'])
  assert.equal(isBirthday('Tean synttärit'), true)
})
