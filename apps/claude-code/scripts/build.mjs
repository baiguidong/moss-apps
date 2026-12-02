import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { buildTerminalApp } from '@moss/terminal-app/build'

const require = createRequire(import.meta.url)
await buildTerminalApp('Anthropic Messages', async () => {
  const upstream = path.dirname(require.resolve('@anthropic-ai/claude-code/package.json'))
  await fs.cp(upstream, 'dist/claude', { recursive: true, filter: file => path.basename(file) !== 'node_modules' })
})
