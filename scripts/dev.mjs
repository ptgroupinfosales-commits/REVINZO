// Rebuilds the website on every change while Wrangler serves it with the API on http://localhost:5173.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { stop, tool } from './tool.mjs'

const run = (name, args) => {
  const child = spawn(...tool(name, args), { stdio: 'inherit' })
  child.on('exit', (code) => process.exit(code ?? 0))
  return child
}
const children = [run('vite', ['build', '--watch'])]
while (!existsSync('dist/index.html')) await sleep(200)
children.push(run('wrangler', ['dev', '--port', '5173', '--live-reload']))
for (const signal of ['SIGINT', 'SIGTERM', 'exit']) process.on(signal, () => children.forEach((c) => stop(c)))
