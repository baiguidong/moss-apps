import fs from 'node:fs/promises'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'

async function unpack(dist, data) {
  const { platform, parts, digest } = JSON.parse(await fs.readFile(path.join(dist, 'native.json'), 'utf8'))
  if (platform !== process.platform + '-' + process.arch) throw new Error('CLI 安装包与当前平台不匹配。')
  const root = path.join(data, 'runtime')
  const target = path.join(root, digest)
  if (await fs.stat(target).catch(() => null)) return target
  await fs.mkdir(root, { recursive: true, mode: 0o700 })
  const staging = await fs.mkdtemp(path.join(root, '.install-'))
  try {
    const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : '/usr/bin/tar'
    let archive = path.join(dist, 'native.tgz.0')
    if (parts > 1) {
      archive = path.join(staging, 'native.tgz')
      const file = await fs.open(archive, 'wx', 0o600)
      try {
        for (let i = 0; i < parts; i++) await file.writeFile(await fs.readFile(path.join(dist, 'native.tgz.' + i)))
      } finally { await file.close() }
    }
    await promisify(execFile)(tar, ['-xzf', archive, '-C', staging], { windowsHide: true })
    if (parts > 1) await fs.unlink(archive)
    try { await fs.rename(staging, target) }
    catch (error) { if (!await fs.stat(target).catch(() => null)) throw error }
    return target
  } finally { await fs.rm(staging, { recursive: true, force: true }) }
}

export async function launch(command, dist, configure) {
  const prefix = 'MOSS_' + command.toUpperCase() + '_'
  const data = process.env[prefix + 'DATA'], endpoint = process.env[prefix + 'ENDPOINT'], ticket = process.env[prefix + 'TICKET']
  if (!data || !endpoint || !ticket) throw new Error('请从 Moss 终端启动 ' + command)
  const response = await fetch(endpoint + '/connection', { headers: { Authorization: 'Bearer ' + ticket }, redirect: 'error', signal: AbortSignal.timeout(10000) })
  const info = await response.json()
  if (!response.ok) throw new Error(info.error || '无法读取模型连接。')
  const root = await unpack(dist, data)
  const home = path.join(data, 'home')
  await fs.mkdir(home, { recursive: true, mode: 0o700 })
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(CODEX_|OPENCODE_|OPENAI_|ANTHROPIC_|CLAUDE_|MOSS_(CLAUDE|CODEX|OPENCODE|MODEL)_|MOSS_AUTH_TOKEN$|XDG_)/i.test(key)))
  Object.assign(env, { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, 'config'),
    XDG_DATA_HOME: path.join(home, 'data'), XDG_CACHE_HOME: path.join(home, 'cache'), XDG_STATE_HOME: path.join(home, 'state') })
  if (process.platform === 'win32') Object.assign(env, { APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local') })
  const { binary, args, close } = await configure({ env, data, root: path.join(root, 'package'), endpoint, info, argv: process.argv.slice(2) })
  try {
    const child = spawn(binary, args, { env, stdio: 'inherit' })
    // The PTY delivers interactive signals to its foreground process group.
    // Forward termination when the launcher itself is stopped by the host.
    const terminate = () => child.kill('SIGTERM')
    process.on('SIGTERM', terminate)
    const interrupt = () => child.kill('SIGINT')
    process.on('SIGINT', interrupt)
    try {
      process.exitCode = await new Promise((resolve, reject) => {
        child.once('error', reject)
        child.once('exit', (code, signal) => resolve(code ?? (signal === 'SIGINT' ? 130 : 1)))
      })
    } finally { process.off('SIGTERM', terminate); process.off('SIGINT', interrupt) }
  } finally { close?.() }
}
