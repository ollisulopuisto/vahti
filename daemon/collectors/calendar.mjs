import { resolve } from 'node:path'
import { config, home } from '../lib/config.mjs'
import { excludedCalendars, myReminders } from '../lib/settings.mjs'
import { addItems, now } from '../lib/db.mjs'
import { remove } from '../lib/privacy.mjs'
import { APPLE_EPOCH, snapshot } from './util.mjs'

// Every calendar the Mac syncs (iCloud, Google, Exchange). Events are appointments already, so they skip the tagger.
export const source = 'calendar'
const PATH = resolve(home, 'Library/Group Containers/group.com.apple.calendar/Calendar.sqlitedb')
const AHEAD_DAYS = 60

// The calendars the Mac syncs, for Setup's "Calendars to read" list. Vahti's own calendar is
// never read back, so it is not offered either.
export function listCalendars() {
  const cal = snapshot(PATH, source)
  try {
    return cal.db.prepare("select c.title from Calendar c where c.title is not null and c.title != '' and c.title != 'Vahti' group by c.title order by c.title collate nocase").all().map((r) => r.title)
  } finally {
    cal.close()
  }
}

// Rows from calendars the owner switched off in Setup are dropped before anything is stored.
export const readable = (rows, excluded) => (excluded.size ? rows.filter((r) => !excluded.has(r.cal)) : rows)

export function collect(db) {
  const cal = snapshot(PATH, source)
  try {
    const from = now() - config.backfillDays * 86400 - APPLE_EPOCH
    const to = now() + AHEAD_DAYS * 86400 - APPLE_EPOCH
    // A reminder ticked off in Reminders stays in Calendar's copy, marked complete; it isn't something still to do.
    const done = cal.db.prepare("select 1 from pragma_table_info('CalendarItem') where name = 'completion_date'").get() ? 'i.completion_date' : 'null'
    const cols = `i.summary, i.all_day, i.hidden, i.status, ${done} completed, c.title cal, l.title loc`
    const joins = 'left join Calendar c on c.ROWID = i.calendar_id left join Location l on l.ROWID = i.location_id'
    const has = (table, col) => !!cal.db.prepare('select 1 from pragma_table_info(?) where name = ?').get(table, col)
    const finish = (table, col, as) => `${has(table, col) ? `${as}.${col}` : 'null'} finish`
    let rows
    try {
      // OccurrenceCache expands repeating events into their single dates.
      rows = cal.db.prepare(`select o.event_id id, coalesce(o.occurrence_start_date, o.occurrence_date) start, ${finish('OccurrenceCache', 'occurrence_end_date', 'o')}, ${cols}
        from OccurrenceCache o join CalendarItem i on i.ROWID = o.event_id ${joins}
        where coalesce(o.occurrence_start_date, o.occurrence_date) between ? and ?`).all(from, to)
    } catch {
      rows = cal.db.prepare(`select i.ROWID id, i.start_date start, ${finish('CalendarItem', 'end_date', 'i')}, ${cols} from CalendarItem i ${joins}
        where i.start_date between ? and ?`).all(from, to)
    }
    // Future events can still move or be cancelled, so they are replaced on every run; past ones stay.
    db.prepare('delete from items where source = ? and ts > ?').run(source, now() - 3600)
    // Anything already kept from a switched-off calendar goes too, on every run: a collect that
    // started before the switch can otherwise reinsert its events after the switch's own delete.
    const excluded = new Set(excludedCalendars())
    for (const title of excluded) remove(db, "source = 'calendar' and coalesce(thread, '') = ?", [title])
    // Skip cancelled events and internal bookkeeping. Do not read Vahti’s calendar back into
    // itself. Timed reminders can also appear here; when reminder collection is enabled, avoid
    // duplicating those cards or feeding Vahti’s own reminders back into the system.
    const cards = new Set(db.prepare('select summary from tags where is_task = 1 and summary is not null').all().map((t) => t.summary))
    const items = readable(rows, excluded).filter((r) => r.summary && !r.hidden && r.status !== 3 && r.cal !== 'Vahti' && !r.completed
      && !(r.cal === 'Scheduled Reminders' && (myReminders() || cards.has(r.summary)))).map((r) => {
      const ts = Math.floor(r.start + APPLE_EPOCH)
      // When a timed event ends, so it can read "14:00-15:00". One that runs for days has no end worth a clock time.
      const end = !r.all_day && r.finish > r.start && r.finish - r.start < 86400 ? Math.floor(r.finish + APPLE_EPOCH) : null
      return {
        id: `${source}:${r.id}:${ts}`, source, thread: r.cal || 'Calendar', sender: r.cal || 'Calendar', fromMe: true, ts,
        text: `${r.summary}${r.loc ? ` @ ${r.loc}` : ''}`, meta: { allDay: !!r.all_day, ...(end && { end }) },
      }
    })
    return addItems(db, items)
  } finally {
    cal.close()
  }
}
