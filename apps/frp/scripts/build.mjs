import { buildApp } from '@moss/engine-apps/build'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

execFileSync('python3', [fileURLToPath(new URL('./build-frps.py', import.meta.url))], { stdio: 'inherit' })
await buildApp(fileURLToPath(new URL('..', import.meta.url)), { additionalAssets: ['frpc'] })
