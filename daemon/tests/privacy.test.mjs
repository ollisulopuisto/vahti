import './owner.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addItems, open } from '../lib/db.mjs'
import { adult, adultHost, forget, forgetKey, forgotten, keep } from '../lib/privacy.mjs'

test('adult sites are caught by name, by top level domain and by words in the host', () => {
  for (const h of ['www.pornhub.com', 'de.xhamster.com', 'something.xxx', 'free-porn-tube.net', 'hotsexcam.sex', 'nudes-daily.com']) assert.ok(adultHost(h), h)
  for (const h of ['sussex.ac.uk', 'essex.gov.uk', 'expornent.com'.replace('porn', 'pon'), 'github.com', 'example.com', 'middlesex.edu']) assert.ok(!adultHost(h), h)
})

test('searches, page titles and file names with adult words are dropped, ordinary ones kept', () => {
  assert.ok(adult({ source: 'browser', thread: 'google.com', text: 'Searched Google: best porn sites' }))
  assert.ok(adult({ source: 'browser', thread: 'duckduckgo.com', text: 'seks video at DuckDuckGo' }))
  assert.ok(adult({ source: 'downloads', thread: 'Downloads', text: 'Downloaded nsfw_pack.zip (2 MB)' }))
  assert.ok(!adult({ source: 'browser', thread: 'bbc.co.uk', text: 'Weather in Sussex and Essex' }))
  assert.ok(!adult({ source: 'browser', thread: 'google.com', text: 'Searched Google: OBS sexagesimal timecode' }))
})

test('people joking in chats are kept, but a link to an adult site is not', () => {
  assert.ok(!adult({ source: 'whatsapp', thread: 'Workshop', text: 'ovo je porno od koda haha' }))
  assert.ok(adult({ source: 'whatsapp', thread: 'Workshop', text: 'gledaj https://www.xvideos.com/video123' }))
})

test('a forgotten mail stays out when another mail app brings the same one under another id', () => {
  const mail = { id: 'mail:apple:1', source: 'mail', thread: 'Garden plan', sender: 'Nika', ts: 1_800_000_000, text: 'The plan',
    meta: { messageId: '<plan@example.test>', client: 'apple-mail', from: ['nika@example.test'], to: ['sam@example.test'] } }
  const copy = { ...mail, id: 'mail:gmail:9', meta: { ...mail.meta, client: 'gmail', providerMessageId: 'g9' } }
  const db = open(':memory:')
  try {
    addItems(db, [mail])
    forget(db, { id: db.prepare('select id from items').get().id })
    assert.equal(keep(copy, forgotten(db)), false)
    assert.equal(keep({ ...copy, meta: { ...copy.meta, messageId: '<other@example.test>', providerMessageId: 'g10' } }, forgotten(db)), true)
  } finally { db.close() }
})

test('a chat forgotten before MCP sources were told apart stays out', () => {
  const item = { id: 'n1', source: 'mcp', thread: 'mcp:fixture:Garden', text: 'x', meta: { threadVersion: 1, channel: 'Garden' } }
  const gone = new Set([forgetKey('thread', 'mcp', 'Garden')])
  assert.equal(keep(item, gone), false)
  assert.equal(keep({ ...item, meta: JSON.stringify(item.meta) }, gone), false)
  assert.equal(keep({ ...item, meta: { ...item.meta, channel: 'Workshop' } }, gone), true)
  assert.equal(keep({ ...item, source: 'whatsapp' }, gone), true)
})
