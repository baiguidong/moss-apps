import path from 'node:path'
import { launch } from '@moss/terminal-app/launch'
import { provider } from './config.mjs'

await launch('opencode', import.meta.dirname, ({ env, root, endpoint, info, argv }) => {
  env.OPENCODE_CONFIG_CONTENT = JSON.stringify(provider(endpoint, info))
  env.OPENCODE_DISABLE_AUTOUPDATE = '1'
  env.OPENCODE_DISABLE_MODELS_FETCH = '1'
  env.OPENCODE_DISABLE_CLAUDE_CODE = '1'
  return { binary: path.join(root, 'bin', process.platform === 'win32' ? 'opencode.exe' : 'opencode'),
    args: argv }
}).catch(error => { console.error(error.message); process.exitCode = 1 })
