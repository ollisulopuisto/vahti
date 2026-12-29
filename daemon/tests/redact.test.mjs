import './owner.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { redact, redactLines } from '../lib/redact.mjs'

test('IBAN and OIB are masked', () => {
  const { text, found } = redact('IBAN računa: HR' + '0'.repeat(19) + ' OIB: ' + '8'.repeat(11))
  assert.equal(text, 'IBAN računa: [IBAN] OIB: [ID]')
  assert.deepEqual(found.sort(), ['iban', 'id'])
})

test('a labelled national or tax number is masked, whichever country it is from', () => {
  // Built from repeats so no real-looking number sits in the source.
  const d = (n) => '8'.repeat(n)
  for (const [said, kept] of [
    ['my SSN is ' + [d(3), d(2), d(4)].join('-'), 'my SSN is [ID]'],
    ['ssn: ' + d(9) + ' thanks', 'ssn: [ID] thanks'],
    ['National Insurance number QQ ' + [d(2), d(2), d(2)].join(' ') + ' C, as asked', 'National Insurance number [ID], as asked'],
    ['Steuer-ID: ' + [d(2), d(3), d(3), d(3)].join(' '), 'Steuer-ID: [ID]'],
    ['mi DNI es ' + d(8) + 'Z', 'mi DNI es [ID]'],
    ['Codice fiscale RSSMRA' + d(2) + 'T' + d(2) + 'A' + d(3) + 'S', 'Codice fiscale [ID]'],
    ['CPF ' + [d(3), d(3), d(3)].join('.') + '-' + d(2), 'CPF [ID]'],
    ['BSN ' + d(9) + ' en verder niets', 'BSN [ID] en verder niets'],
    ['numéro de sécurité sociale : ' + [d(1), d(2), d(2), d(2), d(3), d(3), d(2)].join(' '), 'numéro de sécurité sociale : [ID]'],
    ['JMBG ' + d(13), 'JMBG [ID]'],
  ]) assert.equal(redact(said).text, kept, said)
})

test('hiding an ID number leaves the words and numbers after it alone', () => {
  const d = (n) => '8'.repeat(n)
  for (const [said, kept] of [
    ['OIB ' + d(11) + ' I will send it', 'OIB [ID] I will send it'], ['OIB ' + d(11) + ' i adresa', 'OIB [ID] i adresa'],
    ['my SSN is ' + [d(3), d(2), d(4)].join('-') + ' a friend asked', 'my SSN is [ID] a friend asked'],
    ['SSN ' + [d(3), d(2), d(4)].join('-') + ' 2 copies', 'SSN [ID] 2 copies'], ['PESEL ' + d(11) + ' 24.12.2026', 'PESEL [ID] 24.12.2026'],
    ['NINO QQ' + d(6) + ' a week ago', 'NINO [ID] a week ago'], ['NINO QQ ' + [d(2), d(2), d(2)].join(' ') + ' C', 'NINO [ID]'],
    ['SSN 2 of 12345 forms', 'SSN 2 of 12345 forms'],
  ]) assert.equal(redact(said).text, kept, said)
})

test('a label without a number, or an everyday word that looks like one, stays', () => {
  for (const s of ['The SSN is required on page 2', 'Ich habe nie 12345 Schritte geschafft', 'Steuernummer 2026 fehlt noch', 'social security office, 12345 Main Street',
    'BSN meeting moved to room 12']) assert.deepEqual(redact(s), { text: s, found: [] }, s)
})

test('a Finnish personal identity code is masked with or without its label', () => {
  // The Digital and Population Data Services Agency's own sample code, put together here.
  const sample = (sign) => '131052' + sign + '308T'
  for (const [said, kept] of [
    ['hetu on ' + sample('-') + ', kiitos', 'hetu on [ID], kiitos'],
    ['Tässä ' + sample('-') + '.', 'Tässä [ID].'],
    [sample('A').toLowerCase(), '[ID]'], [sample('+'), '[ID]'], [sample('Y'), '[ID]'],
    // A mistyped one fails its check character, and the label still gives it away.
    ['Henkilötunnukseni on 131052-308X', 'Henkilötunnukseni on [ID]'],
    ['min personbeteckning är 131052-308X', 'min personbeteckning är [ID]'],
  ]) assert.equal(redact(said).text, kept, said)
  for (const s of ['tilaus 131052-308X', 'viite 331352-308T', 'osa X131052-308T9', 'hetulla on asiaa 12345', 'henkilötunnus puuttuu lomakkeesta', 'Puh. 040-1234567'])
    assert.deepEqual(redact(s), { text: s, found: [] }, s)
})

