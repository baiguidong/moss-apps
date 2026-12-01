import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'

const require = createRequire(import.meta.url)
const upstream = path.dirname(require.resolve('@anthropic-ai/claude-code/package.json'))
await fs.rm('dist', { recursive: true, force: true })
await fs.mkdir('dist/bin', { recursive: true })
await fs.cp(upstream, 'dist/claude', { recursive: true, filter: file => path.basename(file) !== 'node_modules' })
await fs.cp('src/ui', 'dist/ui', { recursive: true })
await fs.copyFile('src/launcher.mjs', 'dist/launcher.mjs')
await fs.copyFile('src/claude', 'dist/bin/claude')
await fs.chmod('dist/bin/claude', 0o755)
await fs.copyFile('src/claude.cmd', 'dist/bin/claude.cmd')
execFileSync('bun', ['build', 'src/backend.mjs', '--target=node', '--format=esm', '--outfile=dist/backend/main.mjs'], { stdio: 'inherit' })
