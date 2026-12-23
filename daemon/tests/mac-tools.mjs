// macOS's own command-line tools, as far as looking them up goes. A test that replaces the launch itself doesn't need
// them on the machine, only found where a Mac has them; what gets launched, and with what, is still checked.
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'

const tools = new Set(['/usr/bin/afplay', '/usr/bin/open', '/usr/bin/osascript', '/usr/bin/say'])
export function macTools(t) {
  const real = fs.existsSync
  t.mock.method(fs, 'existsSync', (path) => tools.has(path) || real(path))
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
}
