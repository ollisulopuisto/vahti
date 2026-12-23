import './owner.mjs'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, chmodSync, linkSync, statSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createServer } from 'node:http'
import { requestMAC, responseMAC, openBody, verifier, signedHeaders, signedFetch, signResponse, readSecret } from '../lib/http-auth.mjs'

const dir = mkdtempSync(join(tmpdir(), 'vahti-native-auth-'))
chmodSync(dir, 0o700)
after(() => rmSync(dir, { recursive: true, force: true }))
const epoch = Date.parse('2027-01-15T12:00:00Z') / 1000
const secret = 'a'.repeat(64), nonce = 'b'.repeat(32), timestamp = String(epoch)
writeFileSync(join(dir, 'token'), secret, { mode: 0o600 })
const run = promisify(execFile)

test('Swift shares JS MAC vectors and rejects fake, missing, changed and replayed response proofs', { skip: process.platform !== 'darwin' }, () => {
  const body = Buffer.from('{"close":["fixture"],"completionPolicy":"owner-verified"}')
  const target = '/api/find?q=Nika%20%26%20Tea&n=%C5%A1'
  const vector = { secret, nonce, timestamp, target, body: body.toString(),
    request: requestMAC(secret, 'POST', target, timestamp, nonce, body), response: responseMAC(secret, nonce, 200, body) }
  writeFileSync(join(dir, 'vector.json'), JSON.stringify(vector))
  writeFileSync(join(dir, 'main.swift'), `import Foundation
let v = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))) as! [String: String]
let secret = Data(v["secret"]!.utf8), body = Data(v["body"]!.utf8), nonce = v["nonce"]!
assert(DaemonProof.request(secret, method: "POST", target: v["target"]!, timestamp: v["timestamp"]!, nonce: nonce, body: body) == v["request"]!)
assert(DaemonProof.accepts(secret, nonce: nonce, status: 200, body: body, signature: v["response"]))
assert(!DaemonProof.accepts(secret, nonce: nonce, status: 200, body: body, signature: nil))
assert(!DaemonProof.accepts(secret, nonce: nonce, status: 200, body: body, signature: String(repeating: "0", count: 64)))
assert(!DaemonProof.accepts(secret, nonce: nonce, status: 201, body: body, signature: v["response"]))
assert(!DaemonProof.accepts(secret, nonce: nonce, status: 200, body: Data("{}".utf8), signature: v["response"]))
assert(!DaemonProof.accepts(secret, nonce: String(repeating: "c", count: 32), status: 200, body: body, signature: v["response"]))
print(try DaemonProof.seal(secret, body: body).base64EncodedString())
`)
  const bin = join(dir, 'proof-test')
  execFileSync('swiftc', ['../app/DaemonClient.swift', join(dir, 'main.swift'), '-o', bin], { timeout: 60000, stdio: 'pipe' })
  const encrypted = Buffer.from(execFileSync(bin, [join(dir, 'vector.json')], { encoding: 'utf8' }).trim(), 'base64')
  assert.deepEqual(openBody(secret, encrypted), body)
  assert.equal(encrypted.includes(body), false)
})

