import { cp, mkdir, rm } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const packageRoot = path.dirname(fileURLToPath(import.meta.resolve('our-free-model-standalone/package.json')))
const dist = path.join(root, 'dist')
await rm(dist, { recursive: true, force: true })
await mkdir(path.join(dist, 'ui'), { recursive: true })
await mkdir(path.join(dist, 'backend/node_modules'), { recursive: true })
execFileSync('bun', ['build', 'src/ui/main.mjs', '--target=browser', '--outfile=dist/ui/main.js'], { cwd: root, stdio: 'inherit' })
execFileSync('bun', ['build', 'src/backend/main.mjs', '--target=node', '--format=esm', '--external=our-free-model-standalone', '--outfile=dist/backend/main.mjs'], { cwd: root, stdio: 'inherit' })
await cp(path.join(root, 'src/ui/index.html'), path.join(dist, 'ui/index.html'))
await cp(path.join(root, 'src/ui/styles.css'), path.join(dist, 'ui/styles.css'))
await cp(packageRoot, path.join(dist, 'backend/node_modules/our-free-model-standalone'), { recursive: true })
