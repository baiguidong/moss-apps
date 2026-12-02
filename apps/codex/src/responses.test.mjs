import test from 'node:test'
import assert from 'node:assert/strict'
import { messagesRequest } from './responses.mjs'
test('maps a Codex tool call and its result back to a Messages conversation', () => {
  const body = messagesRequest({ input: [
    { role: 'developer', content: 'instructions' }, { role: 'user', content: 'question' },
    { type: 'function_call', call_id: 'a', name: 'ls', arguments: '{}' },
    { type: 'function_call_output', call_id: 'a', output: 'file' },
  ] }, 'local')
  assert.equal(body.model, 'local')
  assert.equal(body.system, 'instructions')
  assert.deepEqual(body.messages[1].content, [{ type: 'tool_use', id: 'a', name: 'ls', input: {} }])
  assert.deepEqual(body.messages[2].content, [{ type: 'tool_result', tool_use_id: 'a', content: 'file' }])
})
