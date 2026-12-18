import assert from 'node:assert/strict'
import test from 'node:test'
import { OpenSkyCore } from '../src/backend/opensky.mjs'

const connection = { model: 'qwen3-vl-2b-instruct', chatUrl: 'http://127.0.0.1:38657/v1/chat/completions', apiKey: 'local-key' }

test('Opensky local shortcut validates without taking a screenshot', async () => {
  let captures = 0
  const core = new OpenSkyCore({ connection, capture: async () => { captures++; return 'data:image/png;base64,AA==' } })
  const result = await core.command('scroll down')
  assert.equal(result.kind, 'plan')
  assert.equal(result.local, true)
  assert.deepEqual(result.steps, [{ action: 'scroll', dy: 600 }])
  assert.equal(captures, 0)
})

test('Opensky visual requests use the local Qwen tool contract', async () => {
  const requests = []
  const core = new OpenSkyCore({
    connection,
    capture: async () => 'data:image/png;base64,AA==',
    request: async (url, options) => {
      requests.push({ url, options })
      return Response.json({ choices: [{ message: { tool_calls: [{ function: {
        name: 'desktop', arguments: JSON.stringify({ steps: [{ action: 'click', x: 300, y: 400, effect: 'none' }] }),
      } }] } }] })
    },
  })
  const result = await core.command('click the settings button')
  assert.equal(result.kind, 'plan')
  assert.equal(result.local, false)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, connection.chatUrl)
  const body = JSON.parse(requests[0].options.body)
  assert.equal(body.model, connection.model)
  assert.equal(body.messages[1].content[1].image_url.url, 'data:image/png;base64,AA==')
  assert.equal(body.tools[0].function.name, 'desktop')
  assert.deepEqual(result.steps, [{ action: 'click', x: 300, y: 400, effect: 'none' }])
})

test('Opensky marks sensitive validated actions for confirmation', async () => {
  const core = new OpenSkyCore({ connection, capture: async () => 'data:image/png;base64,AA==', request: async () => Response.json({ choices: [{ message: { tool_calls: [{ function: {
    name: 'desktop', arguments: JSON.stringify({ steps: [{ action: 'click', x: 300, y: 400, effect: 'delete' }] }),
  } }] } }] }) })
  const result = await core.command('delete the selected item')
  assert.equal(result.kind, 'plan')
  assert.deepEqual(result.costs, ['delete'])
  assert.match(result.text, /需要确认/)
})
