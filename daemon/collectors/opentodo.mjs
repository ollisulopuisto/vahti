import { config } from '../lib/config.mjs'
import { connection, fetchSnapshot, noteWrite } from '../lib/opentodo.mjs'
import { addItems, cursor, now, setCursor } from '../lib/db.mjs'
import { remove, forgotten, forgetKey } from '../lib/privacy.mjs'
import { wallToUtc, syncItems } from './todoist.mjs'
export const source = 'opentodo'

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME = /^(\d{2}):(\d{2})$/

// A task's moment is its due date: a date alone is local noon in the owner's timezone, a time is
// wall-clock in the owner's timezone, or in the due's own `tz` when it has one.
export function taskItem(task, projects = new Map(), at = now(), tz = config.timezone) {
  if (!task || typeof task.id !== 'string' || !task.id.trim() || typeof task.title !== 'string' || !task.title.trim()) return null
  if (task.completed_at || task.deleted_at) return null
  const date = DATE.exec(task.due?.date || '')
  if (!date) return null // undated tasks are not tracked, as with the Todoist feed
  const time = TIME.exec(task.due?.time || '')
  const zone = typeof task.due?.tz === 'string' && time ? task.due.tz : tz
  const [y, mo, d] = [Number(date[1]), Number(date[2]), Number(date[3])]
  const ts = time ? wallToUtc(y, mo, d, Number(time[1]), Number(time[2]), zone) : wallToUtc(y, mo, d, 12, 0, zone)
  if (!ts || ts > at + 366 * 86400) return null
  const project = projects.get(task.project_id) || 'Inbox'
  const description = typeof task.description === 'string' ? task.description.trim() : ''
  const text = [task.title.trim(), description].filter(Boolean).join('\n\n').slice(0, 16000)
  // The due shown to the owner is the owner's local date and time, whatever zone the task carries.
  let shown = { due: task.due.date, time: time ? task.due.time : null }
  if (time && zone !== tz) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ts * 1000)).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]))
    shown = { due: `${p.year}-${p.month}-${p.day}`, time: `${p.hour === '24' ? '00' : p.hour}:${p.minute}` }
  }
  return { id: `opentodo:${task.id.slice(0, 120)}`, source, thread: `opentodo:${String(project).slice(0, 80)}`, sender: config.me, fromMe: true, ts, text,
    meta: { ...shown, priority: Number.isInteger(task.priority) ? task.priority : null, project } }
}

export async function collect(db, { get = fetchSnapshot, at = now(), force = false } = {}) {
  const selected = connection()
  if (!selected) return 0
  if (!force && at - Number(cursor(db, 'opentodo:last', 0)) < 300) return 0
  const snapshot = await get(selected)
  // Revoking the source while a request is in flight prevents storage of its result.
  if (connection() === null) return 0
  if (typeof snapshot.write === 'boolean') noteWrite(snapshot.write)
  const gone = forgotten(db)
  const hidden = new Set(snapshot.hidden || [])
  const projects = new Map((snapshot.projects || []).filter((p) => p && typeof p.id === 'string').map((p) => [p.id, String(p.name || '')]))
  const items = []
  for (const task of snapshot.tasks) {
    if (hidden.has(task?.project_id)) continue // projects the owner keeps from assistants stay unread
    const item = taskItem(task, projects, at)
    if (item && !gone.has(forgetKey('item', item.id))) items.push(item)
  }
  // Completed, deleted or hidden tasks drop out of the list: a future card that no longer appears clears.
  // Past ones stay as history, and forgotten ids never come back (addItems checks forget records).
  const keep = new Set(items.map((i) => i.id))
  for (const row of db.prepare("select id from items where source = 'opentodo' and ts > ?").all(at - 3600)) {
    if (!keep.has(row.id)) remove(db, 'id = ?', [row.id])
  }
  const added = addItems(db, items)
  if (connection() === null) return added
  const synced = syncItems(db, items)
  setCursor(db, 'opentodo:last', at)
  return added + synced
}
