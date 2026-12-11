import assert from 'node:assert/strict'
import test from 'node:test'
import { openDesktopGame } from '../src/open-game.mjs'

test('large games retain their bytes across host transfers and reuse the preview path', async () => {
  const bytes = Buffer.from('<!doctype html>' + '糖果'.repeat(110000))
  const url = 'data:text/html;base64,' + bytes.toString('base64')
  const storage = new Map()
  const previews = []
  const chunks = []
  const client = {
    storage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    host: { async request(protocol, method, input) {
      if (method === 'preview') {
        assert.equal(protocol, 'moss.local-files/v1')
        previews.push(input.path)
        if (input.path === 'removed.html') throw Object.assign(new Error(), { code: 'APP_NOT_FOUND' })
        return { opened: true }
      }
      assert.equal(protocol, 'moss.platform/v1')
      assert.equal(method, 'file.materialize')
      assert.equal(input.offset, chunks.reduce((size, chunk) => size + chunk.length, 0))
      assert.ok(input.dataBase64.length <= 512 * 1024)
      chunks.push(Buffer.from(input.dataBase64, 'base64'))
      return input.complete ? { path: 'ready.html' } : { complete: false }
    } },
  }
  const game = { id: 'demo', digest: '1' }
  storage.set('game-demo-1', 'removed.html')
  await openDesktopGame(client, game, url)
  assert.ok(chunks.length > 1)
  assert.deepEqual(Buffer.concat(chunks), bytes)
  await openDesktopGame(client, game, 'unused')
  assert.deepEqual(previews, ['removed.html', 'ready.html', 'ready.html'])
})
