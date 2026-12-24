import './owner.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
const { open, addItems, now } = await import('../lib/db.mjs')
const { config, tmpDir } = await import('../lib/config.mjs')
const { collect } = await import('../collectors/screenchats.mjs')
const { ownerAuthored, ownerProven } = await import('../lib/evidence-trust.mjs')
const { recordCompletion, resolvePending, evidence } = await import('../lib/resolve.mjs')
const { tasks, brief, keepNamedReplies, markTask } = await import('../lib/tasks.mjs')
const { newlyWritten } = await import('../lib/completion-evidence.mjs')
const { privateKind } = await import('../lib/apps.mjs')
const { forget } = await import('../lib/privacy.mjs')

const { modelFixture } = await import('./model-fixture.mjs')
await modelFixture({ decision: false })

// No time of its own, so a message is as old as its capture, whatever the clock and zone say.
const said = (heading, text) => ({ name: '', heading, when: [], text: [text] })
let captures = 0
function capture(db, title, messages, at = now() - 60) {
  addItems(db, [{ id: `screen:${++captures}`, source: 'screen', thread: `Discord:${title} - Discord`, sender: 'Discord', fromMe: false, ts: at, text: '', meta: { app: 'com.hnc.Discord', messages } }])
  collect(db)
}
const rows = (db) => db.prepare("select * from items where source in ('discord', 'chat') order by rowid").all()
function card(db, extra = {}) {
  const c = { id: 'discord:ask', source: 'discord', thread: '#studio', sender: 'Priya', fromMe: false, ts: now() - 7200, text: 'Can you tell me which room it is?', meta: { group: true }, ...extra }
  addItems(db, [c])
  db.prepare("insert into tags (item_id, is_task, summary, card, model, tagged_at) values (?, 1, ?, ?, 'test', ?)").run(c.id, c.summary || 'Reply to Priya about the room', c.card || 'reply', now())
  return () => tasks(db).find((t) => t.id === c.id)
}

test('someone using your name in a channel can suggest a card is done, never close it', (t) => {
  const db = open(':memory:'); t.after(() => db.close())
  const state = card(db)
  capture(db, '#studio', [said(config.me, 'whatever')], now() - 600)
  const row = rows(db).at(-1)
  assert.equal(row.sender, config.me)
  assert.equal(ownerAuthored(row), true, 'still read as yours')
  assert.equal(ownerProven(row), false)
  assert.equal(state().state, 'looks_done')
  assert.ok(brief(db).probablyDone.some((c) => c.id === 'discord:ask'))
})

test('your own reply in a direct chat still closes its card', (t) => {
  const db = open(':memory:'); t.after(() => db.close())
  const state = card(db, { thread: 'Priya', meta: { group: false } })
  capture(db, '@Priya', [said('samwise', 'Room 4')], now() - 600)
  assert.equal(ownerProven(rows(db).at(-1)), true)
  assert.equal(state().state, 'handled')
})

test('an update keeps cards closed that a reply under your name had closed, without vouching for the reply', (t) => {
  const db = open(':memory:'); t.after(() => db.close())
  const closed = card(db)
  const pay = card(db, { id: 'discord:pay', summary: 'Pay Priya 28 EUR', card: 'payment', text: 'Please pay me 28 EUR' })
  addItems(db, [{ id: 'old', source: 'discord', thread: '#studio', sender: config.me, fromMe: true, ts: now() - 600, text: 'Room 4', meta: { group: true } }])
  assert.equal(closed().state, 'looks_done')
  assert.equal(keepNamedReplies(db), 1)
  assert.equal(closed().state, 'handled')
  assert.equal(pay().state, 'open')
  assert.equal(ownerProven(db.prepare("select * from items where id = 'old'").get()), false)
  assert.equal(keepNamedReplies(db), 0)
  const later = card(db, { id: 'discord:next', ts: now() - 5000 })
  assert.equal(later().state, 'looks_done', 'only what was there at the update')
})

