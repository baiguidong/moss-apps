import { createServer } from 'node:http'

const tool = { name: 'current_time', description: '查询 IANA 时区的当前时间',
  inputSchema: { type: 'object', properties: { timezone: { type: 'string', description: '例如 Asia/Shanghai，默认 UTC' } }, additionalProperties: false } }
function handle({ method, params }) {
  switch (method) {
    case 'initialize': return { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'moss.clock', version: '1.1.0' } }
    case 'ping': return {}
    case 'tools/list': return { tools: [tool] }
    case 'tools/call':
      if (params?.name !== tool.name) break
      try {
        const timezone = params.arguments?.timezone || 'UTC'
        const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'full', timeStyle: 'long', timeZone: timezone }).format(new Date())
        return { content: [{ type: 'text', text: date + ' (' + timezone + ') · UTC ' + new Date().toISOString() }] }
      } catch {
        return { isError: true, content: [{ type: 'text', text: '时区无效，请输入 IANA 时区名称。' }] }
      }
  }
  throw new Error('Unsupported method or tool')
}
createServer(async (req, res) => {
  if (req.url === '/healthz' && req.method === 'GET') return res.writeHead(200).end('ok')
  if (req.url !== '/mcp' || req.method !== 'POST') return res.writeHead(404).end()
  let rpc
  try {
    const parts = []
    let size = 0
    for await (const part of req) {
      if ((size += part.length) > 131072) return res.writeHead(413).end()
      parts.push(part)
    }
    rpc = JSON.parse(Buffer.concat(parts))
    if (rpc.id == null) return res.writeHead(202).end()
    const result = handle(rpc)
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result }))
  } catch {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: rpc?.id ?? null, error: { code: -32601, message: 'Invalid request or unknown method' } }))
  }
}).listen(8080, '0.0.0.0')
