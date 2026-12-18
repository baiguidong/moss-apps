import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const manifest = JSON.parse(await readFile(path.join(root, 'src/opensky/source.json'), 'utf8'))
for (const [source, expected] of Object.entries(manifest.files)) {
  const local = path.join(root, 'src/opensky', source.replace(/^app\//, ''))
  const actual = createHash('sha256').update(await readFile(local)).digest('hex')
  if (actual !== expected) throw new Error(`Opensky source drifted: ${source}`)
}
