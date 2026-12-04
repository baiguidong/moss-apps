import { createServer } from 'node:http'

const skill = { name: '跨时区排会', uri: 'moss://clock/skills/meeting', mimeType: 'text/markdown' }
const prompt = { name: 'plan_meeting', description: '安排跨时区会议' }
const instructions = '先确认参会城市、日期和原始时间的 UTC 偏移，用 convert_time 换算当地时间，再列出每位参会者的当地日期、时间与时区。'
const zone = { type: 'string', description: 'IANA 时区，例如 Asia/Shanghai' }
const instant = { type: 'string', description: '含 Z 或 UTC 偏移的 ISO 8601 时间' }
function tool(name, description, properties, required) {
  return { name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false } }
}
const tools = [
  tool('current_time', '查询某地当前时间', { timezone: zone }, []),
  tool('convert_time', '将指定时刻换算成当地时间', { instant, timezone: zone }, ['instant', 'timezone']),
  tool('compare_zones', '比较两个时区在指定时刻的时差', { from: zone, to: zone, instant }, ['from', 'to']),
]
function offsetMinutes(date, timeZone) {
  const offset = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
    .formatToParts(date).find(part => part.type === 'timeZoneName').value
  if (offset === 'GMT') return 0
  const [, sign, hours, minutes] = /^GMT([+-])(\d{2}):(\d{2})$/.exec(offset)
  return (Number(hours) * 60 + Number(minutes)) * (sign === '+' ? 1 : -1)
}
function callTool(name, args) {
  const declaration = tools.find(item => item.name === name)
  if (!declaration) throw Error('unknown tool')
  try {
    for (const key of declaration.inputSchema.required)
      if (typeof args[key] !== 'string' || !args[key]) throw Error()
    let date = new Date()
    if (name !== 'current_time' && args.instant !== undefined) {
      if (typeof args.instant !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(args.instant)) throw Error()
      date = new Date(args.instant)
    }
    let text
    if (name === 'compare_zones') {
      const minutes = offsetMinutes(date, args.to) - offsetMinutes(date, args.from)
      text = args.to + ' 相对 ' + args.from + ' 的时差为 ' + minutes + ' 分钟'
    } else {
      const timezone = args.timezone ?? 'UTC'
      const local = new Intl.DateTimeFormat('zh-CN', { timeZone: timezone, dateStyle: 'full', timeStyle: 'long' }).format(date)
      text = local + ' (' + timezone + ') · UTC ' + date.toISOString()
    }
    return { content: [{ type: 'text', text }] }
  } catch {
    return { isError: true, content: [{ type: 'text', text: '请检查时区及时间格式，指定时刻需包含日期和 UTC 偏移。' }] }
  }
}
function handle({ method, params }) {
  switch (method) {
    case 'initialize': return { protocolVersion: '2025-03-26', capabilities: { tools: {}, prompts: {}, resources: {} }, serverInfo: { name: 'moss.clock', version: '1.2.0' } }
    case 'ping': return {}
    case 'tools/list': return { tools }
    case 'tools/call': return callTool(params?.name, params?.arguments ?? {})
    case 'prompts/list': return { prompts: [prompt] }
    case 'prompts/get':
      if (params?.name === prompt.name) return { messages: [{ role: 'user', content: { type: 'text', text: '请帮我安排跨时区会议。' + instructions } }] }
      break
    case 'resources/list': return { resources: [skill] }
    case 'resources/read':
      if (params?.uri === skill.uri) return { contents: [{ uri: skill.uri, mimeType: skill.mimeType, text: instructions }] }
      break
  }
  throw Error('unknown method or capability')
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