test('any number of blanks between a label and its value still masks it', () => {
  const id = '8'.repeat(11)
  for (const gap of [1, 5, 6, 7, 11, 12, 40, 400].map((n) => ' '.repeat(n)).concat('\t'.repeat(8), '\u00a0'.repeat(8))) {
    for (const label of ['OIB', 'OIB:', 'JMBG', 'JMBG:', 'SSN is', 'hetu on', 'DNI', 'NINO:']) {
      assert.equal(redact(label + gap + id).text, label + gap + '[ID]', JSON.stringify(label + gap))
      assert.equal(redact(label.replace(/ |(?=:)|$/, gap) + ' ' + id).text.includes(id), false, JSON.stringify(label + gap))
    }
    assert.equal(redact('salasana on' + gap + 'kesa2026').text, 'salasana on' + gap + '[PASSWORD]')
    for (const label of ['koodi:', 'koodi on', 'PIN:', 'vahvistuskoodi']) assert.equal(redact(label + gap + '482913').text, label + gap + '[CODE]')
  }
})

test('a label followed by a long run of blanks is read quickly', () => {
  const started = performance.now()
  for (const label of ['OIB:', 'NINO', 'DNI is', 'koodi:', 'PIN']) redact(label + ' '.repeat(40000) + 'x')
  for (const label of ['hetu', 'salasana', 'salasana on', 'koodi', 'vahvistuskoodi']) redact(label + ' '.repeat(40000) + 'x')
  assert.ok(performance.now() - started < 1000)
})

test('login codes are masked', () => {
  assert.equal(redact('Your verification code is 482913').text, 'Your verification code is [CODE]')
  assert.equal(redact('Vaš jednokratni kod: 5521').text, 'Vaš jednokratni kod: [CODE]')
  assert.equal(redact('Kod za prijavu je 123456').text, 'Kod za prijavu je [CODE]')
})

test('Finnish and Swedish passwords and codes are masked', () => {
  for (const [said, kept] of [
    ['salasana: Tajna123!', 'salasana: [PASSWORD]'], ['Wifin salasana on kesa2026, tervetuloa', 'Wifin salasana on [PASSWORD] tervetuloa'],
    ['Lösenord: hemligt', 'Lösenord: [PASSWORD]'], ['lösenordet är hemligt1', 'lösenordet är [PASSWORD]'],
    ['Vahvistuskoodi on 482913', 'Vahvistuskoodi on [CODE]'], ['Kertakäyttökoodisi kirjautumiseen: 5521', 'Kertakäyttökoodisi kirjautumiseen: [CODE]'],
    ['Koodisi on 482913.', 'Koodisi on [CODE].'], ['tunnusluku: 4829', 'tunnusluku: [CODE]'], ['Din engångskod är 482913', 'Din engångskod är [CODE]'],
  ]) assert.equal(redact(said).text, kept, said)
  for (const s of ['Salasana on vanhentunut', 'salasana pitää vaihtaa ennen 24.12.2026', 'Koodi on valmis, katso PR 1234', 'yhtiön tunnusluku 2026', 'turvakoodi maksaa 1200 €', 'koodikatselmointi 2026'])
    assert.deepEqual(redact(s), { text: s, found: [] }, s)
})

test('"kod" meaning "at" and money amounts stay', () => {
  const s = 'Filip je kod Jonasa kupio stalak za 85€'
  assert.equal(redact(s).text, s)
})

