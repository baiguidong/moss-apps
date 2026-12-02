import fs from 'node:fs/promises'
import path from 'node:path'
import { launch } from '@moss/terminal-app/launch'
import { startResponsesAdapter } from './responses.mjs'

await launch('codex', import.meta.dirname, async ({ env, data, root, endpoint, info, argv }) => {
  const [triple] = await fs.readdir(path.join(root, 'vendor'))
  const vendor = path.join(root, 'vendor', triple)
  const binary = path.join(vendor, 'bin', process.platform === 'win32' ? 'codex.exe' : 'codex')
  env.CODEX_HOME = path.join(data, 'config')
  await fs.mkdir(env.CODEX_HOME, { recursive: true, mode: 0o700 })
  const pathKey = Object.keys(env).find(key => key.toUpperCase() === 'PATH') || 'PATH'
  env[pathKey] = path.join(vendor, 'codex-path') + path.delimiter + (env[pathKey] || '')
  const adapter = info.custom ? null : await startResponsesAdapter(endpoint, info)
  env.MOSS_CODEX_SESSION_TOKEN = adapter?.token || info.token
  const options = {
    model: info.model, model_provider: 'moss',
    'model_providers.moss.name': 'Moss', 'model_providers.moss.wire_api': 'responses',
    'model_providers.moss.base_url': (adapter?.url || endpoint) + '/v1',
    'model_providers.moss.env_key': 'MOSS_CODEX_SESSION_TOKEN',
    'check_for_update_on_startup': false,
  }
  if (!info.custom) options.web_search = 'disabled'
  const args = Object.entries(options).flatMap(([key, value]) => ['-c', key + '=' + JSON.stringify(value)])
  return { binary, args: [...args, ...argv], close: adapter?.close }
}).catch(error => { console.error(error.message); process.exitCode = 1 })
