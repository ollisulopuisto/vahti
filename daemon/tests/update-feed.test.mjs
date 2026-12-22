import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appcast, checkNewer, entry, notes, privateKey, publicKey } from '../../scripts/update-feed.mjs'

const script = fileURLToPath(new URL('../../scripts/update-feed.mjs', import.meta.url))
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8')
// The first published Ed25519 test key (RFC 8032, 7.1), in the form generate_keys -x writes.
const seed = Buffer.from('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60', 'hex').toString('base64')
const pub = Buffer.from('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a', 'hex').toString('base64')
const feed = (more = {}) => appcast({ dmg: Buffer.from('a disk image'), url: 'https://example.com/v1.2.3/Vahti.dmg', version: '1.2.3', build: '9', minOS: '14.0',
  inApp: pub, key: privateKey(seed), summary: 'Faster & <better>', ...more })

test('the public key comes from the exported private key', () => assert.equal(publicKey(privateKey(`${seed}\n`)), pub))

test('a key in another form is refused and never printed', () => {
  const old = Buffer.alloc(96, 7).toString('base64')
  for (const bad of ['', undefined, 'not base64!', old]) assert.throws(() => privateKey(bad), /32 bytes/)
  const run = spawnSync(process.execPath, [script, 'public-key'], { env: { VAHTI_SPARKLE_PRIVATE_KEY: old }, encoding: 'utf8' })
  assert.equal(run.status, 1)
  assert.ok(!(run.stdout + run.stderr).includes(old))
})

test('the feed carries the size and a signature of the exact disk image', () => {
  const text = feed()
  const signature = Buffer.from(text.match(/sparkle:edSignature="([^"]+)"/)[1], 'base64')
  const key = createPublicKey(privateKey(seed))
  assert.ok(verify(null, Buffer.from('a disk image'), key, signature))
  assert.ok(!verify(null, Buffer.from('another image'), key, signature))
  assert.match(text, /length="12"/)
  assert.match(text, /<sparkle:version>9</)
  assert.match(text, /&lt;p&gt;Faster &amp;amp; &amp;lt;better&amp;gt;&lt;\/p&gt;/)
})

test('a feed the built app could not verify is refused', () => {
  const other = publicKey(generateKeyPairSync('ed25519').privateKey)
  assert.throws(() => feed({ inApp: other }), /another public key/)
  assert.throws(() => feed({ inApp: '' }), /another public key/)
})

test('a build must be higher than the published one, by number', () => {
  checkNewer(null, '1')
  checkNewer(feed(), '10')
  for (const build of ['9', '8']) assert.throws(() => checkNewer(feed(), build), /raise CFBundleVersion/)
  assert.throws(() => checkNewer(null, '1.2'), /whole number/)
  assert.throws(() => checkNewer('<html></html>', '10'), /no build number/)
})

test('a release needs its changelog entry', () => {
  const list = [{ version: '1.0', title: 'T', notes: ['a', 'b'] }]
  assert.equal(notes(entry(list, '1.0')), 'T\n\n- a\n- b')
  assert.throws(() => entry(list, '1.1'), /no entry for 1.1/)
})

test('the command writes the feed for the current changelog entry', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vahti-feed-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'a.dmg'), 'image')
  const { version } = JSON.parse(read('app/changelog.json'))[0]
  const out = execFileSync(process.execPath, [script, 'appcast', join(dir, 'a.dmg'), 'https://example.com/a.dmg', version, '5', '14.0', pub],
    { env: { VAHTI_SPARKLE_PRIVATE_KEY: seed }, encoding: 'utf8' })
  assert.match(out, /length="5"/)
})

test('only a build given the public key updates itself, and only main and version tags see the private one', () => {
  assert.doesNotMatch(read('app/Info.plist'), /SUPublicEDKey/)
  assert.match(read('app/Info.plist'), /<key>SUEnableAutomaticChecks<\/key>\s*<false\/>/)
  assert.match(read('app/main.swift'), /if bundled, MainActor\.assumeIsolated\(\{ Updater\.available \}\)/)
  const workflow = read('.github/workflows/build.yml')
  const uses = workflow.split('\n').filter((l) => l.includes('secrets.SPARKLE_PRIVATE_KEY'))
  assert.equal(uses.length, 2)
  assert.match(uses[0], /github\.ref == 'refs\/heads\/main' \|\| startsWith\(github\.ref, 'refs\/tags\/v'\)/)
  assert.match(workflow, /name: Sign the update feed\n\s+id: feed\n\s+if: steps\.updates\.outputs\.public_key != ''/)
  assert.match(workflow, /inputs\.notarize && !inputs\.publish/)
})