test('actual Swift transport rejects a fake listener and redirects, then recovers with authenticated NDJSON', { skip: process.platform !== 'darwin' }, async t => {
  let mode = 'fake', calls = 0
  const verify = verifier(secret)
  const server = createServer(async (req, res) => {
    calls++
    const chunks = []; for await (const c of req) chunks.push(c)
    const wire = Buffer.concat(chunks)
    assert.equal(req.headers['x-vahti-token'], undefined)
    assert.equal(wire.includes(Buffer.from('PRIVATE_FIXTURE')), false)
    const requestNonce = verify(req.method, req.url, req.headers, wire)
    assert.ok(requestNonce)
    assert.equal(openBody(secret, wire).toString(), 'PRIVATE_FIXTURE')
    if (mode === 'redirect') { res.writeHead(307, { location: '/leak' }); return res.end() }
    if (mode === 'fake') { res.setHeader('x-vahti-response', '0'.repeat(64)); return res.end('{"on":true,"close":["fixture"]}') }
    signResponse(res, secret, requestNonce)
    res.writeHead(200, { 'content-type': 'application/x-ndjson' })
    res.write('{"status":"fixture"}\n')
    res.end('{"done":true}\n')
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => server.close())
  const url = `http://127.0.0.1:${server.address().port}/api/reminders?q=Nika%20%26%20Tea`
  writeFileSync(join(dir, 'client.swift'), `import Foundation
@main struct Probe {
  static func main() async throws {
    let client = DaemonClient(dataDirectory: CommandLine.arguments[1])
    var request = URLRequest(url: URL(string: CommandLine.arguments[2])!)
    request.httpMethod = "POST"
    request.httpBody = Data("PRIVATE_FIXTURE".utf8)
    do {
      let (data, _) = try await client.data(for: request)
      assert(CommandLine.arguments[3] == "good")
      assert(String(decoding: data, as: UTF8.self).contains("done"))
    } catch { assert(CommandLine.arguments[3] == "bad") }
  }
}
`)
  const bin = join(dir, 'client-test')
  execFileSync('swiftc', ['../app/DaemonClient.swift', join(dir, 'client.swift'), '-o', bin], { timeout: 60000, stdio: 'pipe' })
  await run(bin, [dir, url, 'bad'], { timeout: 15000 })
  mode = 'redirect'
  await run(bin, [dir, url, 'bad'], { timeout: 15000 })
  assert.equal(calls, 2, 'redirect must never be followed')
  mode = 'good'
  await run(bin, [dir, url, 'good'], { timeout: 15000 })
  assert.equal(calls, 3)
  mode = 'fake'
  await assert.rejects(signedFetch(secret, url, { method: 'POST', body: 'PRIVATE_FIXTURE' }), /DAEMON_UNAVAILABLE/)
})

test('future timestamps remain replay-protected for the full acceptance window', () => {
  let now = epoch
  const verify = verifier(secret, () => now * 1000)
  const headers = signedHeaders(secret, 'GET', '/api/status', '', String(now + 60))
  assert.ok(verify('GET', '/api/status', headers, ''))
  now += 61
  assert.equal(verify('GET', '/api/status', headers, ''), null)
  now += 60
  assert.equal(verify('GET', '/api/status', headers, ''), null)
})

test('replay protection survives daemon restart', () => {
  const path = join(dir, 'replay.json'), target = '/api/reminders'
  const headers = signedHeaders(secret, 'POST', target)
  assert.ok(verifier(secret, Date.now, path)('POST', target, headers, ''))
  assert.equal(verifier(secret, Date.now, path)('POST', target, headers, ''), null)
})

test('the shared secret is made once, private, and one of the wrong length is refused', () => {
  const path = join(dir, 'made-token')
  const made = readSecret(path, true)
  assert.match(made, /^[a-f0-9]{64}$/)
  assert.equal(statSync(path).mode & 0o777, 0o600)
  assert.equal(readSecret(path, true), made)
  for (const length of [0, 31, 257]) {
    writeFileSync(path, 'a'.repeat(length))
    assert.throws(() => readSecret(path), /PRIVATE_SECRET_REQUIRED/, String(length))
  }
})

test('a secret file that is a link to another one is refused', () => {
  const path = join(dir, 'real-token')
  readSecret(path, true)
  symlinkSync(path, join(dir, 'soft-token'))
  assert.throws(() => readSecret(join(dir, 'soft-token')))
  linkSync(path, join(dir, 'hard-token'))
  assert.throws(() => readSecret(join(dir, 'hard-token')), /PRIVATE_SECRET_REQUIRED/)
})

test('a request without a well-formed nonce, or against a damaged replay list, never counts', () => {
  const at = String(epoch), verify = verifier(secret, () => epoch * 1000)
  for (const bad of [undefined, '', 'b'.repeat(31), 'B'.repeat(32)]) {
    const headers = { 'x-vahti-time': at, 'x-vahti-nonce': bad, 'x-vahti-signature': requestMAC(secret, 'GET', '/api/status', at, bad, '') }
    assert.equal(verify('GET', '/api/status', headers, ''), null, String(bad))
  }
  const good = { 'x-vahti-time': at, 'x-vahti-nonce': nonce, 'x-vahti-signature': requestMAC(secret, 'GET', '/api/status', at, nonce, '') }
  assert.equal(verify('GET', '/api/status', good, ''), nonce)
  const path = join(dir, 'damaged.json')
  for (const list of ['{}', '[["short",1]]', `[["${nonce}","1"]]`, `[["${nonce}"]]`]) {
    writeFileSync(path, list)
    assert.throws(() => verifier(secret, Date.now, path), /REPLAY_STATE_INVALID/, list)
  }
})
