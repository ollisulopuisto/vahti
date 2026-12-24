import './owner.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspectGit } from '../lib/safe-git.mjs'

test('status cannot run clean/process filters, hooks or inherited Git configuration', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'vahti-git-test-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const git = (...args) => execFileSync('/usr/bin/git', ['-C', dir, ...args], { stdio: 'ignore', env: { PATH: '/usr/bin:/bin', HOME: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } })
  git('init'); git('config', 'user.name', 'Sam'); git('config', 'user.email', 'sam@example.test'); git('config', 'commit.gpgsign', 'false')
  for (const f of ['clean.txt', 'process.txt']) writeFileSync(join(dir, f), 'before\n')
  git('add', '.'); git('commit', '-qm', 'Fixture')
  writeFileSync(join(dir, '.gitattributes'), 'clean.txt filter=clean\nprocess.txt filter=process\n')
  for (const f of ['clean', 'process']) {
    const hook = join(dir, `${f}.sh`)
    writeFileSync(hook, `#!/bin/sh\ntouch '${dir}/${f}.marker'\ncat\n`, { mode: 0o700 })
    git('config', `filter.${f}.${f}`, hook)
    git('config', `filter.${f}.required`, 'true')
    writeFileSync(join(dir, `${f}.txt`), 'after\n')
  }
  const inherited = process.env.GIT_CONFIG_COUNT
  process.env.GIT_CONFIG_COUNT = 'broken'
  t.after(() => { if (inherited === undefined) delete process.env.GIT_CONFIG_COUNT; else process.env.GIT_CONFIG_COUNT = inherited })
  const result = await inspectGit(dir, ['status', '--porcelain', '--untracked-files=no'])
  assert.match(result, /clean.txt/); assert.match(result, /process.txt/)
  assert.equal(existsSync(join(dir, 'clean.marker')), false)
  assert.equal(existsSync(join(dir, 'process.marker')), false)
  git('config', 'include.path', '/dev/null')
  assert.ok(await inspectGit(dir, ['log', '-1', '--format=%h']))
})

test('invalid repository inspection rejects instead of reporting clean', async () => {
  await assert.rejects(inspectGit('/does-not-exist', ['status', '--porcelain']))
})

test('a SHA-256 repository is read too', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'vahti-git-test-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const git = (...args) => execFileSync('/usr/bin/git', ['-C', dir, ...args], { stdio: 'pipe', encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } })
  git('init', '--object-format=sha256'); writeFileSync(join(dir, 'a.txt'), 'before\n')
  git('add', '.'); git('-c', 'user.name=Sam', '-c', 'user.email=sam@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Fixture')
  assert.equal((await inspectGit(dir, ['log', '-1', '--format=%H'])).trim(), git('rev-parse', 'HEAD').trim())
})

test('only what really changed is reported, and a repository with no commits yet is not an error', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'vahti-git-test-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const git = (...args) => execFileSync('/usr/bin/git', ['-C', dir, ...args], { stdio: 'ignore', env: { PATH: '/usr/bin:/bin', HOME: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } })
  const status = () => inspectGit(dir, ['status', '--porcelain', '--untracked-files=no'])
  git('init')
  assert.equal(await status(), '')
  for (const f of ['same.txt', 'edited.txt']) writeFileSync(join(dir, f), 'before\n')
  git('add', '.'); git('-c', 'user.name=Sam', '-c', 'user.email=sam@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Fixture')
  assert.equal(await status(), '')
  writeFileSync(join(dir, 'edited.txt'), 'after, longer\n')
  assert.equal((await status()).trimEnd(), ' M edited.txt')
})

test('a submodule\'s own configuration never runs anything either', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'vahti-git-test-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const sub = join(dir, 'sub'), marker = join(dir, 'ran.marker')
  const git = (at, ...args) => execFileSync('/usr/bin/git', ['-C', at, '-c', 'user.name=Sam', '-c', 'user.email=sam@example.test', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore', env: { PATH: '/usr/bin:/bin', HOME: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } })
  git(dir, 'init'); git(dir, 'init', sub)
  writeFileSync(join(sub, 'a.txt'), 'before\n'); writeFileSync(join(sub, '.gitattributes'), 'a.txt filter=x\n')
  git(sub, 'add', '.'); git(sub, 'commit', '-qm', 'Fixture')
  git(dir, 'add', 'sub'); git(dir, 'commit', '-qm', 'Fixture')
  writeFileSync(join(dir, 'x.sh'), `#!/bin/sh\ntouch '${marker}'\ncat\n`, { mode: 0o700 })
  git(sub, 'config', 'filter.x.clean', join(dir, 'x.sh'))
  // The same size as before: only then does git have to run the filter to see whether the file changed.
  writeFileSync(join(sub, 'a.txt'), 'beforf\n')
  await inspectGit(dir, ['status', '--porcelain', '--untracked-files=all', '--', 'sub'])
  assert.equal(existsSync(marker), false)
})
