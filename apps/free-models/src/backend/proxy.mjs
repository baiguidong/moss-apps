import { randomUUID } from 'node:crypto'
import { createServer, request as httpRequest } from 'node:http'

const host = '127.0.0.1'
const appOrigin = /^moss-app:\/\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const loopback = new Set([host, 'localhost', '[::1]'])
const openExternalPath = '/api/management/open-external'

export function validateAppOrigin(origin) {
  if (!appOrigin.test(origin)) throw new Error('请在 Moss Desktop 中打开此 App。')
}

function json(response, status, body) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  }).end(JSON.stringify(body))
}

async function openLogin(request, response, openExternal) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) {
    return json(response, 415, { error: '请求必须使用 application/json。' })
  }
  let url
  try {
    let body = ''
    request.setEncoding('utf8')
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      body += chunk
      if (Buffer.byteLength(body) > 8192) {
        request.resume()
        return json(response, 413, { error: '登录链接过长。' })
      }
    }
    const value = JSON.parse(body)?.url
    if (typeof value !== 'string' || value.length > 2048) throw new Error('Invalid login URL')
    url = new URL(value)
    if (url.username || url.password ||
        (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback.has(url.hostname)))) {
      throw new Error('Invalid login URL')
    }
  } catch {
    return json(response, 400, { error: '登录链接无效。' })
  }
  const opened = await openExternal(url.href).catch(() => false)
  json(response, 200, { opened })
}

export async function startProxy(port, openExternal) {
  const frames = new Map()
  const server = createServer((request, response) => {
    const authority = `${host}:${server.address().port}`
    const origin = `http://${authority}`
    const target = request.url ?? ''
    const parent = frames.get(target)
    const read = request.method === 'GET' || request.method === 'HEAD'
    const initialFrame = parent && read && request.headers['sec-fetch-dest'] === 'iframe'
    const asset = read && /^\/assets\/[\w-]+\.(?:js|css)$/.test(target)
    const api = /^\/api\/management\/[\w/-]+(?:\?.*)?$/.test(target)
    const sameOrigin = request.headers['sec-fetch-site'] === 'same-origin'
      && (!request.headers.origin || request.headers.origin === origin)
    if (request.headers.host !== authority || (!initialFrame && !(sameOrigin && (asset || api)))) {
      response.writeHead(403).end()
      return
    }
    if (target === openExternalPath) {
      if (request.method !== 'POST' || request.headers.origin !== origin) return json(response, 403, { error: '请从 App 内打开登录链接。' })
      void openLogin(request, response, openExternal)
      return
    }

    // The frame URL is private to the App view. Subsequent requests retain their
    // browser origin and pass the standalone service's own same-origin checks.
    const headers = { ...request.headers, connection: 'close' }
    if (initialFrame) {
      delete headers['sec-fetch-site']
      delete headers.referer
    }
    const upstream = httpRequest({
      hostname: host, port, method: request.method, path: initialFrame ? '/' : target, headers,
    }, result => {
      const headers = { ...result.headers }
      const policy = headers['content-security-policy']
      if (initialFrame && typeof policy === 'string') {
        headers['content-security-policy'] = policy.replace("frame-ancestors 'none'", `frame-ancestors ${parent}`)
      }
      response.writeHead(result.statusCode, headers)
      result.pipe(response)
    })
    upstream.on('error', () => {
      if (response.headersSent) response.destroy()
      else response.writeHead(502).end('本机服务暂时不可用。')
    })
    response.on('close', () => upstream.destroy())
    request.pipe(upstream)
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, host, resolve)
  })
  return {
    open(parent) {
      // Reuse the frame URL when the same view retries loading.
      for (const [frame, owner] of frames) {
        if (owner === parent) return `http://${host}:${server.address().port}${frame}#/channels`
      }
      const frame = `/${randomUUID()}`
      frames.set(frame, parent)
      if (frames.size > 128) frames.delete(frames.keys().next().value)
      return `http://${host}:${server.address().port}${frame}#/channels`
    },
    close() {
      return new Promise(resolve => {
        server.close(resolve)
        server.closeAllConnections()
      })
    },
  }
}
