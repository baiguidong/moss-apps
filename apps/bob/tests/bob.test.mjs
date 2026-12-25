import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

const execFileAsync = promisify(execFile)
const root = fileURLToPath(new URL('..', import.meta.url))
const manifest = JSON.parse(await fs.readFile(path.join(root, 'app.moss.json'), 'utf8'))
const platform = `${process.platform}-${process.arch}`
const skip = !manifest.platforms.includes(platform)
const binary = path.join(root, 'dist/bin', process.platform === 'win32' ? 'bob.exe' : 'bob')
let buildPromise

async function ensureBinary() {
  buildPromise ??= execFileAsync(process.execPath, [path.join(root, 'scripts/build.mjs')])
  await buildPromise
}

test(`Bob 1.3 binary is available on ${platform}`, { skip }, async () => {
  await ensureBinary()
  const { stdout } = await execFileAsync(binary, ['version'])
  assert.match(stdout, /^bob 1\.3(?:\.0)?\s*$/m)
})

test('Bob builds a watertight part, exports GLB and draws SVG views', { skip }, async () => {
  await ensureBinary()
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'moss-bob-test-'))
  try {
    const script = path.join(directory, 'box.pipe')
    const model = path.join(directory, 'box.glb')
    const drawing = path.join(directory, 'box.svg')
    await fs.writeFile(script, 'box = box(1, 1, 1)\n')
    const { stdout } = await execFileAsync(binary, ['eval', '--json', '--out', model, '--draw', drawing, script])
    const result = JSON.parse(stdout)
    assert.equal(result.ok, true)
    assert.equal(result.parts.box.watertight, true)
    assert.equal((await fs.readFile(model)).toString('ascii', 0, 4), 'glTF')
    assert.match(await fs.readFile(drawing, 'utf8'), /<svg\b/)
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
  }
})
