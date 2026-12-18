import { execFileSync } from 'node:child_process'
import { chmod, copyFile, cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { downloadFile, sha256 } from '../src/backend/download.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const cache = process.env.MOSS_BUILD_DEPENDENCY_CACHE || path.join(os.homedir(), '.cache/moss-apps-build')
const resources = [
  {
    name: 'llama-b13406-bin-macos-arm64.tar.gz',
    bytes: 17717647,
    sha256: '8eb3a76a4d7354aec435544cb34e7b126d0090940445d2ccb2afa8130fe9a7d7',
    url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13406/llama-b13406-bin-macos-arm64.tar.gz',
  },
  {
    name: 'whisper-96ec4d9.tar.gz',
    bytes: 10070481,
    sha256: '4d46e659151f31535b3947e322a58b0c604d3cbe93dfb284294e989a19d25ad7',
    url: 'https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/96ec4d9823e9d0211944172da35f9f29134af990',
  },
]
const run = (file, args) => execFileSync(file, args, { cwd: root, stdio: 'inherit' })

async function normalizeMachOUuid(file) {
  const data = await readFile(file)
  if (data.readUInt32LE(0) !== 0xfeedfacf) throw new Error('whisper-server 不是 64 位 Mach-O 文件。')
  const uuid = createHash('sha256').update('moss.local-models/whisper-server').digest().subarray(0, 16)
  const commands = data.readUInt32LE(16)
  let offset = 32
  for (let index = 0; index < commands; index++) {
    const command = data.readUInt32LE(offset)
    const size = data.readUInt32LE(offset + 4)
    if (command === 0x1b && size >= 24) {
      uuid.copy(data, offset + 8)
      await writeFile(file, data)
      run('codesign', ['--force', '--sign', '-', '--timestamp=none', file])
      return
    }
    offset += size
  }
  throw new Error('whisper-server 缺少 Mach-O UUID。')
}

if (process.platform !== 'darwin' || process.arch !== 'arm64') {
  throw new Error('Build this package on Apple Silicon macOS.')
}

const dist = path.join(root, 'dist')
await rm(dist, { recursive: true, force: true })
await mkdir(path.join(dist, 'ui'), { recursive: true })
run('bun', ['build', 'src/ui/main.mjs', '--target=browser', '--outfile=dist/ui/main.js'])
run('bun', ['build', 'src/backend/main.mjs', '--target=node', '--format=esm', '--outfile=dist/backend/main.mjs'])
await cp(path.join(root, 'src/ui/index.html'), path.join(dist, 'ui/index.html'))
await cp(path.join(root, 'src/ui/styles.css'), path.join(dist, 'ui/styles.css'))
await cp(path.join(root, 'src/ui/audio.js'), path.join(dist, 'ui/audio.js'))
await mkdir(path.join(dist, 'native'), { recursive: true })
run('bun', ['build', 'src/native/entry.mjs', '--target=node', '--format=esm', '--external=koffi', '--outfile=dist/native/entry.mjs'])
await cp(path.join(root, 'assets'), path.join(dist, 'assets'), { recursive: true })
await cp(path.join(root, 'src/opensky'), path.join(dist, 'opensky'), { recursive: true })
const koffiRoot = path.join(root, '../../node_modules/.bun/koffi@2.8.0/node_modules/koffi')
const koffiOut = path.join(dist, 'native/node_modules/koffi')
await mkdir(path.join(koffiOut, 'build/koffi/darwin_arm64'), { recursive: true })
for (const name of ['index.js', 'index.d.ts', 'indirect.js', 'package.json', 'LICENSE.txt']) {
  await copyFile(path.join(koffiRoot, name), path.join(koffiOut, name))
}
await copyFile(path.join(koffiRoot, 'build/koffi/darwin_arm64/koffi.node'), path.join(koffiOut, 'build/koffi/darwin_arm64/koffi.node'))

const work = path.join(os.tmpdir(), 'moss-local-model-build')
await rm(work, { recursive: true, force: true })
await mkdir(work)
try {
  const [llama, whisper] = await Promise.all(resources.map(async resource => {
    const archive = path.join(cache, resource.name)
    await downloadFile(resource, archive, { signal: AbortSignal.timeout(90_000) })
    if (await sha256(archive) !== resource.sha256) throw new Error('Invalid build archive ' + resource.name)
    const folder = path.join(work, resource.name)
    await mkdir(folder)
    run('tar', ['-xzf', archive, '--strip-components', '1', '-C', folder])
    return folder
  }))
  const llamaOut = path.join(dist, 'engines/llama')
  const whisperOut = path.join(dist, 'engines/whisper')
  await mkdir(llamaOut, { recursive: true })
  await mkdir(whisperOut, { recursive: true })
  for (const name of await readdir(llama)) {
    // Keep the linker-required dylib names as regular files in the App ZIP.
    if (name === 'LICENSE' || name === 'llama-server' ||
      /^lib(llama(?:-server-impl|-common)?|mtmd|ggml(?:-base|-blas|-cpu|-metal|-rpc)?)\.(?:1\.)?dylib$/.test(name)) {
      await copyFile(path.join(llama, name), path.join(llamaOut, name))
    }
  }

  const build = path.join(whisper, 'build')
  run('cmake', ['-S', whisper, '-B', build, '-DCMAKE_BUILD_TYPE=Release', '-DBUILD_SHARED_LIBS=OFF',
    '-DCMAKE_OSX_DEPLOYMENT_TARGET=13.0', '-DGGML_NATIVE=OFF', '-DGGML_METAL=OFF', '-DWHISPER_BUILD_TESTS=OFF'])
  run('cmake', ['--build', build, '--target', 'whisper-server', '--parallel', '4'])
  await copyFile(path.join(whisper, 'LICENSE'), path.join(whisperOut, 'LICENSE'))
  await copyFile(path.join(build, 'bin/whisper-server'), path.join(whisperOut, 'whisper-server'))
  await normalizeMachOUuid(path.join(whisperOut, 'whisper-server'))
  await chmod(path.join(whisperOut, 'whisper-server'), 0o755)
  await chmod(path.join(llamaOut, 'llama-server'), 0o755)
  run(path.join(llamaOut, 'llama-server'), ['--version'])
  execFileSync(path.join(whisperOut, 'whisper-server'), ['--help'], { timeout: 5000 })
} finally {
  await rm(work, { recursive: true, force: true })
}
