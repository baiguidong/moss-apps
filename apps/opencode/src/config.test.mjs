import test from 'node:test'
import assert from 'node:assert/strict'
import { provider } from './config.mjs'
test('uses the broker for both the main and small model', () => {
  const config = provider('http://127.0.0.1:12345', { model: 'local-model', token: 'session-token' })
  assert.equal(config.model, 'moss/local-model')
  assert.equal(config.small_model, config.model)
  assert.deepEqual(config.provider.moss.options, { baseURL: 'http://127.0.0.1:12345/v1', apiKey: 'session-token' })
})
