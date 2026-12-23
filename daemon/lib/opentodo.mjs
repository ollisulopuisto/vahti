// OpenTodo tasks, read from the owner's own self-hosted server over its REST API.
// Send to OpenTodo, the one write, is in opentodo-send.mjs.
// The server URL and API token live in one private file in Vahti's data directory (itself 0700),
// written by the app from Setup - never in config.json, logs or chat. Only GET requests are made here.
import { constants, openSync, fstatSync, readFileSync, closeSync, existsSync, writeFileSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { config, configPath, dataDir } from './config.mjs'
import { save } from './settings.mjs'

export const serverPath = resolve(dataDir, 'opentodo-server')
// OpenTodo bearer tokens: ot_... (full/read/agent) or otw_... (workspace-limited).
const TOKEN = /^otw?_[A-Za-z0-9_.~+-]{8,200}$/
const MAX_BYTES = 8_000_000

// https only; plain http solely for this Mac itself. No userinfo, query or fragment: the token is
// sent as a header, never inside the URL. A path prefix is kept for servers behind a reverse proxy.
export function normalizeServer(input) {
  let url
  try { url = new URL(String(input || '').trim()) } catch { throw Error('OPENTODO_SERVER_INVALID') }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw Error('OPENTODO_SERVER_INVALID')
  if (url.username || url.password || url.search || url.hash || !url.hostname) throw Error('OPENTODO_SERVER_INVALID')
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}
export const validToken = (token) => TOKEN.test(String(token || '').trim())

export function connection() {
  const saved = existsSync(configPath) ? JSON.parse(readFileSync(configPath, 'utf8')) : config
  if (!saved.opentodo?.enabled || saved.off?.includes('opentodo')) return null
  try { readServer() } catch { return null }
  return { serverFile: serverPath }
}
export const opentodoConnected = () => connection() !== null

export function readServer(path = serverPath) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) || stat.size > 4096) throw Error('OPENTODO_PRIVATE_FILE_REQUIRED')
    const saved = JSON.parse(readFileSync(fd, 'utf8'))
    const server = normalizeServer(saved.server)
    if (!validToken(saved.token)) throw Error('OPENTODO_TOKEN_INVALID')
    return { server, token: saved.token.trim() }
  } finally { closeSync(fd) }
}

// One bounded GET. Redirects are refused so the token never follows a redirect to another host.
async function get(server, token, route, fetcher) {
  let response
  try {
    response = await fetcher(`${server}${route}`, {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    })
  } catch { throw Error('OPENTODO_UNREACHABLE') }
  if (!response.ok) {
    await response.body?.cancel()
    throw Error(response.status === 401 || response.status === 403 ? 'OPENTODO_TOKEN_REFUSED' : 'OPENTODO_UNREACHABLE')
  }
  const text = await response.text()
  if (text.length > MAX_BYTES) throw Error('OPENTODO_RESPONSE_TOO_LARGE')
  try { return JSON.parse(text) } catch { throw Error('OPENTODO_RESPONSE_INVALID') }
}

// Encrypted accounts return ciphertext Vahti cannot read: refuse rather than store noise.
const checkMe = (me) => {
  if (!me || typeof me !== 'object') throw Error('OPENTODO_RESPONSE_INVALID')
  if (me.encryption?.enabled === true) throw Error('OPENTODO_ENCRYPTED')
  return me
}

// Whether the token may add a task. The server says so itself; one too old to say gives every token full access.
export const mayWrite = (me) => {
  const scope = me?.auth?.scope
  return scope === undefined || ['full', 'admin', 'app'].includes(scope) || (scope === 'agent' && me.auth.writes_allowed !== false)
}
export const fetchMe = async ({ server, token }, fetcher = fetch) => checkMe(await get(server, token, '/api/v1/me', fetcher))
// The last known answer, so the app can offer the button without asking the server.
export const opentodoWrite = () => opentodoConnected() && config.opentodo?.write === true
export function noteWrite(write) {
  if (config.opentodo?.enabled && config.opentodo.write !== write) save({ opentodo: { ...config.opentodo, write } })
}

export async function connectOpentodo({ server, token, fetcher = fetch }) {
  server = normalizeServer(server)
  token = String(token || '').trim()
  if (!validToken(token)) throw Error('OPENTODO_TOKEN_INVALID')
  const me = await fetchMe({ server, token }, fetcher)
  writeFileSync(serverPath, `${JSON.stringify({ server, token })}\n`, { mode: 0o600 })
  // A new connection warns again before its first send: it may be another server.
  save({ opentodo: { enabled: true, write: mayWrite(me) } })
}
export function disconnectOpentodo() {
  rmSync(serverPath, { force: true })
  save({ opentodo: { enabled: false } })
}

// The current tasks and project names, plus the projects the owner keeps away from assistants.
export async function fetchSnapshot(selected, { fetcher = fetch } = {}) {
  const { server, token } = readServer(selected.serverFile)
  const me = await fetchMe({ server, token }, fetcher)
  const tasks = (await get(server, token, '/api/v1/tasks', fetcher))?.tasks
  const projects = (await get(server, token, '/api/v1/projects', fetcher))?.projects
  if (!Array.isArray(tasks)) throw Error('OPENTODO_RESPONSE_INVALID')
  const hidden = (Array.isArray(me.agent_excluded_projects) ? me.agent_excluded_projects : []).map((p) => (typeof p === 'string' ? p : p?.id)).filter(Boolean)
  return { tasks, projects: Array.isArray(projects) ? projects : [], hidden, write: mayWrite(me) }
}
