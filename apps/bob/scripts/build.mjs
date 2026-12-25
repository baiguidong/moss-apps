import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readBinary } from './binaries.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const { platforms } = JSON.parse(await fs.readFile(path.join(root, 'app.moss.json'), 'utf8'))
const target = platforms.length === 1 ? platforms[0] : `${process.platform}-${process.arch}`
if (!platforms.includes(target)) throw new Error(`Bob does not declare build target ${target}`)
const { bytes, name } = await readBinary(target)
const destination = path.join(root, 'dist/bin', name)

await fs.rm(path.join(root, 'dist'), { recursive: true, force: true })
await fs.mkdir(path.dirname(destination), { recursive: true })
await fs.writeFile(destination, bytes)
await fs.chmod(destination, 0o755)
console.log(`Built Bob for ${target}: ${destination} (${bytes.length} bytes)`)
