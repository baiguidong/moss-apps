import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'

test('launcher passes the current connection and arguments to the CLI in an isolated profile', async t => {
  const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'moss-claude-app-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  await fs.mkdir(path.join(root, 'claude'))
  await fs.copyFile(new URL('./launcher.mjs', import.meta.url), path.join(root, 'launcher.mjs'))
  await fs.writeFile(path.join(root, 'claude/cli.js'), `console.log(JSON.stringify({
    args: process.argv.slice(2), model: process.env.ANTHROPIC_MODEL, token: process.env.ANTHROPIC_AUTH_TOKEN,
    key: process.env.ANTHROPIC_API_KEY, ticket: process.env.MOSS_CLAUDE_TICKET,
    home: process.env.HOME, config: process.env.CLAUDE_CONFIG_DIR, cwd: process.cwd()
  }))`)
  const server = http.createServer((req, res) => {
    assert.equal(req.url, '/connection')
    assert.equal(req.headers.authorization, 'Bearer local-ticket')
    res.end(JSON.stringify({ model: 'my-model', token: 'local-inference' }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const data = path.join(root, 'app data')
  const { stdout } = await promisify(execFile)(process.execPath, [path.join(root, 'launcher.mjs'), '--resume', 'test'], {
    cwd: root, env: { ...process.env, MOSS_CLAUDE_DATA: data, MOSS_CLAUDE_TICKET: 'local-ticket',
      MOSS_CLAUDE_ENDPOINT: 'http://127.0.0.1:' + server.address().port, ANTHROPIC_API_KEY: 'personal' },
  })
  assert.deepEqual(JSON.parse(stdout), { args: ['--resume', 'test'], model: 'my-model', token: 'local-inference',
    home: path.join(data, 'home'), config: path.join(data, 'config'), cwd: await fs.realpath(root) })
})
