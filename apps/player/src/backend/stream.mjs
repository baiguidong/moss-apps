import { createServer } from 'node:http'
import { open, realpath } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { pipeline } from 'node:stream/promises'

export function byteRange(header, size) {
  if (!header) return { start: 0, end: size - 1 }
  const match = /^bytes=(\d*)-(\d*)$/.exec(header)
  if (!match || (!match[1] && !match[2])) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1
  return start <= end ? { start, end } : null
}

export async function serveMedia(resolve,dav) {
  const prefix = '/' + randomBytes(32).toString('hex') + '/'
  const server = createServer(async (req, res) => {
    let file
    try {
      const item = req.url.startsWith(prefix) && resolve(req.url.slice(prefix.length))
      if (!item || req.headers.host !== serverAddress || !['GET', 'HEAD'].includes(req.method)) return res.writeHead(404).end()
      if (item.remote) return await dav.stream(item,req,res)
      if (await realpath(item.path) !== item.path) return res.writeHead(404).end()
      file = await open(item.path, 'r')
      const stat = await file.stat()
      if (!stat.isFile() || stat.ino !== item.ino || stat.dev !== item.dev) return res.writeHead(404).end()
      const range = byteRange(req.headers.range, stat.size)
      if (!range) return res.writeHead(416, { 'Content-Range': 'bytes */' + stat.size }).end()
      const { start, end } = range
      res.writeHead(req.headers.range ? 206 : 200, {
        'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Content-Type': item.mime,
        'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1,
        ...(req.headers.range && { 'Content-Range': 'bytes ' + start + '-' + end + '/' + stat.size })
      })
      if (req.method === 'HEAD' || !stat.size) return res.end()
      await pipeline(file.createReadStream({ start, end }), res)
    } catch {
      if (!res.headersSent) res.writeHead(404).end()
      else res.destroy()
    } finally {
      await file?.close().catch(() => {})
    }
  })
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  const serverAddress = '127.0.0.1:' + server.address().port
  return {
    base: 'http://' + serverAddress + prefix,
    close() { server.close(); server.closeAllConnections() }
  }
}
