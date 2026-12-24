import './owner.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { processRows, descendantRows, WorkerTree } from '../lib/worker-tree.mjs'
test('tree traversal follows parents across sessions and rejects reused PIDs', () => {
  const entries = [[10, 1, 'first'], [11, 10, 'second'], [12, 11, 'third'], [13, 1, 'fourth']]
  const rows = processRows(entries.map(([pid, parent, born]) => `${pid} ${parent} ${process.getuid()} ${born}`).join('\n'))
  assert.deepEqual(descendantRows(rows, 10).map(r => r.pid), [10, 11, 12])
  assert.deepEqual(descendantRows(rows, 99, new Map([[13, 'old birth']])).map(r => r.pid), [])
  assert.deepEqual(descendantRows(rows, 99, new Map([[13, rows[3].born]])).map(r => r.pid), [13])
})
for (const zone of ['UTC', 'Europe/Helsinki', 'Pacific/Kiritimati', 'America/Los_Angeles']) test(`a detached process carrying the worker\'s tag is stopped whoever took it over, and no other is (${zone})`, async t => {
  const before = process.env.TZ
  process.env.TZ = zone
  t.after(() => { if (before === undefined) delete process.env.TZ; else process.env.TZ = before })
  // The parent here is this test, not process 1: on Linux a session manager or a CI agent can take orphans over.
  const tag = randomUUID()
  const start = async (env) => {
    const child = spawn(process.execPath, ['-e', "console.log('ready');setInterval(()=>{},1000)"], { detached: true, stdio: ['ignore', 'pipe', 'ignore'], env: { PATH: '/usr/bin:/bin', ...env } })
    t.after(() => child.kill('SIGKILL'))
    await once(child.stdout, 'data')
    return child
  }
  const root = await start({}), tree = new WorkerTree(root.pid, tag)
  const orphan = await start({ VAHTI_WORKER_TAG: tag }), other = await start({ VAHTI_WORKER_TAG: randomUUID() })
  const stopped = Promise.all([once(root, 'exit'), once(orphan, 'exit')])
  await tree.signal('SIGKILL')
  const late = new Promise((_, reject) => setTimeout(() => reject(Error('still running')), 5000).unref())
  assert.deepEqual((await Promise.race([stopped, late])).map(([, signal]) => signal), ['SIGKILL', 'SIGKILL'])
  assert.equal(other.exitCode ?? other.signalCode, null)
})
