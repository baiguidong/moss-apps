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

test('developer additional_tools carries declarations without message content', () => {
  const body = messagesRequest({ input: [
    { type: 'additional_tools', role: 'developer', tools: [{ type: 'namespace', name: 'functions',
      tools: [{ type: 'function', name: 'read', parameters: { type: 'object' } }] }] },
    { role: 'user', content: 'hello' },
    { type: 'function_call', namespace: 'functions', name: 'read', call_id: 'a', arguments: '{}' },
  ] }, 'local')
  assert.equal(body.system, '')
  assert.equal(body.messages.length, 2)
  assert.equal(body.tools.length, 1)
  assert.equal(body.messages[1].content[0].name, body.tools[0].name)
  assert.match(body.tools[0].name, /read$/)
})
