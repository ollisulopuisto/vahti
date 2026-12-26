// The tagger only names the words that carry a date; turning them into a calendar date happens here,
// because small models are unreliable at weekday arithmetic ("u pon" from a Saturday).
import { config } from './config.mjs'
import { MONTH_END, MONTHS, RELATIVE, WEEKDAYS, monthNames } from './lang.mjs'

const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd')

// Weekdays, relative words and months for the owner's languages (lang.mjs).
// Calendar date of a unix timestamp in the owner's timezone, as [year, month, day].
// Cache recent localDate results to avoid repetitive Intl formatting and string parsing.
const formats = new Map()
const dateCache = new Map()
const DATE_CACHE_MAX = 10000

export function localDate(ts, timeZone = config.timezone) {
  const key = `${ts}@${timeZone}`
  let hit = dateCache.get(key)
  if (hit) return hit
  let format = formats.get(timeZone)
  if (!format) { format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }); formats.set(timeZone, format) }
  const parts = format.format(new Date(ts * 1000))
  hit = parts.split('-').map(Number)
  if (dateCache.size >= DATE_CACHE_MAX) dateCache.clear()
  dateCache.set(key, hit)
  return hit
}

const iso = (y, m, d) => {
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.toISOString().slice(0, 10)
}
const addDays = (y, m, d, n) => iso(y, m, d + n)

function explicitDate(w, [y, m], months) {
  let hit = w.match(/\b(\d{1,2})\.\s?(\d{1,2})\.(?:\s?(\d{4}))?/)
  if (hit) {
    const day = pick(Number(hit[3]) || null, Number(hit[2]), Number(hit[1]), y, m)
    // "u 15.13." at the end of a sentence is a clock time, not a day in a 13th month.
    return !day && !hit[3] && CLOCK.test(hit[0]) ? null : day
  }
  hit = w.match(/\b(\d{1,2})\.?\s*([a-z]{3})[a-z]*\b/)
  if (hit && months[hit[2]]) return pick(null, months[hit[2]], Number(hit[1]), y, m)
  hit = w.match(/\b([a-z]{3})[a-z]*\s+(\d{1,2})\b/)
  if (hit && months[hit[1]]) return pick(null, months[hit[1]], Number(hit[2]), y, m)
  return null
}

const CLOCK = /\b(?:(?:[01]?\d|2[0-3])(?:[:.][0-5]\d|h)|24(?:[:.]00|h)|klo?\.?\s*(?:[01]?\d|2[0-4]))\b/
// "klo 9.10." says it's a time; without the word it would be the 9th of October.
const SAID_TIME = /\bklo?\.?\s*\d{1,2}(?:[:.]\d{2})?(?:\s*[-–]\s*\d{1,2}(?:[:.]\d{2})?)?\.?/g

// '' when there is no such day.
function pick(year, month, day, y, m) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return ''
  // "15.1." written in December means next January.
  if (!year) year = month < m - 6 ? y + 1 : y
  // "31.2." is a slip, not the 3rd of March.
  if (day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return ''
  return iso(year, month, day)
}

export function resolveDue(whenWords, modelDue, sentTs, text = '', { weekdays = WEEKDAYS, relative = RELATIVE, months = MONTHS, monthEnd = MONTH_END } = {}) {
  if (!whenWords) return ''
  const w = plain(whenWords).trim()
  // Grounding: the words must really be in the message, otherwise the date was invented.
  if (!w || !plain(text).includes(w)) return ''
  const [y, m, d] = localDate(sentTs)
  const explicit = explicitDate(monthNames(w.replace(SAID_TIME, ' ')), [y, m], months)
  // A day that doesn't exist stays no date: neither the other words nor the model gets to guess another one.
  if (explicit !== null) return explicit
  for (const [offset, words] of relative) if (words.some((x) => w.includes(x))) return addDays(y, m, d, offset)
  if (monthEnd.test(w)) return iso(y, m + 1, 0)
  const tokens = w.split(/[^a-z]+/)
  for (const [day, stems] of weekdays) {
    if (tokens.some((t) => stems.some((s) => t.startsWith(s) && (s.length > 3 || t === s)))) {
      const today = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
      // The same weekday named on that weekday means next week.
      return addDays(y, m, d, ((day - today + 7) % 7) || 7)
    }
  }
  // A bare clock time ("u 22:30", "u 9h") means the same day.
  if (CLOCK.test(w)) return addDays(y, m, d, 0)
  return /^\d{4}-\d{2}-\d{2}$/.test(modelDue || '') ? modelDue : ''
}