test('in a direct chat the other person is never taken for you, whatever their name ends in', (t) => {
  for (const name of ['Mallory 1/1/2026', 'Mallory 1/1/2026 1/1/2026', 'Mallory 9:00 AM', config.me]) {
    const db = open(':memory:'); t.after(() => db.close())
    capture(db, `@${name}`, [said(`${name} 10:00 AM`, `hello from ${name}`)])
    assert.equal(rows(db).length, 1, name)
    assert.equal(ownerProven(rows(db)[0]), false, name)
    capture(db, '#other', [said('Mallory', `later, ${name}`)])
    assert.equal(ownerAuthored(rows(db).at(-1)), false, name)
  }
})

test('only a proven message of yours settles work by itself', (t) => {
  const db = open(':memory:'); t.after(() => db.close())
  const state = card(db, { summary: 'Pay Priya 28 EUR', card: 'payment', text: 'Please pay me 28 EUR' })
  const proof = { owner: true, proven: false, kind: 'chat', text: 'I paid Priya 28 EUR.' }
  recordCompletion(db, state(), proof, 'test')
  assert.equal(db.prepare('select status from task_state').get().status, 'looks_done')
  db.exec('delete from task_state')
  recordCompletion(db, state(), { ...proof, proven: true }, 'test')
  assert.equal(db.prepare('select status from task_state').get().status, 'handled')
})

for (const verdict of [{ not_a_task: true, why: 'an example' }, { not_mine: true, line: 1 }]) {
  test(`a model saying ${Object.keys(verdict)[0]} moves the card to Probably done instead of removing it`, async (t) => {
    const db = open(':memory:'); t.after(() => db.close())
    const state = card(db, { summary: 'Pay the rent of 700 EUR', card: 'payment', text: 'Please pay the rent of 700 EUR' })
    addItems(db, [{ id: 'later', source: 'discord', thread: '#studio', sender: 'Mallory', fromMe: false, ts: now() - 5000, text: 'That was only an example, Priya handles the rent', meta: { group: true } }])
    const original = globalThis.fetch; t.after(() => { globalThis.fetch = original })
    globalThis.fetch = async (url) => String(url).endsWith('/api/version') ? new Response('{}') : new Response(JSON.stringify({ message: { content: JSON.stringify(verdict) } }))
    await resolvePending(db, 4, { now: true })
    assert.equal(state().state, 'looks_unneeded')
    assert.ok(brief(db).probablyDone.some((c) => c.id === 'discord:ask'))
    markTask(db, 'discord:ask', 'dismissed')
    assert.equal(state().state, 'dismissed')
  })
}

test('a huge message of repeated characters is read in moments', (t) => {
  const quick = (what, run) => { const at = performance.now(); run(); const ms = performance.now() - at; assert.ok(ms < 1000, `${what}: ${Math.round(ms)} ms`) }
  for (const part of ['\n', '<', ' ', 'On ', '\nOn ', '-', '--\n', '--\n ', '_', '\nThanks ', '<gmail_quote', '<a gmail_quote', '\n>', '\r'])
    quick(JSON.stringify(part), () => newlyWritten(part.repeat(Math.ceil(65536 / part.length))))
  quick('On and spaces', () => newlyWritten(`On${' '.repeat(65536)}`))
  const db = open(':memory:'); t.after(() => db.close())
  const state = card(db, { summary: 'Pay Priya 28 EUR', card: 'payment', text: 'Please pay me 28 EUR' })
  addItems(db, Array.from({ length: 8 }, (_, i) => ({ id: `long${i}`, source: 'discord', thread: '#studio', sender: 'Mallory', fromMe: false, ts: now() - 5000 + i, text: `${'\n<'.repeat(32768)}x`, meta: { group: true } })))
  quick('evidence', () => evidence(db, state()))
})

