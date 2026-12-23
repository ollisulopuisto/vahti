// Send to OpenTodo: one click puts a card in the Inbox of the owner's own OpenTodo server and closes it here. It uses the
// connection saved in Setup, so the token must be one that may add tasks. The first send after connecting is warned about
// once. OpenTodo owns the task and its reminders from there.
import { createHash } from 'node:crypto'
import { config } from './config.mjs'
import { connection, fetchMe, mayWrite, noteWrite, readServer } from './opentodo.mjs'
import { save } from './settings.mjs'
import { clockOf, listedElsewhere, markTask, tasks } from './tasks.mjs'
import { alreadySent, inFlight } from './todoist-send.mjs'

export const REASON = 'Sent to OpenTodo'

// What the first-send warning discloses and nothing else: the title, the date and time Vahti inferred, and the link.
// No project means the Inbox. The time is the owner's own wall clock, which is how OpenTodo stores one.
export function payloadFor(card) {
  const title = String(card.summary || '').replace(/\s+/g, ' ').trim().slice(0, 500)
  if (!title) throw Error('OPENTODO_EMPTY_CARD')
  const body = { title }
  if (typeof card.url === 'string' && card.url.startsWith('https://')) body.description = card.url.slice(0, 2000)
  if (/^\d{4}-\d{2}-\d{2}$/.test(card.due || '')) {
    const time = clockOf(card)
    body.due = { date: card.due, ...(time && { time }) }
  }
  return body
}

// One bounded POST. Redirects are refused so the token never follows one to another host. The owner's default reminder
// is added by OpenTodo, as it is for a task typed there.
async function post({ server, token }, body, key, fetcher) {
  let response, reply
  try {
    response = await fetcher(`${server}/api/v1/tasks?default_reminder=true`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Idempotency-Key': key },
      body: JSON.stringify(body),
    })
    reply = JSON.parse(await response.text())
  } catch {
    if (!response || response.ok) throw Error('OPENTODO_UNREACHABLE')
  }
  if (response.ok) {
    if (typeof reply?.id !== 'string') throw Error('OPENTODO_UNREACHABLE')
    // The same card sent before: the task is there, unless it was since finished or thrown away.
    return !(response.status === 200 && (reply.deleted_at || reply.completed_at))
  }
  const code = reply?.error?.code
  if (response.status === 409 && code === 'idempotency_conflict') return false // deleted for good
  if (response.status === 401) throw Error('OPENTODO_TOKEN_REFUSED')
  if (response.status === 403) throw Error('OPENTODO_READ_ONLY')
  if (response.status >= 500 || response.status === 429) throw Error('OPENTODO_UNREACHABLE')
  throw Error('OPENTODO_REFUSED')
}

// The key makes a retry after a lost answer find the task instead of adding a twin. Once OpenTodo says that task was
// finished or thrown away, the next key in the same row is used, so a retry finds the replacement too.
const MAX_REPLACEMENTS = 20
export async function createTask(connected, id, body, { fetcher = fetch } = {}) {
  for (let n = 0; n <= MAX_REPLACEMENTS; n++) {
    const key = createHash('sha256').update(JSON.stringify([id, body, n])).digest('hex')
    if (await post(connected, body, key, fetcher)) return
  }
  throw Error('OPENTODO_REFUSED')
}

export async function sendCard(db, id, { acknowledge = false, fetcher = fetch } = {}) {
  const selected = connection()
  if (!selected) throw Error('OPENTODO_NOT_CONNECTED')
  if (config.opentodo?.writeWarned !== true) {
    if (!acknowledge) return { needsWarning: true }
    save({ opentodo: { ...config.opentodo, writeWarned: true } })
  }
  if (inFlight.has(id)) throw Error('OPENTODO_IN_FLIGHT')
  inFlight.add(id)
  try {
    const card = tasks(db, { days: 365 }).find((x) => x.id === id)
    if (!card) throw Error('OPENTODO_NO_CARD')
    if (listedElsewhere(card)) throw Error('OPENTODO_LISTED')
    if (alreadySent(db, id)) throw Error('OPENTODO_ALREADY_SENT')
    const body = payloadFor(card)
    const connected = readServer(selected.serverFile)
    // Asked every time: the account may have turned on encryption or taken the token's writing away since.
    const write = mayWrite(await fetchMe(connected, fetcher))
    noteWrite(write)
    if (!write) throw Error('OPENTODO_READ_ONLY')
    await createTask(connected, id, body, { fetcher })
    markTask(db, id, 'done', { reason: REASON })
    return { ok: true }
  } finally { inFlight.delete(id) }
}
