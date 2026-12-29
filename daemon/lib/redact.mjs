// Runs before anything is saved: secrets never reach the vault, so no client can ever read them back.

const luhn = (digits) => {
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2) d = d * 2 > 9 ? d * 2 - 9 : d * 2
    sum += d
  }
  return sum % 10 === 0
}

// A national or tax number is hidden when its label says what it is; on its own it reads like any other number.
// The value is letters and digits with at least five digits: one long run, or groups joined by dashes and dots, or by
// spaces, but not both, so a number that merely comes next stays. A letter or two may stand in front, and one after a
// space at the end only in a National Insurance number (the tests carry one of each shape). From Kier 0.8.1.
const ID_TAIL = String.raw`(?:[.\-+/]\d[A-Z0-9]*){1,6}`
const ID_VALUE = String.raw`([A-Z]{0,6} ?(?:\d[A-Z0-9]{7,}(?:${ID_TAIL})?|\d[A-Z0-9]*(?:${ID_TAIL}|(?: \d[A-Z0-9]*){1,6})?))`
// Any number of blanks, as in aligned columns. The second run needs a word or sign before it: two runs side by side
// would try every split of a message of nothing but blanks, and keep the daemon busy.
const ID_SEP = String.raw`(\s*(?:(?:[:#]|(?<![\p{L}\d])(?:is|ist|je|es|est|on|är)(?![\p{L}\d]))\s*)?)`
const ID_NAMES = ['OIB', 'JMBG', 'SSN', String.raw`social security(?: number| no\.?)?`, 'ITIN',
  'Steuer-?ID', 'Steueridentifikationsnummer', 'Steuernummer', 'Sozialversicherungsnummer', 'codice fiscale', 'CPF', 'PESEL', 'BSN', 'burgerservicenummer',
  'num[ée]ro de s[ée]curit[ée] sociale', 'n[úu]mero de (?:la )?seguridad social', 'n[úu]mero de contribuinte',
  'henkilötunnu(?:s|kseni|ksesi|ksensa)', 'hetu(?:ni|si|nsa)?', 'sotu(?:ni|si|nsa)?', 'personbeteckning(?:en)?', 'personnummer']
// Short labels that are also everyday words somewhere ("nie" is German for never), so only in capitals.
const ID_CAPITALS = ['DNI', 'NIE', 'NIF', 'NIR', 'NISS']
const idRule = (m, label, sep, value) => value.replace(/\D/g, '').length < 5 ? m : `${label}${sep}[ID]`
// The letter that ends a National Insurance number is a capital; "a" or "i" after one is the next word.
const ninoRule = (m, label, sep, value, end = '') => value.replace(/\D/g, '').length < 5 ? m : `${label}${sep}[ID]${/[A-D]/.test(end) ? '' : end}`

// A Finnish personal identity code needs no label: a birth date, a century sign, three digits and a check character
// that has to match, as a card number has to pass Luhn.
const HETU = /(?<![\w-])(0[1-9]|[12]\d|3[01])(0[1-9]|1[0-2])(\d\d)[-+A-FU-Y](\d{3})([0-9A-FHJ-NPR-Y])(?![\w-])/gi
const hetuRule = (m, day, month, year, number, check) =>
  '0123456789ABCDEFHJKLMNPRSTUVWXY'[Number(day + month + year + number) % 31] === check.toUpperCase() ? '[ID]' : m

// BEGIN and END must carry the same label, and another BEGIN ends the candidate, so a truncated
// block cannot swallow unrelated text or the block after it.
const PEM = /-----BEGIN(?: ([A-Z0-9_-]+))? PRIVATE KEY-----(?:(?!-----BEGIN)[\s\S])*?-----END(?: \1)? PRIVATE KEY-----/g

