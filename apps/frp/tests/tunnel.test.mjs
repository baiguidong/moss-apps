import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { createWebGateway, normalizeConfig, publicUrl, renderFrpcConfig, stageMacClientBundle, validateConfiguration } from '../src/backend/tunnel.mjs'

const secrets = { webToken: '123456', frpToken: 'frp-token' }
const pair = { tlsCertPath: '/tls/cert.pem', tlsKeyPath: '/tls/key.pem' }

test('uses one HTTPS endpoint for IP and DNS with the same frps setup', () => {
  assert.equal(normalizeConfig().serverPort, 7072)
  assert.equal(normalizeConfig().accessCodeMaxAttempts, 5)
  assert.equal(normalizeConfig().accessCodeValidityMinutes, 5)
  for (const [input, host] of [['203.0.113.10', '203.0.113.10'], ['Moss.Example.Com', 'moss.example.com'], ['[2001:db8::42]', '[2001:db8::42]']]) {
    const { config } = validateConfiguration({ serverAddr: input }, secrets)
    assert.equal(publicUrl(config), `https://${host}:7073`)
    assert.throws(() => renderFrpcConfig(config, 'token'), /证书尚未就绪/)
    const toml = renderFrpcConfig({ ...config, ...pair }, 'token')
    assert.match(toml, /type = "tcp"\nremotePort = 7073/)
    assert.match(toml, /\[proxies.plugin\]\ntype = "https2http"\nlocalAddr = "127\.0\.0\.1:43128"/)
    assert.doesNotMatch(toml, /customDomains|localIP|subdomain/)
    assert.equal(publicUrl({ ...config, vhostHTTPSPort: 443 }), 'https://' + host)
  }
})

test('upgrades legacy TCP and HTTP instances to encrypted public entries', () => {
  for (const proxyType of ['tcp', undefined]) {
    const {config} = validateConfiguration({ proxyType, serverAddr: 'a.example.com', remotePort: 4040 }, secrets)
    assert.equal(config.serverPort, 7000)
    assert.equal(publicUrl(config), 'https://a.example.com:4040')
    assert.match(renderFrpcConfig({ ...config, ...pair }, 'token'), /type = "https2http"/)
  }
  const raw = { proxyType: 'http', serverAddr: 'frp.example.com', subdomain: 'moss', tlsCertPath: '/unused' }
  const {config} = validateConfiguration(raw, secrets)
  assert.equal(config.tlsCertPath, '')
  assert.equal(publicUrl(config), 'https://moss.frp.example.com:7073')
  assert.match(renderFrpcConfig({ ...config, ...pair }, 'token'), /type = "https"\ncustomDomains = \["moss.frp.example.com"\]/)
})

test('preserves existing direct TLS instances and separate HTTPS vhost control addresses', () => {
  const raw = { serverAddr: 'frp.example.com', proxyType: 'https', customDomain: 'Moss.Example.com', ...pair }
  const {config} = validateConfiguration(raw, secrets)
  assert.equal(config.serverAddr, 'moss.example.com')
  assert.equal(config.frpsAddr, 'frp.example.com')
  assert.deepEqual(normalizeConfig(config), config)
  assert.equal(publicUrl(config), 'https://moss.example.com')
  const toml = renderFrpcConfig(config, 'token')
  assert.match(toml, /serverAddr = "frp.example.com"/)
  assert.match(toml, /type = "https"\ncustomDomains = \["moss.example.com"\]/)
  assert.match(toml, /crtPath = "\/tls\/cert.pem"/)
  const direct = normalizeConfig({ proxyType: 'https-ip', serverAddr: '127.0.0.1', ...pair })
  assert.equal(direct.forwarding, 'port')
  assert.equal(direct.tlsKeyPath, '')
  assert.equal(publicUrl(direct), 'https://127.0.0.1:7073')
})

test('validates hosts, certificate pairs and ports', () => {
  for (const invalid of ['https://example.org', 'example.org:443', 'example.org/path', 'bad..test', '[::1]:7073', '127.1']) {
    assert.throws(() => validateConfiguration({ serverAddr: invalid }, secrets), /服务器地址/)
  }
  const config = { serverAddr: 'moss.example.com' }
  assert.throws(() => validateConfiguration({ ...config, tlsCertPath: '/only/cert.pem' }, secrets), /同时填写/)
  assert.throws(() => validateConfiguration({ ...config, vhostHTTPSPort: 7072 }, secrets), /分别设置/)
  assert.throws(() => validateConfiguration({ ...config, accessCodeMaxAttempts: 0 }, secrets), /重试次数/)
  assert.throws(() => validateConfiguration({ ...config, accessCodeValidityMinutes: 1441 }, secrets), /有效期/)
})

