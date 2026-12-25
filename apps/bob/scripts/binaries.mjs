import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'

// Standard binaries from https://github.com/Bndrwe/bob/releases/tag/v1.3.
export const binaries = {
  'darwin-arm64': {
    source: 'bob-macos-arm64',
    sha256: '52b59345aee9e5d2d2f7673235b1bc46070f7dff0623fdf0625c48049a894122',
  },
  'darwin-x64': {
    source: 'bob-macos-x86_64',
    sha256: '27ca99a18ba76708a87effc656841ba2d269da0d676b663c33565957ee2142e7',
  },
  'linux-x64': {
    source: 'bob-linux-x86_64',
    sha256: 'fa9dfb012445d6ab010b5dea0eb769cd670c84f156440b87eafbb2426641693a',
  },
  'win32-x64': {
    source: 'bob-windows-x86_64.exe',
    sha256: '39ae64aa19bb745cef1671aaa6828683031d19d1bb134e64b7780f730abee8a2',
  },
}

export async function readBinary(platform) {
  if (!Object.hasOwn(binaries, platform)) throw new Error(`Unsupported Bob build target: ${platform}`)
  const { source, sha256 } = binaries[platform]
  const bytes = await fs.readFile(new URL(`../src/${source}`, import.meta.url))
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (actual !== sha256) throw new Error(`Bob binary SHA-256 mismatch for ${source}: ${actual}`)
  return { bytes, name: source.endsWith('.exe') ? 'bob.exe' : 'bob' }
}
