// Starts a tool of this project with the Node that is already running. `npx` is a .cmd file on Windows, which Node can only start through a
// shell, and a shell would read our arguments (SQL, links) as commands. This way works everywhere and needs no shell.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(import.meta.url)

/** Use as `spawn(...tool('wrangler', args), options)`; the same for `execFileSync` and `spawnSync`. */
export function tool(name, args) {
  const file = require.resolve(`${name}/package.json`)
  const { bin } = JSON.parse(readFileSync(file, 'utf8'))
  return [process.execPath, [path.join(path.dirname(file), typeof bin === 'string' ? bin : bin[name]), ...args]]
}

/** Ends a program and what it started. `group`: it was started with `detached`. */
export function stop(child, group = false) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
  if (process.platform !== 'win32') {
    if (group) process.kill(-child.pid)
    else child.kill()
    return
  }
  try {
    execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  } catch {
    // It ended by itself in the meantime.
  }
}
