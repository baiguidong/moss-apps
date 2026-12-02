import http from 'node:http'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import Anthropic from '@anthropic-ai/sdk'

function parts(content) {
  if (typeof content === 'string') return [{ type: 'text', text: content }]
  if (!Array.isArray(content)) throw new Error('消息缺少有效的 content 字段')
  return content.map(part => {
    if (part.type === 'input_image') {
      const data = /^data:([^;]+);base64,(.+)$/s.exec(part.image_url)
      return { type: 'image', source: data ? { type: 'base64', media_type: data[1], data: data[2] } : { type: 'url', url: part.image_url } }
    }
    if (typeof part.text !== 'string') throw new Error('不支持的输入内容 ' + part.type)
    return { type: 'text', text: part.text }
  })
}

function wireName(name, namespace) {
  if (!namespace) return name
  return 'ns_' + createHash('sha256').update(JSON.stringify([namespace, name])).digest('hex').slice(0, 12) + '_' + name.slice(0, 44)
}

function toolDeclarations(input) {
  const declarations = new Map()
  function add(tools, namespace) {
    for (const tool of tools || []) {
      if (tool.type === 'namespace') add(tool.tools, tool.name)
      else if (tool.type === 'function' || tool.type === 'custom') {
        declarations.set(wireName(tool.name, namespace), { ...tool, namespace })
      }
    }
  }
  if (Array.isArray(input.input)) {
    for (const item of input.input) if (item.type === 'additional_tools') add(item.tools)
  }
  add(input.tools)
  return declarations
}

export function messagesRequest(input, model, declarations = toolDeclarations(input)) {
  const system = input.instructions ? [input.instructions] : []
  const messages = []
  function append(role, blocks) {
    if (!blocks.length) return
    if (messages.at(-1)?.role === role) messages.at(-1).content.push(...blocks)
    else messages.push({ role, content: blocks })
  }
  for (const item of typeof input.input === 'string' ? [{ role: 'user', content: input.input }] : input.input) {
    if (item.type === 'additional_tools') continue
    if (item.role === 'developer' || item.role === 'system') system.push(...parts(item.content).map(part => part.text))
    else if (item.role) append(item.role, parts(item.content))
    else if (item.type === 'function_call' || item.type === 'custom_tool_call') {
      const args = item.type === 'function_call' ? JSON.parse(item.arguments) : { input: item.input }
      append('assistant', [{ type: 'tool_use', id: item.call_id, name: wireName(item.name, item.namespace), input: args }])
    } else if (item.type === 'function_call_output' || item.type === 'custom_tool_call_output') {
      append('user', [{ type: 'tool_result', tool_use_id: item.call_id, content: typeof item.output === 'string' ? item.output : parts(item.output) }])
    } else if (item.type !== 'reasoning') throw new Error('不支持的会话内容 ' + item.type)
  }
  const tools = [...declarations].map(([name, tool]) => ({
    name, description: tool.description || tool.name,
    input_schema: tool.parameters || { type: 'object', properties: { input: { type: 'string' } }, required: ['input'] },
  }))
  return { model, system: system.join('\n\n'), messages, max_tokens: input.max_output_tokens || 8192, ...(tools.length ? { tools } : {}) }
}

async function respond(client, model, input, res, signal) {
  const declarations = toolDeclarations(input)
  const payload = messagesRequest(input, model, declarations)
  const stream = await client.messages.create({ ...payload, stream: true }, { signal })
  const response = { id: 'resp_' + randomUUID(), object: 'response', model, status: 'in_progress', output: [] }
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
  let sequence = 0
  const send = (type, fields) => res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, sequence_number: sequence++, ...fields }) + '\n\n')
  send('response.created', { response })
  const blocks = new Map()
  let inputTokens = 0, outputTokens = 0
  for await (const event of stream) {
    if (event.type === 'message_start') inputTokens = event.message.usage.input_tokens
    if (event.type === 'message_delta') outputTokens = event.usage.output_tokens
    if (event.type === 'content_block_start') {
      const block = event.content_block
      let item
      if (block.type === 'text') item = { id: 'msg_' + randomUUID(), type: 'message', role: 'assistant', content: [] }
      if (block.type === 'tool_use') {
        const tool = declarations.get(block.name)
        const custom = tool?.type === 'custom'
        item = { id: 'tool_' + randomUUID(), type: custom ? 'custom_tool_call' : 'function_call',
          call_id: block.id, name: tool?.name || block.name, ...(tool?.namespace ? { namespace: tool.namespace } : {}), ...(custom ? { input: '' } : { arguments: '' }) }
      }
      if (!item) continue
      const index = response.output.push(item) - 1
      blocks.set(event.index, { item, index, text: '' })
      send('response.output_item.added', { output_index: index, item })
      if (item.type === 'message') {
        item.content.push({ type: 'output_text', text: '', annotations: [] })
        send('response.content_part.added', { item_id: item.id, output_index: index, content_index: 0, part: item.content[0] })
      }
    }
    const block = blocks.get(event.index)
    if (!block) continue
    const { item, index: output_index } = block
    const fields = { item_id: item.id, output_index }
    if (event.type === 'content_block_delta') {
      const delta = event.delta.text ?? event.delta.partial_json
      if (typeof delta !== 'string') continue
      block.text += delta
      if (item.type === 'message') send('response.output_text.delta', { ...fields, content_index: 0, delta })
      if (item.type === 'function_call') send('response.function_call_arguments.delta', { ...fields, delta })
    } else if (event.type === 'content_block_stop') {
      if (item.type === 'message') {
        item.content[0].text = block.text
        send('response.output_text.done', { ...fields, content_index: 0, text: block.text })
        send('response.content_part.done', { ...fields, content_index: 0, part: item.content[0] })
      } else if (item.type === 'custom_tool_call') item.input = JSON.parse(block.text || '{}').input || ''
      else {
        item.arguments = block.text || '{}'
        send('response.function_call_arguments.done', { ...fields, arguments: item.arguments })
      }
      item.status = 'completed'
      send('response.output_item.done', { output_index, item })
    }
  }
  response.status = 'completed'
  response.usage = { input_tokens: inputTokens, output_tokens: outputTokens, total_tokens: inputTokens + outputTokens }
  send('response.completed', { response })
  res.end()
}

export async function startResponsesAdapter(endpoint, { model, token: upstreamToken }) {
  const client = new Anthropic({ baseURL: endpoint, authToken: upstreamToken, apiKey: null, maxRetries: 0 })
  const token = randomBytes(32).toString('hex')
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/responses') return res.writeHead(404).end()
    if (req.headers.origin || req.headers.authorization !== 'Bearer ' + token) return res.writeHead(403).end()
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    try {
      const buffers = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 64 * 1024 ** 2) return res.writeHead(413).end()
        buffers.push(chunk)
      }
      await respond(client, model, JSON.parse(Buffer.concat(buffers)), res, controller.signal)
    } catch (error) {
      if (res.destroyed) return
      if (res.headersSent) return res.destroy()
      res.writeHead(error.status || 400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: error.message } }))
    }
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return { token, url: 'http://127.0.0.1:' + server.address().port, close() { server.close(); server.closeAllConnections() } }
}
