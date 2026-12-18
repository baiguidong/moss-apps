import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import test from 'node:test'
import { startProxy, validateAppOrigin } from '../src/backend/proxy.mjs'

test('allows the owning App frame and preserves the management API origin', async t => {
  const requests = []
  const upstream = createServer((request, response) => {
    requests.push({ url: request.url, headers: request.headers })
    response.writeHead(200, {
      'content-security-policy': "default-src 'self'; frame-ancestors 'none'; form-action 'self'",
    }).end('standalone')
  })
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => upstream.close(resolve)))
  const proxy = await startProxy(upstream.address().port)
  t.after(() => proxy.close())

  const parent = 'moss-app://' + randomUUID()
  validateAppOrigin(parent)
  assert.throws(() => validateAppOrigin('https://example.com'))
  const url = new URL(proxy.open(parent))
  assert.equal(url.hash, '#/channels')
  assert.equal(proxy.open(parent), url.href)

  const load = await fetch(url, { headers: { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'cross-site' } })
  assert.equal(await load.text(), 'standalone')
  assert.equal(load.headers.get('content-security-policy'),
    `default-src 'self'; frame-ancestors ${parent}; form-action 'self'`)
  assert.equal(requests[0].url, '/')

  const api = new URL('/api/management/summary', url)
  const sameOrigin = { 'sec-fetch-site': 'same-origin', origin: url.origin }
  assert.equal((await fetch(api, { headers: sameOrigin })).status, 200)
  assert.equal(requests[1].headers.origin, url.origin)
  assert.equal(requests[1].headers.host, url.host)
  assert.equal((await fetch(api, { headers: { origin: 'https://example.com' } })).status, 403)
  assert.equal((await fetch(url)).status, 403)
  assert.equal((await fetch(new URL('/v1/models', url), { headers: sameOrigin })).status, 403)
  assert.equal(requests.length, 2)
})

test('opens provider login links from the console and rejects cross-origin requests', async t => {
  const opened = []
  const proxy = await startProxy(1, async url => {
    opened.push(url)
    return true
  })
  t.after(() => proxy.close())
  const url = new URL('/api/management/open-external', proxy.open('moss-app://' + randomUUID()))
  const post = (loginUrl, origin = url.origin) => fetch(url, {
    method: 'POST',
    headers: { origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
    body: JSON.stringify({ url: loginUrl }),
  })

  const login = 'https://www.workbuddy.ai/login'
  assert.deepEqual(await (await post(login)).json(), { opened: true })
  assert.equal((await post(login, 'https://example.com')).status, 403)
  assert.equal((await post('file:///tmp/login')).status, 400)
  assert.equal((await post('http://www.workbuddy.ai/login')).status, 400)
  assert.deepEqual(opened, [login])
})