test('only card numbers that pass Luhn are masked', () => {
  assert.equal(redact('kartica ' + ['4111', '1111', '1111', '1111'].join(' ')).text, 'kartica [CARD]')
  for (const real of ['5500' + '0'.repeat(11) + '4', '3782' + '822463' + '10005']) assert.equal(redact('kartica ' + real).text, 'kartica [CARD]')
  // As long as a card number, one digit off.
  for (const other of [['4111', '1111', '1111', '1112'].join(' '), '5500' + '0'.repeat(11) + '5']) assert.equal(redact('ticket ' + other).text, 'ticket ' + other)
  assert.equal(redact('ticket 888888888888888888888888').text, 'ticket 888888888888888888888888')
})

test('mentions and links with long ids are not cards', () => {
  for (const s of ['@' + '8'.repeat(14) + ' primjer', 'https://example.com/status/' + '8'.repeat(19), 'watch/?v=' + '8'.repeat(16)]) {
    assert.equal(redact(s).text, s)
  }
})

test('keys and passwords', () => {
  assert.equal(redact('key ' + ['sk', 'ant', 'api03', 'a'.repeat(24)].join('-')).text, 'key [SECRET]')
  assert.equal(redact('lozinka: Tajna123!').text, 'lozinka: [PASSWORD]')
  assert.equal(redact('github token gho_' + 'b'.repeat(30)).text, 'github token [SECRET]')
  assert.equal(redact('aws session ASIA' + 'C'.repeat(16)).text, 'aws session [SECRET]')
  assert.equal(redact('user token ghu_' + 'u'.repeat(22)).text, 'user token [SECRET]')
  assert.equal(redact('server token ghs_' + 's'.repeat(22)).text, 'server token [SECRET]')
  assert.equal(redact('refresh token ghr_' + 'r'.repeat(22)).text, 'refresh token [SECRET]')
  assert.equal(redact('pat github_pat_' + 'p'.repeat(20)).text, 'pat [SECRET]')
})

test('PEM private key blocks are masked', () => {
  const pk = '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA0\n-----END RSA PRIVATE KEY-----'
  const res = redact('Here is my key:\n' + pk + '\nPlease keep safe.')
  assert.equal(res.text, 'Here is my key:\n[PRIVATE KEY]\nPlease keep safe.')
  assert.deepEqual(res.found, ['secret'])
  const ec = '-----BEGIN EC PRIVATE KEY-----\nMHcCAQEEI\n-----END EC PRIVATE KEY-----'
  assert.equal(redact(ec).text, '[PRIVATE KEY]')
})

test('line arrays keep their element boundaries', () => {
  const lines = ['first\nsecond', 'sk-' + 'a'.repeat(24)]
  assert.deepEqual(redactLines(lines), ['first\nsecond', '[SECRET]'])
  const multiInline = ['a -----BEGIN RSA PRIVATE KEY----- key -----END RSA PRIVATE KEY----- b -----BEGIN EC PRIVATE KEY----- key2 -----END EC PRIVATE KEY----- c']
  assert.deepEqual(redactLines(multiInline), ['a [PRIVATE KEY] b [PRIVATE KEY] c'])
  const pem = ['look at this', '-----BEGIN RSA PRIVATE KEY-----', 'MIIEowIBAAKCAQEA0', '-----END RSA PRIVATE KEY-----', 'keep it safe']
  assert.deepEqual(redactLines(pem), ['look at this', '[PRIVATE KEY]', 'keep it safe'])
  assert.deepEqual(redactLines(['hello', 'world']), ['hello', 'world'])
})

test('a truncated key block swallows neither text nor the next block', () => {
  const s = '-----BEGIN RSA PRIVATE KEY-----\nMeeting at 3\n-----BEGIN EC PRIVATE KEY-----\nMHcCAQEEI\n-----END EC PRIVATE KEY-----'
  assert.equal(redact(s).text, '-----BEGIN RSA PRIVATE KEY-----\nMeeting at 3\n[PRIVATE KEY]')
  const mismatched = '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA0\n-----END EC PRIVATE KEY-----'
  assert.equal(redact(mismatched).text, mismatched)
})

test('ordinary text is untouched', () => {
  const s = 'Ponesi 28€ za glinu u srijedu'
  assert.deepEqual(redact(s), { text: s, found: [] })
})
