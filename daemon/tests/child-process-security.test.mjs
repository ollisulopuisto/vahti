import './owner.mjs'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { childEnv, executable, execFileSync, launch } from '../lib/child-process.mjs'
const dir = mkdtempSync(join(tmpdir(), 'vahti-env-'))
after(() => rmSync(dir, { recursive: true, force: true }))
test('hostile inherited paths and interpreter startup settings never reach children', () => {
  const before = { ...process.env }
  const marker = join(dir, 'executed')
  writeFileSync(join(dir, 'id'), `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o700 })
  writeFileSync(join(dir, 'sitecustomize.py'), `open(${JSON.stringify(marker)}, 'w').close()`)
  const poison = { PATH: dir, PYTHONPATH: dir, PYTHONHOME: dir, PYTHONSTARTUP: marker, NODE_OPTIONS: '--import=' + marker, DYLD_INSERT_LIBRARIES: marker, LD_PRELOAD: marker }
  try {
    Object.assign(process.env, poison)
    const env = JSON.parse(execFileSync(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(process.env))'], { encoding: 'utf8' }))
    for (const key of Object.keys(poison).filter(k => k !== 'PATH')) assert.equal(env[key], undefined)
    assert.notEqual(env.PATH, dir)
    assert.equal(executable('id'), '/usr/bin/id')
    execFileSync('id', ['-u'])
    const flags = JSON.parse(execFileSync('python3', ['-I', '-E', '-c', 'import sys,json; print(json.dumps([sys.flags.isolated,sys.flags.ignore_environment]))'], { encoding: 'utf8' }))
    assert.deepEqual(flags, [1, 1])
    assert.equal(existsSync(marker), false)
    for (const key of Object.keys(poison).filter(k => k !== 'PATH')) assert.equal(childEnv(poison)[key], undefined)
  } finally { process.env = before }
})
test('app and inference workers use controlled environment and isolated Python flags', () => {
  const app = readFileSync(new URL('../../app/main.swift', import.meta.url), 'utf8')
  assert.doesNotMatch(app, /child.environment = ProcessInfo/)
  for (const file of ['runtime', 'second', 'speak']) {
    const source = readFileSync(new URL(`../lib/${file}.mjs`, import.meta.url), 'utf8')
    assert.doesNotMatch(source, /\.\.\.process.env|env: process.env/)
    // -B (no bytecode) may lead: the signed bundle must not be written into (see sidecar-bytecode.test.mjs).
    assert.match(source, /\[\s*(?:["']-B["'],\s*)?["']-I["'],\s*["']-E["']/)
  }
})
test('a child\'s own settings pass, but not where to look for programs or the worker\'s tag', () => {
  const plain = childEnv(), env = childEnv({ PATH: dir, VAHTI_WORKER_TAG: 'forged', VAHTI_SIDECAR_TOKEN: 'fixture' })
  assert.equal(env.PATH, plain.PATH)
  assert.equal(env.VAHTI_WORKER_TAG, plain.VAHTI_WORKER_TAG)
  assert.equal(env.VAHTI_SIDECAR_TOKEN, 'fixture')
  process.env.VAHTI_TEST_AMBIENT = 'fixture'
  try { assert.equal(childEnv().VAHTI_TEST_AMBIENT, undefined) } finally { delete process.env.VAHTI_TEST_AMBIENT }
  assert.equal(plain.VAHTI_DATA_DIR, process.env.VAHTI_DATA_DIR)
})
test('in the packaged app only macOS\'s and Vahti\'s own programs keep Vahti\'s permissions', () => {
  const packaged = { packaged: true, helper: '/Vahti/disclaim' }
  for (const own of ['/usr/bin/git', '/usr/libexec/PlistBuddy', '/bin/ps', process.execPath]) assert.deepEqual(launch(own, ['-x'], packaged), [own, ['-x']])
  for (const other of [join(dir, 'llm/bin/python'), '/opt/homebrew/bin/gh', '/usr/local/bin/codex', '/usr/bin/../local/bin/claude']) {
    assert.deepEqual(launch(other, ['-x'], packaged), ['/Vahti/disclaim', [other, '-x']])
    assert.deepEqual(launch(other, ['-x']), [other, ['-x']], 'a development run has no helper')
  }
  const source = readFileSync(new URL('../lib/child-process.mjs', import.meta.url), 'utf8')
  const starts = source.split('\n').filter(l => /child\.(spawn|execFile|execFileSync)\(/.test(l))
  assert.equal(starts.length, 4)
  for (const l of starts) assert.match(l, /\.\.\.launch\(command, args\)/)
})
test('nothing starts a program past launch, MCP sources included', () => {
  const root = new URL('../', import.meta.url)
  const files = ['lib', 'collectors', 'bin'].flatMap(d => readdirSync(new URL(`${d}/`, root)).filter(f => f.endsWith('.mjs')).map(f => `${d}/${f}`))
  const read = f => readFileSync(new URL(f, root), 'utf8')
  // The guard gets a command launch already made, and worker-tree runs only /bin/ps.
  assert.deepEqual(files.filter(f => /["'](?:node:)?child_process["']/.test(read(f))).sort(), ['lib/child-process.mjs', 'lib/worker-guard.mjs', 'lib/worker-tree.mjs'])
  const sdk = files.filter(f => read(f).includes('new StdioClientTransport('))
  assert.deepEqual(sdk, ['lib/mcp-source-worker.mjs'])
  assert.match(read(sdk[0]), /const \[command, args\] = [^\n]*launch\(source\.command, source\.args\)[\s\S]*new StdioClientTransport\(\{\s*command,\s*args,/)
})
