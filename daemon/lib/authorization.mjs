import { activeMcpSources, offApps } from './app-permissions.mjs'
// A read context travels with the database through nested evidence and summary readers.
// SQL views filter before joins, ordering and limits, including helpers unaware of scopes.
import { off } from './settings.mjs'

export function authorization(allowedSources, disabledSources = off()) {
  if (allowedSources !== null && !Array.isArray(allowedSources)) throw Error('INVALID_AUTHORIZATION')
  if (!Array.isArray(disabledSources)) throw Error('INVALID_AUTHORIZATION')
  const valid = (s) => typeof s === 'string' && /^[a-z][a-z0-9_-]*$/.test(s)
  if (![...(allowedSources || []), ...disabledSources].every(valid)) throw Error('INVALID_AUTHORIZATION')
  return Object.freeze({ allowedSources: allowedSources === null ? null : Object.freeze([...allowedSources]), disabledSources: Object.freeze([...disabledSources]) })
}
export const localAuthorization = () => authorization(null)
export const permits = (auth, source) => !auth.disabledSources.includes(source) && (auth.allowedSources === null || auth.allowedSources.includes(source))
const scoped = new WeakMap()
// The rows a scope may read, worked out once over the whole vault (seconds) and then kept in step: the triggers on items
// and forgotten (db.mjs) number every row that comes, changes or goes, whichever process wrote it, and only those rows
// are checked again. Forget, a changed table layout or a number no longer kept fills the list anew; a changed off-list
// is a different filter, with a list of its own.
const permittedCache = new WeakMap()
let permittedSeq = 0
function permittedRows(db, filter) {
  // What an open transaction wrote can still be taken back, and its numbers given to other rows.
  if (db.isTransaction) return null
  try {
    // The number is read before the rows: whatever is written meanwhile has a higher one and is checked next time.
    const { version, last } = db.prepare(`select (select schema_version from pragma_schema_version) version,
      coalesce((select max(seq) from main.scope_changes), 0) last`).get()
    const tables = permittedCache.get(db) || []
    permittedCache.set(db, tables)
    let t = tables.find((x) => x.filter === filter)
    if (t?.version === version && t.last === last) return t.name
    if (!t) {
      t = { name: `vahti_scope_${++permittedSeq}`, filter }
      db.exec(`create temp table ${t.name} (id integer primary key, item text not null unique)`)
      tables.push(t)
      while (tables.length > 4) db.exec(`drop table if exists temp.${tables.shift().name}`)
    }
    const moved = 'select item from main.scope_changes where seq > ? and seq <= ?'
    const kept = t.version === version && last > t.last
      && !db.prepare(`select 1 from (${moved}) where item is null limit 1`).get(t.last, last)
    const since = kept ? [t.last, last] : []
    // Until it is finished the list counts as never filled, so a failure halfway is made good by the next read.
    t.version = null
    // By id as well as by number: SQLite's "insert or replace" takes the old row away without a delete to log.
    db.prepare(`delete from temp.${t.name} ${kept ? `where id in (${moved}) or item in (select id from main.items where rowid in (${moved}))` : ''}`).run(...since, ...since)
    db.prepare(`insert or replace into temp.${t.name} select rowid, id from main.items where ${kept ? `rowid in (${moved}) and ` : ''}${filter}`).run(...since)
    // open() drops the oldest numbers, in any process; with one of these gone, fill the list anew.
    if (kept && db.prepare('select min(seq) first from main.scope_changes').get().first > since[0] + 1) return permittedRows(db, filter)
    Object.assign(t, { version, last })
    return t.name
  } catch {
    // Read-only or unusual connections fall back to filtering inside every statement.
    return null
  }
}
export function readScope(db, auth) {
  if (scoped.has(db)) return db // Nested readers cannot widen their caller's view.
  if (!auth) throw Error('AUTHORIZATION_REQUIRED')
  auth = authorization(auth.allowedSources, auth.disabledSources)
  const activeMcp = activeMcpSources()
  const hiddenMcp = db.prepare(`select 1 from items where source = 'mcp' and
    (source_id is null or source_id not in (${activeMcp.map(() => '?').join(',') || "''"})) limit 1`).get(...activeMcp)
  const restricted = auth.allowedSources !== null || auth.disabledSources.length > 0 || !!hiddenMcp
  const list = (xs) => xs.map((s) => `'${s}'`).join(',') || "''"
  const condition = `${auth.allowedSources === null ? '1' : `source in (${list(auth.allowedSources)})`} and source not in (${list(auth.disabledSources)})`
  // With no app behind any switched-off source, the two conditions before it have already said all there is to an origin.
  const origin = offApps(auth.disabledSources) ? `vahti_origin_permitted(source, thread, meta, '${JSON.stringify(auth.disabledSources)}', source_id)` : '1'
  const filter = `${condition} and (source != 'mcp' or source_id in (${list(activeMcp)})) and ${origin} and (not exists (select 1 from main.forgotten) or not exists (select 1 from main.forgotten where key = vahti_forget_key('item', id) or key = vahti_forget_key('thread', source, coalesce(thread, ''))))`
  const permitted = permittedRows(db, filter)
  // The + keeps the list a check on each row: without it SQLite may walk the whole list to answer "since yesterday".
  const views = [permitted ? `items as (select rowid, * from main.items where +rowid in (select id from temp.${permitted}))`
    : `items as (select rowid, * from main.items where ${filter})`]
  // Cached summaries can have been produced using other sources. Without provenance,
  // expose the source text and recompute evidence, never a globally derived explanation.
  for (const table of ['tags', 'task_state', 'chats', 'heads_up']) {
    const columns = db.prepare(`pragma table_info(${table})`).all().map((c) => c.name)
    if (!columns.length) continue
    const masks = restricted ? (table === 'tags' ? { summary: '(select text from items where id = item_id)', said: 'null', hint: 'null', hint_url: 'null', due: "case when card = 'callback' then '' else due end", when_words: "case when card = 'callback' then '' else when_words end" }
      : table === 'task_state' ? { reason: 'null', url: 'null' } : {}) : {}
    const fields = columns.map((c) => `${masks[c] || `"${c}"`} as "${c}"`).join(',')
    // Checked against the cached list directly, so the items view stays a single reference SQLite can inline.
    const allowed = permitted ? `select item from temp.${permitted}` : 'select id from items'
    const where = ['tags', 'task_state'].includes(table) ? `+item_id in (${allowed})${restricted && table === 'task_state' ? " and status != 'handled'" : ''}`
      : restricted ? '0' : '1'
    views.push(`${table} as (select ${fields} from main.${table} where ${where})`)
  }
  const view = { prepare(sql) {
    if (!/^\s*select\b/i.test(sql) || /\bmain\s*\./i.test(sql)) throw Error('SCOPED_READ_ONLY')
    return db.prepare(`with ${views.join(',')} ${sql}`)
  } }
  scoped.set(view, auth)
  return view
}
