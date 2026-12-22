// The signed update feed (appcast.xml) that Vahti's updater reads (app/Updater.swift), made in the build workflow.
//
//   node scripts/update-feed.mjs public-key
//   node scripts/update-feed.mjs check VERSION BUILD
//   node scripts/update-feed.mjs notes VERSION
//   node scripts/update-feed.mjs appcast DMG URL VERSION BUILD MIN_OS PUBLIC_KEY > appcast.xml
//
// VAHTI_SPARKLE_PRIVATE_KEY holds the private key as Sparkle's generate_keys -x exports it. It's never printed.
// PUBLIC_KEY is the one inside the built app: a feed it couldn't verify is refused. See docs/updates.md.
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const FEED = 'https://github.com/ollisulopuisto/vahti/releases/latest/download/appcast.xml'
const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex')

export function privateKey(text) {
  const seed = Buffer.from(String(text || '').trim(), 'base64')
  if (seed.length !== 32 || seed.toString('base64') !== String(text).trim()) throw Error('the Sparkle private key is not 32 bytes of base64, as generate_keys -x writes it')
  return createPrivateKey({ key: Buffer.concat([PKCS8, seed]), format: 'der', type: 'pkcs8' })
}
export const publicKey = (key) => createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64')

export function entry(changelog, version) {
  const found = changelog.find((r) => r.version === version)
  if (!found) throw Error(`app/changelog.json has no entry for ${version}`)
  return found
}
export const notes = (r) => [r.title, '', ...r.notes.map((n) => `- ${n}`)].join('\n')

// Sparkle offers a build only when its number is higher than the installed one.
export function checkNewer(feed, build) {
  if (!/^[1-9]\d*$/.test(build)) throw Error(`CFBundleVersion ${build} is not a whole number`)
  if (feed == null) return
  const last = feed.match(/<sparkle:version>(\d+)<\/sparkle:version>/)?.[1]
  if (!last) throw Error('the published feed has no build number')
  if (Number(build) <= Number(last)) throw Error(`build ${build} is not higher than the published ${last}: raise CFBundleVersion`)
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function appcast({ dmg, url, version, build, minOS, inApp, key, summary, date = new Date() }) {
  if (publicKey(key) !== inApp) throw Error('the app carries another public key than the one that signs this feed')
  const signature = sign(null, dmg, key)
  if (!verify(null, dmg, createPublicKey(key), signature)) throw Error('the signature does not verify')
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel>
    <title>Vahti</title>
    <item>
      <title>Vahti ${xml(version)}</title>
      <pubDate>${date.toUTCString().replace('GMT', '+0000')}</pubDate>
      <sparkle:version>${xml(build)}</sparkle:version>
      <sparkle:shortVersionString>${xml(version)}</sparkle:shortVersionString>
      <sparkle:minimumSystemVersion>${xml(minOS)}</sparkle:minimumSystemVersion>
      <description>${xml(`<p>${xml(summary)}</p>`)}</description>
      <enclosure url="${xml(url)}" sparkle:edSignature="${signature.toString('base64')}" length="${dmg.length}" type="application/octet-stream"/>
    </item>
  </channel>
</rss>
`
}

async function published() {
  const response = await fetch(FEED, { signal: AbortSignal.timeout(30_000) })
  if (response.status === 404) return null // Nothing published with a feed yet.
  if (!response.ok) throw Error(`could not read the published feed: HTTP ${response.status}`)
  return response.text()
}

async function main([command, ...args]) {
  const secret = () => privateKey(process.env.VAHTI_SPARKLE_PRIVATE_KEY)
  const changelog = () => JSON.parse(readFileSync(new URL('../app/changelog.json', import.meta.url), 'utf8'))
  if (command === 'public-key') console.log(publicKey(secret()))
  else if (command === 'check') { entry(changelog(), args[0]); checkNewer(await published(), args[1]) }
  else if (command === 'notes') console.log(notes(entry(changelog(), args[0])))
  else if (command === 'appcast' && args.length === 6) {
    const [dmg, url, version, build, minOS, inApp] = args, r = entry(changelog(), version)
    process.stdout.write(appcast({ dmg: readFileSync(dmg), url, version, build, minOS, inApp, key: secret(), summary: r.summary || r.title }))
  } else throw Error('usage: public-key | check VERSION BUILD | notes VERSION | appcast DMG URL VERSION BUILD MIN_OS PUBLIC_KEY')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => { console.error(`update-feed: ${e.message}`); process.exit(1) })
}
