import { createHash } from 'node:crypto'
import { constants, mkdir, readFile, copyFile, rename } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { platformBinaries } from '../src/backend/binaries.mjs'

import manifest from '../app.moss.json' with {type:'json'}
const binaries = platformBinaries(manifest.platforms.length===1 ? manifest.platforms[0] : process.platform + '-' + process.arch)
const cache = join(homedir(), '.cache', 'moss-player')
await mkdir(cache, { recursive: true })
for (const [name, { url, sha }] of Object.entries(binaries)) {
  const file = join(cache, sha + '.zip')
  const matches = async path => createHash('sha256').update(await readFile(path)).digest('hex') === sha
  if (!await matches(file).catch(() => false)) {
    const staging = file + '.' + process.pid
    execFileSync('curl', ['-fsSL', '--retry', '2', url, '-o', staging])
    if (!await matches(staging)) throw new Error('下载校验失败 ' + name)
    await rename(staging, file)
  }
  await copyFile(file, 'dist/backend/' + name + '.zip', constants.COPYFILE_FICLONE)
}
