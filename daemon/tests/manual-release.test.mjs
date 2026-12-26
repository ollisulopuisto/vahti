import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
const workflow = readFileSync(new URL('../../.github/workflows/build.yml', import.meta.url), 'utf8')
const verify = readFileSync(new URL('../../scripts/verify-notarized.sh', import.meta.url), 'utf8')
test('manual notarized builds fail closed and deliver to Releases, keeping handed-over files a day', () => {
  assert.match(workflow, /has_cert.*!=.*true.*\|\|.*has_notary/)
  assert.match(workflow, /Notarized builds require both/)
  assert.match(workflow, /tag_name: manual-vahti/)
  assert.match(workflow, /draft: true/)
  assert.match(workflow, /manual\.\$\{\{ github.run_number \}\}-macos-arm64\.dmg/)
  assert.match(workflow, /shasum -a 256/)
  const uploads = workflow.split(/\n      - /).filter(s => s.includes('actions/upload-artifact@'))
  assert.equal(uploads.length, 2)
  for (const s of uploads) assert.match(s, /retention-days: 1\n/)
  assert.match(uploads[0], /if: needs\.check\.result == 'success'/)
})
test('release verification checks final DMG and mounted Vahti app', () => {
  for (const check of ['stapler validate "$DMG"', 'stapler validate "$APP"', 'hdiutil attach', 'TeamIdentifier=LWSR8T5392', 'to.sulopuis.vahti', 'lipo "$APP/Contents/MacOS/Vahti" -verify_arch arm64', 'lipo "$APP/Contents/Resources/runtime/node" -verify_arch arm64', 'lipo "$APP/Contents/Resources/runtime/disclaim" -verify_arch arm64', 'spctl --assess --type execute']) assert.ok(verify.includes(check), check)
})

test('lipo input precedes variadic verify_arch option', () => {
  const lines = verify.split('\n').filter(line => line.startsWith('lipo '))
  assert.equal(lines.length, 3)
  for (const line of lines) {
    assert.match(line, /^lipo "[^"\n]+" -verify_arch arm64$/)
  }
})

const root = new URL('../../', import.meta.url)
const workflows = readdirSync(new URL('.github/workflows/', root)).map((name) => [name, readFileSync(new URL(`.github/workflows/${name}`, root), 'utf8')])
test('every workflow names the exact version of what it runs, and only publishing may write', () => {
  assert.ok(workflows.length >= 4)
  for (const [name, text] of workflows) {
    // A tag can be moved to other code; a commit cannot.
    for (const [, used] of text.matchAll(/^\s*(?:- )?uses: *(.+)$/gm)) assert.match(used, /^[\w.-]+\/[\w./-]+@[a-f0-9]{40} # v\d/, `${name}: ${used}`)
    assert.match(text, /^permissions:\n  contents: read$/m, name)
    const writes = [...text.matchAll(/^\s+[\w-]+: write\b/gm)].map(([line]) => line.trim())
    assert.deepEqual(writes, name === 'build.yml' ? ['contents: write'] : [], name)
  }
})

test('Node is known to be the Node.js Foundation\'s before the build runs it', () => {
  const lines = readFileSync(new URL('scripts/package-app.sh', root), 'utf8').split('\n')
  const checked = lines.findIndex((l) => /^codesign --verify --strict -R .*anchor apple generic.*subject\.OU\] = "HX7739G8FX".*"\$NODE_DIR\/bin\/node" \|\| die /.test(l))
  const run = lines.findIndex((l) => /^\s*(?:\(.*)?"\$NODE_DIR\/bin\/node" /.test(l))
  assert.ok(checked > 0 && run > checked, `checked on line ${checked + 1}, run on line ${run + 1}`)
})

test('in a downloaded Vahti another program can only have it show what opening it shows', () => {
  const app = readFileSync(new URL('app/main.swift', root), 'utf8')
  const observer = app.slice(app.indexOf('addObserver(forName: .init("to.sulopuis.vahti.show")'))
  const first = observer.slice(0, observer.indexOf('else if')).match(/assumeIsolated \{\n(?:\s*\/\/.*\n)*\s*(.*)\n/)[1]
  assert.equal(first, 'if bundled { viewer.show(page == "/setup" ? page : "/") }')
})
