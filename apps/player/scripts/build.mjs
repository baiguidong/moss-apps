import { build } from 'vite'
import vue from '@vitejs/plugin-vue'
import { copyFile, rm } from 'node:fs/promises'

await rm('dist', { recursive: true, force: true })
const backend = await Bun.build({ entrypoints: ['src/backend/main.mjs'], outdir: 'dist/backend',
  target: 'node', format: 'esm', naming: 'main.mjs', minify: false })
if (!backend.success) throw new AggregateError(backend.logs, 'Backend build')
await build({ base: './', plugins: [vue()], build: { outDir: 'dist/ui', target: 'es2022' } })
await copyFile('LICENSE', 'dist/LICENSE')
await copyFile('README.md', 'dist/README.md')

await import('./native.mjs')