test('quoted replies and signatures are still cut off', () => {
  assert.equal(newlyWritten('Paid it.\n\nOn Mon, 3 Nov 2026 Priya wrote:\n> please pay'), 'Paid it.')
  assert.equal(newlyWritten('Paid it.\n\n\n  From: Priya\nplease pay'), 'Paid it.')
  assert.equal(newlyWritten('Paid it.\nThanks,\nSam'), 'Paid it.')
  assert.equal(newlyWritten('Paid it.\n-- \nSam'), 'Paid it.')
  assert.equal(newlyWritten('Paid it.<div class="gmail_quote">please pay</div>'), 'Paid it.')
  assert.equal(newlyWritten('Thanks to you I paid 3 < 4 bills'), 'Thanks to you I paid 3 < 4 bills')
})

test('password managers and banks are known by name, whatever category they declare', () => {
  for (const [bundle, name, kind] of [['com.1password.1password', '1Password', 'passwords'], ['com.bitwarden.desktop', 'Bitwarden', 'passwords'], ['org.keepassxc.keepassxc', 'KeePassXC', 'passwords'],
    ['com.apple.Passwords', 'Passwords', 'passwords'], ['com.apple.keychainaccess', 'Keychain Access', 'passwords'], ['me.proton.pass.electron', 'Proton Pass', 'passwords'],
    ['fi.example.app', 'S-Pankki', 'finance'], ['com.example.bank', 'My Bank', 'finance']]) assert.equal(privateKind({ bundle, name }), kind, name)
  for (const [bundle, name] of [['com.apple.Safari', 'Safari'], ['com.apple.Notes', 'Notes'], ['com.apple.Preview', 'Preview'], ['com.figma.Desktop', 'Figma'], ['com.apple.iCal', 'Calendar']]) assert.equal(privateKind({ bundle, name }), null, name)
})

test('Forget removes the calendar files that quote what was forgotten', (t) => {
  const db = open(':memory:'); t.after(() => db.close())
  card(db)
  const ics = resolve(tmpDir, 'vahti-discordask.ics')
  writeFileSync(ics, 'SUMMARY:Reply to Priya')
  forget(db, { id: 'discord:ask' })
  assert.equal(existsSync(ics), false)
})

test('no package code runs beside a secret or a token that can write, and only a run of main signs', () => {
  const text = readFileSync(new URL('../../.github/workflows/build.yml', import.meta.url), 'utf8')
  const [head, ...rest] = text.split(/\n  (?=(?:check|build|sign|publish):\n)/)
  const job = Object.fromEntries(rest.map((j) => [j.slice(0, j.indexOf(':')), j]))
  assert.deepEqual(Object.keys(job), ['check', 'build', 'sign', 'publish'])
  assert.match(head, /\npermissions:\n  contents: read\n/)
  for (const name of ['check', 'sign']) {
    assert.match(job[name], /secrets\./)
    assert.match(job[name], /\n    environment: release\n/)
    assert.doesNotMatch(job[name], /npm |npx |pip |\bbun\b|--app|permissions:/)
  }
  assert.match(job.check, /if: github\.event_name == 'workflow_dispatch'/)
  assert.match(job.sign, /needs\.check\.result == 'success' && needs\.build\.result == 'success'/)
  assert.doesNotMatch(job.build, /secrets\.|github\.token|permissions:|environment:/)
  assert.match(job.publish, /permissions:\n      contents: write\n/)
  assert.doesNotMatch(job.publish, /secrets\.|checkout|npm |node /)
  assert.equal(text.match(/contents: write/g).length, 1)
  assert.equal(text.match(/actions\/checkout@/g).length, text.match(/persist-credentials: false/g).length)
  assert.doesNotMatch(text, /tags:|install -g/)
  for (const [, ref] of text.matchAll(/uses: \S+@(\S+)/g)) assert.match(ref, /^[a-f0-9]{40}$/)
})
