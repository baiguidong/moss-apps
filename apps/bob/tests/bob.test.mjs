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
const binary = path.join(root, 'dist/bin/bob')
let buildPromise

async function ensureBinary() {
  if (process.platform !== 'linux' || process.arch !== 'x64') return
  buildPromise ??= execFileAsync(process.execPath, [path.join(root, 'scripts/build.mjs')])
  await buildPromise
}

test('Bob binary is available on Linux x86-64', { skip: process.platform !== 'linux' || process.arch !== 'x64' }, async () => {
  await ensureBinary()
  const { stdout } = await execFileAsync(binary, ['version'])
  assert.match(stdout, /^bob 1\.1\.1\s*$/m)
})

test('Bob builds a watertight part and returns JSON diagnostics', { skip: process.platform !== 'linux' || process.arch !== 'x64' }, async () => {
  await ensureBinary()
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'moss-bob-test-'))
  try {
    const script = path.join(directory, 'box.pipe')
    await fs.writeFile(script, 'box = box(1, 1, 1)\n')
    const { stdout } = await execFileAsync(binary, ['eval', '--json', script])
    const result = JSON.parse(stdout)
    assert.equal(result.ok, true)
    assert.equal(result.parts.box.watertight, true)
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
  }
})