test('rewrites the temporary six digit access code for Moss Web Host', async () => {
  let received = ''
  const target = http.createServer((request, response) => {
    let body = ''
    request.on('data', chunk => { body += chunk })
    request.on('end', () => { received = body; response.writeHead(200, { 'Content-Type': 'application/json' }); response.end('{}') })
  })
  await new Promise(resolve => target.listen(43591, '127.0.0.1', resolve))
  const gateway = createWebGateway({ listenPort: 43592, targetPort: 43591, accessCode: '123456', accessCodeExpiresAt: Date.now() + 180000, internalToken: 'internal-token' })
  await gateway.start()
  const response = await fetch('http://127.0.0.1:43592/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: '123456' }) })
  assert.equal(response.status, 200)
  assert.equal(JSON.parse(received).token, 'internal-token')
  await gateway.stop()
  await new Promise(resolve => target.close(resolve))
})

test('limits access-code retries while keeping an existing Web Host session valid after expiry', async t => {
  let received = ''
  const target = http.createServer((request, response) => {
    if (request.url === '/api/login') {
      let body = ''
      request.on('data', chunk => { body += chunk })
      request.on('end', () => {
        received = body
        response.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'moss_web=session; Path=/; HttpOnly' })
        response.end('{}')
      })
      return
    }
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end('{}')
  })
  await new Promise(resolve => target.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => target.close(resolve)))
  const expiresAt = Date.now() + 500
  const gateway = createWebGateway({ listenPort: 0, targetPort: target.address().port, accessCode: '123456', accessCodeExpiresAt: expiresAt, accessCodeMaxAttempts: 2, internalToken: 'internal-token' })
  await gateway.start()
  const origin = `http://127.0.0.1:${gateway.server.address().port}`
  const login = token => fetch(origin + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) })
  assert.equal((await login('000000')).status, 401)
  assert.equal((await login('123456')).status, 200)
  assert.equal(JSON.parse(received).token, 'internal-token')
  await new Promise(resolve => setTimeout(resolve, 550))
  assert.equal((await login('123456')).status, 401)
  assert.equal((await fetch(origin + '/api/auth', { headers: { cookie: 'moss_web=session' } })).status, 200)
  await gateway.stop()

  const locked = createWebGateway({ listenPort: 0, targetPort: target.address().port, accessCode: '123456', accessCodeExpiresAt: Date.now() + 10_000, accessCodeMaxAttempts: 2, internalToken: 'internal-token' })
  await locked.start()
  const lockedOrigin = `http://127.0.0.1:${locked.server.address().port}`
  const lockedLogin = token => fetch(lockedOrigin + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) })
  assert.equal((await lockedLogin('000000')).status, 401)
  assert.equal((await lockedLogin('111111')).status, 429)
  assert.equal((await lockedLogin('123456')).status, 429)
  await locked.stop()
})

test('preserves Core HTML, security headers and session cookies on the HTTPS route', async t => {
  const html = '<html><head></head><body>Moss</body></html>'
  const cookie = 'moss_web=session; Path=/; HttpOnly; SameSite=Strict; Secure'
  const target = http.createServer((request, response) => {
    if (request.url === '/api/auth') return response.end(request.headers.cookie)
    response.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': cookie, 'Content-Security-Policy': "default-src 'self'" })
    response.end(html)
  })
  await new Promise(resolve => target.listen(0, '127.0.0.1', resolve))
  const gateway = createWebGateway({ listenPort: 0, targetPort: target.address().port })
  t.after(async () => {
    await gateway.stop()
    await new Promise(resolve => target.close(resolve))
  })
  await gateway.start()
  const localUrl = 'http://127.0.0.1:' + gateway.server.address().port
  const response = await fetch(localUrl)
  assert.equal(await response.text(), html)
  assert.equal(response.headers.get('content-security-policy'), "default-src 'self'")
  assert.equal(response.headers.get('set-cookie'), cookie)
  assert.equal(await (await fetch(localUrl + '/api/auth', { headers: { Cookie: 'moss_web=session' } })).text(), 'moss_web=session')
})

test('macOS refreshes a legacy or upgraded Web Host bundle while retaining the instance profile', { skip: process.platform !== 'darwin' }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'frp-client-test-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const contents = path.join(root, 'Moss.app', 'Contents')
  const data = path.join(root, 'instance')
  const webHome = path.join(data, 'web-home')
  const executable = path.join(contents, 'MacOS', 'Moss')
  const contentsInUse = path.join(data, 'moss-web-client.app', 'Contents')
  for (const dir of ['MacOS', 'Resources']) {
    await fs.mkdir(path.join(contents, dir), { recursive: true })
    await fs.mkdir(path.join(contentsInUse, dir), { recursive: true })
  }
  await fs.mkdir(webHome)
  await fs.writeFile(path.join(webHome, 'profile'), 'retained')
  await fs.writeFile(path.join(contentsInUse, 'MacOS', 'Moss'), 'old executable')
  await fs.writeFile(path.join(contentsInUse, 'Resources', 'package.json'), '{"version":"0.1.44"}')
  await fs.writeFile(executable, 'executable')
  const versionFile = path.join(contents, 'Info.plist')
  const archive = path.join(contents, 'Resources', 'app.asar')
  const client = { executable, args: [] }
  for (const [version, build] of [['0.1.44', 'first'], ['0.1.63', 'second'], ['0.1.63', 'same version rebuilt']]) {
    await fs.writeFile(versionFile, '<plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>' + version + '</string></dict></plist>')
    await fs.writeFile(archive, build)
    const staged = await stageMacClientBundle(client, data)
    assert.equal(staged.executable, path.join(contentsInUse, 'MacOS', 'Moss'))
    assert.equal(await fs.readFile(path.join(contentsInUse, 'Resources', 'app.asar'), 'utf8'), build)
    assert.equal(JSON.parse(await fs.readFile(path.join(contentsInUse, 'Resources', 'package.json'))).version, version)
  }
  const marker = path.join(contentsInUse, 'marker')
  await fs.writeFile(marker, 'same bundle')
  const shim = path.join(contentsInUse, 'Resources', 'package.json')
  const metadata = JSON.parse(await fs.readFile(shim, 'utf8'))
  await fs.writeFile(shim, JSON.stringify({ ...metadata, version: '0.1.63-frp.1' }))
  await stageMacClientBundle(client, data)
  assert.equal(await fs.readFile(marker, 'utf8'), 'same bundle')
  assert.equal(JSON.parse(await fs.readFile(shim, 'utf8')).version, '0.1.63-frp.1')
  assert.equal(await fs.readFile(path.join(webHome, 'profile'), 'utf8'), 'retained')
})
