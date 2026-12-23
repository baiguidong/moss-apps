import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const source = path.join(root, 'src/bob-linux-x86_64')
const destination = path.join(root, 'dist/bin/bob')
const expectedSha256 = 'ac8e9990103e0cabaada052241586de190082c1b7d0b679f98769a3d685bc47d'

const bytes = await fs.readFile(source)
const actualSha256 = createHash('sha256').update(bytes).digest('hex')
if (actualSha256 !== expectedSha256) throw new Error(`Bob binary SHA-256 mismatch: ${actualSha256}`)

await fs.rm(path.join(root, 'dist'), { recursive: true, force: true })
await fs.mkdir(path.dirname(destination), { recursive: true })
await fs.writeFile(destination, bytes)
await fs.chmod(destination, 0o755)
console.log(`Built Bob ${destination} (${bytes.length} bytes, ${actualSha256})`)
