// An invented owner for tests that read the daemon's settings: English and Croatian, in Zagreb, with an empty data
// folder. Import it before anything from lib or collectors. Without it a test runs on this machine's own languages,
// timezone and, on a Mac with Vahti installed, the owner's real settings and vault folder.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const dir = mkdtempSync(join(tmpdir(), 'vahti-owner-'))
process.env.VAHTI_DATA_DIR = dir
delete process.env.VAHTI_LANGUAGES
writeFileSync(join(dir, 'config.json'), JSON.stringify({ me: 'Sam', fullName: 'Sam', languages: ['English', 'Croatian'], timezone: 'Europe/Zagreb', workRoots: [] }))
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
