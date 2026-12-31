// Deletes the LOCAL database only and applies all migrations again.
import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'

rmSync('.wrangler/state', { recursive: true, force: true })
execFileSync(process.execPath, ['scripts/setup.mjs'], { stdio: 'inherit' })
