import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const source = readFileSync('../app/PrivateWindow.swift', 'utf8')

test('the copy check asks for a private window by every name', () => {
  assert.match(readFileSync('../app/main.swift', 'utf8'), /as\? String, PrivateWindow\.named\(in: s\) \{ return true \}/)
})

test('a private window is recognised in the browser\'s own language', { skip: process.platform !== 'darwin' }, () => {
  const yes = ['New Tab - Google Chrome (Incognito)', 'Uusi välilehti – Google Chrome (Incognito-tila)', 'Yksityinen selaus', 'Mozilla Firefox — Yksityinen selaustila',
    'Mozilla Firefox (yksityinen selaus)', 'Mozilla Firefox — Privat surfning', 'Ny flik (Inkognito)', 'InPrivate', 'Neuer Tab (anonym)', 'Navigation privée', 'プライベートブラウズ']
  const no = ['Helsingin Sanomat', 'Yksityinen terveydenhuolto', 'Anonym in Berlin', 'Privat sjukvård', 'Private equity', '']
  const list = (items) => `[${items.map((s) => JSON.stringify(s)).join(', ')}]`
  const script = `${source}
for s in ${list(yes)} { precondition(PrivateWindow.named(in: s), "missed: " + s) }
for s in ${list(no)} { precondition(!PrivateWindow.named(in: s), "wrongly private: " + s) }
`
  execFileSync('swift', ['-'], { input: script, timeout: 60000, stdio: 'pipe' })
})
