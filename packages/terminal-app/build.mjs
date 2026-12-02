import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

async function bundleNativeRuntime(manifest) {
  const platform = manifest.platforms.length === 1 ? manifest.platforms[0] : process.platform + '-' + process.arch
  const lock = JSON.parse(await fs.readFile('cli-lock.json', 'utf8'))[platform]
  const checksum = bytes => 'sha512-' + createHash('sha512').update(bytes).digest('base64')
  const cache = process.env.MOSS_BUILD_DEPENDENCY_CACHE
  const cacheFile = cache && path.join(cache, path.basename(lock.tarball))
  let archive = cacheFile && await fs.readFile(cacheFile).catch(() => null)
  if (!archive || checksum(archive) !== lock.integrity) {
    const response = await fetch(lock.tarball, { signal: AbortSignal.timeout(180000) })
    if (!response.ok) throw new Error('下载随包 CLI 失败 ' + response.status)
    archive = Buffer.from(await response.arrayBuffer())
    if (checksum(archive) !== lock.integrity) throw new Error('CLI 发行文件校验失败')
    if (cacheFile) { await fs.mkdir(cache, { recursive: true }); await fs.writeFile(cacheFile, archive) }
  }
  // Keep each signed package member within the Host's per-file limit.
  const partSize = 64 * 1024 ** 2
  const parts = Math.ceil(archive.length / partSize)
  for (let part = 0; part < parts; part++) {
    await fs.writeFile('dist/native.tgz.' + part, archive.subarray(part * partSize, (part + 1) * partSize))
  }
  await fs.writeFile('dist/native.json', JSON.stringify({ platform, parts, digest: createHash('sha256').update(archive).digest('hex') }))
}

export async function buildTerminalApp(protocol, bundleRuntime = bundleNativeRuntime) {
  const manifest = JSON.parse(await fs.readFile('app.moss.json', 'utf8'))
  const command = manifest.navigation.terminal
  await fs.rm('dist', { recursive: true, force: true })
  await fs.mkdir('dist/bin', { recursive: true })
  await bundleRuntime(manifest)
  await fs.cp(new URL('./ui/', import.meta.url), 'dist/ui', { recursive: true })
  const html = await fs.readFile('dist/ui/index.html', 'utf8')
  await fs.writeFile('dist/ui/index.html', html.replaceAll('{{title}}', manifest.displayName).replaceAll('{{protocol}}', protocol))
  await fs.writeFile('dist/bin/' + command, '#!/bin/sh\nexec "${MOSS_NODE_PATH:?请从 Moss 终端启动}" "${0%/*}/../launcher.mjs" "$@"\n', { mode: 0o755 })
  await fs.writeFile('dist/bin/' + command + '.cmd', '@echo off\r\n"%MOSS_NODE_PATH%" "%~dp0..\\launcher.mjs" %*\r\n')
  for (const [entry, output] of [[fileURLToPath(new URL('./backend.mjs', import.meta.url)), 'dist/backend/main.mjs'], ['src/launcher.mjs', 'dist/launcher.mjs'], ['src/chat.mjs', 'dist/chat.mjs']]) {
    execFileSync('bun', ['build', entry, '--target=node', '--format=esm', '--outfile=' + output], { stdio: 'inherit' })
  }
}
