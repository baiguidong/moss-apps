import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const sdkRequire = createRequire(require.resolve('@openim/electron-client-sdk/package.json'))
const koffiRoot = path.dirname(sdkRequire.resolve('koffi/package.json'))

function clearLinuxStackExecuteFlag(bytes) {
  // Koffi 2.8.0 marks the x86-64 stack executable even though its callbacks use separate trampolines.
  if (bytes.readUInt32LE(0) !== 0x464c457f || bytes[4] !== 2 || bytes[5] !== 1 || bytes.readUInt16LE(18) !== 62) {
    throw new Error('Expected an x86-64 ELF shared object for Linux Koffi')
  }
  const tableOffset = Number(bytes.readBigUInt64LE(32))
  const entrySize = bytes.readUInt16LE(54)
  const entryCount = bytes.readUInt16LE(56)
  for (let i = 0; i < entryCount; i++) {
    const offset = tableOffset + i * entrySize
    if (bytes.readUInt32LE(offset) === 0x6474e551) { // PT_GNU_STACK
      bytes.writeUInt32LE(bytes.readUInt32LE(offset + 4) & ~1, offset + 4) // clear PF_X
      return
    }
  }
  throw new Error('Linux Koffi is missing its GNU stack program header')
}

export function packageKoffi(destination, platformDirectory) {
  const nativeDirectory = path.join('build', 'koffi', platformDirectory)
  fs.mkdirSync(path.join(destination, nativeDirectory), { recursive: true })
  for (const name of ['package.json', 'index.js', 'indirect.js']) {
    fs.copyFileSync(path.join(koffiRoot, name), path.join(destination, name))
  }
  const relative = path.join(nativeDirectory, 'koffi.node')
  const addon = fs.readFileSync(path.join(koffiRoot, relative))
  if (platformDirectory === 'linux_x64') clearLinuxStackExecuteFlag(addon)
  fs.writeFileSync(path.join(destination, relative), addon)
}
