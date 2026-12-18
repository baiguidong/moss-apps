import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
for (const directory of ['scripts', 'src/backend', 'src/native', 'src/ui', 'tests']) {
  for (const file of readdirSync(root + directory)) {
    if (file.endsWith('.mjs')) execFileSync(process.execPath, ['--check', directory + '/' + file], { cwd: root, stdio: 'inherit' })
  }
}
await import('./check-opensky.mjs')
