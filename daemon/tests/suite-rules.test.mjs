import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'

// What keeps the other tests honest: none of them quietly stops running, and none of them reads the machine it is on.
const here = new URL('./', import.meta.url)
const files = readdirSync(here).filter((name) => name.endsWith('.test.mjs') && name !== 'suite-rules.test.mjs')
  .map((name) => [name, readFileSync(new URL(name, here), 'utf8')])

test('a test is only skipped where it cannot run at all', () => {
  // Swift and AppKit need a Mac, where CI runs them. The layer pass needs MLX, which the Linux job installs.
  const allowed = ["skip: process.platform !== 'darwin' }", "skip: !process.env.VAHTI_MLX_PYTHON && !existsSync(python) && 'no Python with MLX on this machine' }", 'skip: !available }']
  for (const [name, text] of files) {
    for (const [skip] of text.matchAll(/\bskip\b(?=\s*[:(]).*?(?:\}|$)/gm)) assert.ok(allowed.includes(skip), `${name}: ${skip}`)
    assert.doesNotMatch(text, /\b(?:test|it|describe|t)\.(?:only|todo|skip)\b|\b(?:only|todo):\s*true|\bxit\(/, name)
  }
})

test('every Swift test says it needs a Mac', () => {
  for (const [name, text] of files) for (const block of text.split(/^(?=(?:for \(.*\) )?test\()/m).slice(1)) {
    if (/execFileSync\('(?:swiftc|xcrun)'/.test(block)) assert.match(block.split('\n')[0], /skip: process\.platform !== 'darwin'/, name)
  }
})

// Whether loading a file loads the owner's settings (lib/config.mjs), directly or through what it imports.
const settings = new URL('../lib/config.mjs', here).href, known = new Map()
function readsSettings(url) {
  if (url.href === settings) return true
  if (known.has(url.href)) return known.get(url.href)
  known.set(url.href, false)
  const found = [...readFileSync(url, 'utf8').matchAll(/^(?:import|export|\}).*?['"](\.[^'"]+\.mjs)['"]/gm)].some(([, path]) => readsSettings(new URL(path, url)))
  known.set(url.href, found)
  return found
}

test('no test runs on the owner\'s own settings or vault', () => {
  for (const [name, text] of files) {
    // Before the first use of the daemon's code: static imports run first, so there only an earlier import counts.
    const own = text.search(/^import '\.\/owner\.mjs'$/m)
    const linked = [...text.matchAll(/^import .*from '(\.\.\/(?:lib|collectors)\/[^']+)'/gm)].find(([, path]) => readsSettings(new URL(path, here)))?.index ?? -1
    const loaded = text.search(/import\('\.\.\/(?:lib|collectors)\//)
    const set = text.search(/process\.env\.VAHTI_DATA_DIR\s*=/)
    if (own >= 0) assert.ok((linked < 0 || own < linked) && (loaded < 0 || own < loaded), `${name}: import owner.mjs first`)
    else if (linked >= 0) assert.fail(`${name}: reads the daemon before a data folder is set; import './owner.mjs' first`)
    else if (loaded >= 0) assert.ok(set >= 0 && set < loaded, `${name}: set VAHTI_DATA_DIR or import './owner.mjs' first`)
  }
})
