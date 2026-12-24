import './owner.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveDue } from '../lib/dates.mjs'

// Sat 2026-10-10 13:53 in Zagreb, the invented owner's timezone (owner.mjs)
const sat = Date.UTC(2026, 9, 10, 11, 53) / 1000

test('weekday words resolve forward from the sent date', () => {
  assert.equal(resolveDue('u pon', '2026-10-19', sat, 'moze to u pon rijesimo'), '2026-10-12')
  assert.equal(resolveDue('u petak', '', sat, 'vidimo se u petak'), '2026-10-16')
  assert.equal(resolveDue('subotu', '', sat, 'u subotu opet'), '2026-10-17')
})

test('relative words', () => {
  assert.equal(resolveDue('sutra', '', sat, 'javi mi sutra'), '2026-10-11')
  assert.equal(resolveDue('prekosutra', '', sat, 'prekosutra je rok'), '2026-10-12')
  assert.equal(resolveDue('večeras', '', sat, 'Riješit ću to večeras'), '2026-10-10')
  assert.equal(resolveDue('u 22:30', '', sat, 'Ej Nika, može u 22:30?'), '2026-10-10')
})

test('explicit dates', () => {
  assert.equal(resolveDue('do 31.10.2026', '', sat, 'za plaćanje do 31.10.2026'), '2026-10-31')
  assert.equal(resolveDue('25.9.', '', sat, 'molimo do 25.9. uplatite'), '2026-09-25')
  assert.equal(resolveDue('20 lis', '', sat, 'utorak, 20 lis u 09:00'), '2026-10-20')
  assert.equal(resolveDue('15.1.', '', Date.UTC(2026, 11, 20) / 1000, 'rok je 15.1.'), '2027-01-15')
})

test('words that are not in the message are ignored', () => {
  assert.equal(resolveDue('tomorrow', '2026-10-11', sat, 'Please send the diagram'), '')
  assert.equal(resolveDue('', '2026-10-11', sat, 'anything'), '')
})

test('an hour is not a Saturday', () => {
  assert.equal(resolveDue('sat', '', sat, 'treba mi jos sat'), '')
})

test('a clock time means the day it was sent', () => {
  for (const words of ['9h', '09:05', 'u 15.13', 'u 15.13.', '23:59', '24:00']) assert.equal(resolveDue(words, '', sat, `dolazim ${words}`), '2026-10-10', words)
})

test('the last day of February follows the year', () => {
  assert.equal(resolveDue('29.2.2028', '', sat, 'do 29.2.2028'), '2028-02-29')
  assert.equal(resolveDue('29.2.2027', '', sat, 'do 29.2.2027'), '')
})

test('a day or month that does not exist is no date', () => {
  // Not even when the model made one of it.
  for (const words of ['32.10.', '31.2.', '31.4.2027', '15.0.', '15.13.2026', '24.13.', '32 lis']) for (const model of ['', '2027-03-03'])
    assert.equal(resolveDue(words, model, sat, `rok je ${words}`), '', `${words} ${model}`)
  for (const words of ['45:10', '24:01']) assert.equal(resolveDue(words, '', sat, `rok je ${words}`), '', words)
})
