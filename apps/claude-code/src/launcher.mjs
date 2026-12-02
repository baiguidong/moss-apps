import path from 'node:path'
import fs from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

async function launch() {
  const { MOSS_CLAUDE_ENDPOINT: endpoint, MOSS_CLAUDE_TICKET: ticket, MOSS_CLAUDE_DATA: data } = process.env
  if (!endpoint || !ticket || !data) throw new Error('请从 Moss 打开 Claude Code。')
  const config = path.join(data, 'config')
  const profile = path.join(data, 'home')
  for (const dir of [config, profile]) await fs.mkdir(dir, { recursive: true, mode: 0o700 })
  const response = await fetch(endpoint + '/connection', {
    headers: { Authorization: 'Bearer ' + ticket }, redirect: 'error', signal: AbortSignal.timeout(10000),
  })
  const connection = await response.json()
  if (!response.ok) throw new Error(connection.error || '无法获取当前模型连接。')
  for (const key of Object.keys(process.env)) {
    if (/^(ANTHROPIC_|CLAUDE_|CLAUDECODE$|MOSS_CLAUDE_|MOSS_MODEL_|MOSS_AUTH_TOKEN$)/i.test(key)) delete process.env[key]
  }
  Object.assign(process.env, {
    HOME: profile, USERPROFILE: profile, CLAUDE_CONFIG_DIR: config,
    XDG_CONFIG_HOME: path.join(profile, 'config'), XDG_DATA_HOME: path.join(profile, 'data'),
    XDG_CACHE_HOME: path.join(profile, 'cache'), XDG_STATE_HOME: path.join(profile, 'state'),
    ...(process.platform === 'win32' ? { APPDATA: path.join(profile, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(profile, 'AppData', 'Local') } : {}),
    ANTHROPIC_BASE_URL: endpoint, ANTHROPIC_AUTH_TOKEN: connection.token,
    ANTHROPIC_MODEL: connection.model, ANTHROPIC_DEFAULT_SONNET_MODEL: connection.model,
    ANTHROPIC_DEFAULT_OPUS_MODEL: connection.model, ANTHROPIC_DEFAULT_HAIKU_MODEL: connection.fastModel || connection.model,
    DISABLE_AUTOUPDATER: '1', DISABLE_UPDATES: '1',
  })
  const cli = new URL('./claude/cli.js', import.meta.url)
  process.argv[1] = fileURLToPath(cli)
  await import(cli.href)
}
launch().catch(error => { console.error(error.message); process.exitCode = 1 })
