import assert from 'node:assert/strict'
import fs from 'node:fs/promises'

const manifest = JSON.parse(await fs.readFile(new URL('../app.moss.json', import.meta.url)))
assert.equal(manifest.contributes.skills.length, 10)
for (const {id, path} of manifest.contributes.skills) {
  const text = await fs.readFile(new URL('../' + path, import.meta.url), 'utf8')
  assert.ok(text.startsWith('---\nname: ' + id + '\n'), id)
}
