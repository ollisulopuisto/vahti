import './owner.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { signedFetch } from '../lib/http-auth.mjs'
import { waitUntilReady } from '../lib/ready.mjs'

const wait = { usual: 300, most: 900, each: 300, pause: 10 }
const timed = async (f) => { const t = performance.now(); return [await f(), performance.now() - t] }

test('a background copy that takes the connection and never answers does not hold up opening Vahti', async (t) => {
  let asked = 0
  const server = createServer(() => { asked++ }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const url = `http://127.0.0.1:${server.address().port}/api/status`
  const probe = async (signal) => (await signedFetch('x'.repeat(64), url, { signal })).ok
  const [ready, took] = await timed(() => waitUntilReady(probe, () => false, wait))
  assert.equal(ready, false)
  assert.ok(asked > 1, 'it asks again after a request that hung')
  assert.ok(took >= 850 && took < 5000, `gave up after ${took} ms`)
})

test('a failure already written down shortens the wait', async () => {
  const hung = (signal) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason)))
  const [ready, took] = await timed(() => waitUntilReady(hung, () => true, wait))
  assert.equal(ready, false)
  assert.ok(took >= 250 && took < 850, `gave up after ${took} ms`)
})

test('a failure written down while a request hangs shortens the wait too', async () => {
  const hung = (signal) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason)))
  const began = performance.now()
  const [ready, took] = await timed(() => waitUntilReady(hung, () => performance.now() - began > 40, { usual: 150, most: 900, each: 900, pause: 10 }))
  assert.equal(ready, false)
  assert.ok(took >= 100 && took < 600, `gave up after ${took} ms`)
})

test('one that answers late is still ready', async () => {
  let n = 0
  assert.equal(await waitUntilReady(async () => { if (++n < 4) throw Error('refused'); return true }, () => false, wait), true)
  assert.equal(n, 4)
})