const RULES = [
  // Private key blocks and common provider tokens: mask so credentials never enter the vault. BEGIN and
  // END must carry the same label, and another BEGIN ends the candidate, so a truncated block cannot
  // swallow unrelated text or the block after it.
  ['secret', PEM, () => '[PRIVATE KEY]'],
  ['secret', /\b(?:sk-[A-Za-z0-9_-]{20,}|sk_live_[A-Za-z0-9]{16,}|gh[opurs]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|(?:AKIA|ASIA)[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35})\b/g],
  ['iban', /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,3})?\b/g],
  ['id', HETU, hetuRule],
  ['id', new RegExp(String.raw`\b(national insurance(?: number| no\.?)?|NINO)${ID_SEP}${ID_VALUE}( [A-D](?![\p{L}\d]))?`, 'giu'), ninoRule],
  ['id', new RegExp(String.raw`\b(${ID_NAMES.join('|')})${ID_SEP}${ID_VALUE}`, 'giu'), idRule],
  ['id', new RegExp(String.raw`\b(${ID_CAPITALS.join('|')})${ID_SEP}${ID_VALUE}`, 'gu'), idRule],
  ['password', /\b(password|passwd|lozinka|šifra|sifra|passwort|contraseña|contrasena|mot de passe|wachtwoord|senha|salasana(?:ni|si|nne)?|lösenord(?:et)?|pass|pwd)(\s*[:=]\s*)\S+/gi, (m, label, sep) => `${label}${sep}[PASSWORD]`],
  // "Salasana on vanhentunut" is news about a password, so after "on" only a word with a digit in it is one.
  ['password', /\b(salasana(?:ni|si|nne)?|lösenord(?:et)?)(\s+(?:on|är)\s+)(?=\S{0,60}\d)\S+/gi, (m, label, sep) => `${label}${sep}[PASSWORD]`],
  // Finnish and Swedish codes. "Koodi" and "tunnusluku" are everyday words too, so they count only right before a number.
  ['code', /\b((?:vahvistus|varmistus|kertakäyttö|kertakirjautumis|kirjautumis|turva|todennus)(?:koodi|tunnus)[a-z]{0,4}|(?:verifierings|engångs|säkerhets|bekräftelse)kod(?:en)?)([^\d\n]{0,30}[^\S\n]*)(\d{4,8})\b(?!\s?(?:€|eur|kn|\$|usd|%))/gi, (m, label, mid) => `${label}${mid}[CODE]`],
  ['code', /\b((?:koodi|tunnusluku|avainluku)(?:ni|si|nne)?|kod(?:en)?)(\s*(?::|on\b|är(?=\s))\s*)(\d{4,8})\b(?!\s?(?:€|eur|kn|\$|usd|%))/gi, (m, label, mid) => `${label}${mid}[CODE]`],
  // "kod" alone also means "at" in Croatian, so it only counts as "kod:", "kod je" or "kod za"; money is never a code.
  ['code', /\b(code|PIN|OTP|TAN|verification|verifikacijski|jednokratni|sigurnosni|bestätigungscode|código|codigo|codice|kod(?=\s*(?::|je\b|za\b)))([^\d\n]{0,30}[^\S\n]*)(\d{4,8})\b(?!\s?(?:€|eur|kn|\$|usd|%))/gi, (m, label, mid) => `${label}${mid}[CODE]`],
  // Not after @, / or =: WhatsApp mentions and tweet or video ids are long numbers too.
  ['card', /(?<![@/=#\w])(?:\d[ -]?){12,18}\d(?![\w/])/g, (m) => (luhn(m.replace(/\D/g, '')) ? '[CARD]' : m)],
]

// A capture's message lines are kept one per element, which can split a PEM block so no element shows
// both markers. Redact each element on its own, and collapse only the elements a cross-element block
// covers: element boundaries elsewhere, including newlines inside an element, are preserved.
export function redactLines(lines) {
  const joined = lines.join('\n')
  if (!PEM.test(joined)) return lines.map((l) => redact(l).text)
  PEM.lastIndex = 0
  const starts = []
  let off = 0
  for (const l of lines) { starts.push(off); off += l.length + 1 }
  const out = []
  let i = 0
  for (const m of joined.matchAll(PEM)) {
    const a = m.index, b = a + m[0].length
    while (i < lines.length && starts[i] + lines[i].length <= a) { out.push(redact(lines[i]).text); i++ }
    if (i >= lines.length) break
    const pre = starts[i] < a ? joined.slice(starts[i], a) : ''
    let endIdx = i
    while (endIdx < lines.length && starts[endIdx] < b) endIdx++
    const end = starts[endIdx - 1] + lines[endIdx - 1].length
    const post = end > b ? joined.slice(b, end) : ''
    out.push(redact(pre).text + '[PRIVATE KEY]' + redact(post).text)
    i = endIdx
  }
  while (i < lines.length) { out.push(redact(lines[i]).text); i++ }
  return out
}

export function redact(text) {
  if (!text) return { text, found: [] }
  const found = []
  let out = text
  for (const [kind, re, fn] of RULES) {
    out = out.replace(re, (...args) => {
      const replaced = fn ? fn(...args) : `[${kind.toUpperCase()}]`
      if (replaced !== args[0]) found.push(kind)
      return replaced
    })
  }
  return { text: out, found }
}
