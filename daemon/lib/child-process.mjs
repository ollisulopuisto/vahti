// Never resolve a child from an inherited PATH or pass interpreter startup hooks.
import * as child from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, isAbsolute, join, normalize } from 'node:path'
import { userInfo } from 'node:os'
import { promisify } from 'node:util'
const directories = ['/usr/bin', '/bin', '/usr/sbin', '/sbin', '/opt/homebrew/bin', '/usr/local/bin']
const inheritedKeys = ['VAHTI_DATA_DIR', 'VAHTI_APP', 'VAHTI_CLIENT', 'VAHTI_MCP_ROLE', 'VAHTI_GOOGLE_CLIENT_ID', 'VAHTI_WORKER_TAG']
export function childEnv(explicit = {}) {
  const env = { HOME: userInfo().homedir, PATH: directories.join(':'), LANG: 'en_US.UTF-8', TMPDIR: '/tmp' }
  for (const key of inheritedKeys) if (process.env[key] !== undefined) env[key] = process.env[key]
  // Explicit per-child settings only, never an ambient environment spread.
  for (const [key, value] of Object.entries(explicit)) {
    if (key === 'VAHTI_WORKER_TAG' || key === 'PATH' || /^(NODE_|PYTHON|DYLD_|LD_)/.test(key)) continue
    env[key] = value
  }
  return env
}
export function executable(command) {
  if (isAbsolute(command)) return command
  if (!/^[a-zA-Z0-9_.-]+$/.test(command)) throw Error('CHILD_EXECUTABLE_INVALID')
  const path = directories.map(dir => join(dir, command)).find(existsSync)
  if (!path) throw Error('CHILD_EXECUTABLE_MISSING')
  return path
}
// Only macOS's own programs and Vahti's own Node may use Vahti's permissions, Full Disk Access included. Everything else
// is in a folder other programs can write to (the model's Python, Homebrew, ~/.local/bin), so in the packaged app it
// starts through the signed helper beside Node, which gives those permissions up (app/helpers/disclaim.c).
const OWN = ['/usr/bin/', '/bin/', '/usr/sbin/', '/sbin/', '/usr/libexec/']
const HELPER = join(dirname(process.execPath), 'disclaim')
const PACKAGED = process.execPath.includes('.app/Contents/Resources/runtime/')
export function launch(command, args = [], { packaged = PACKAGED, helper = HELPER } = {}) {
  const path = executable(command)
  if (!packaged || path === process.execPath || OWN.some(dir => normalize(path).startsWith(dir))) return [path, args]
  return [helper, [path, ...args]]
}
const options = opts => ({ ...opts, shell: false, env: childEnv(opts?.env) })
export const spawn = (command, args, opts = {}) => child.spawn(...launch(command, args), options(opts))
// The private pipe belongs only to this process and its guard, never the worker.
export function managedSpawn(command, args, opts = {}) {
  const guard = new URL('./worker-guard.mjs', import.meta.url).pathname
  const stdio = typeof opts.stdio === 'string' ? Array(3).fill(opts.stdio) : (opts.stdio || ['ignore', 'pipe', 'pipe'])
  return child.spawn(process.execPath, [guard, ...launch(command, args).flat()], options({ ...opts,
    stdio: [...stdio, 'pipe'],
  }))
}
export const execFileSync = (command, args, opts = {}) => child.execFileSync(...launch(command, args), options(opts))
export function execFile(command, args, opts, callback) {
  if (typeof opts === 'function') { callback = opts; opts = {} }
  return child.execFile(...launch(command, args), options(opts), callback)
}
execFile[promisify.custom] = (command, args, opts) => new Promise((resolve, reject) => {
  execFile(command, args, opts, (error, stdout, stderr) => error ? reject(error) : resolve({ stdout, stderr }))
})
