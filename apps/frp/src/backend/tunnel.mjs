import fs from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { ensureBinary } from '@moss/engine-apps/runtime'
import frpcSpec from '../../resources/frpc.json' with { type: 'json' }
import { prepareSiteCertificate, siteFingerprint } from './certificates.mjs'
import { normalizeConfig, normalizeHost } from '../config.mjs'
export { normalizeConfig, DEFAULT_CONFIG } from '../config.mjs'

const port = value => Number.isInteger(value) && value >= 1 && value <= 65535
const boundedInteger = (value, min, max) => Number.isInteger(value) && value >= min && value <= max
const text = (value, max = 4096) => typeof value === 'string' && value.length <= max && !value.includes('\0')
const trim = value => typeof value === 'string' ? value.trim() : ''

export function validateConfiguration(configValue, secretsValue = {}) {
  const config = normalizeConfig(configValue)
  const secrets = secretsValue && typeof secretsValue === 'object' && !Array.isArray(secretsValue) ? secretsValue : {}
  config.serverAddr = normalizeHost(config.serverAddr)
  config.frpsAddr = trim(config.frpsAddr) ? normalizeHost(config.frpsAddr) : ''
  if (!port(config.serverPort) || !port(config.localPort) || !port(config.vhostHTTPSPort)) throw new Error('端口必须在 1 到 65535 之间')
  if (!['port', 'vhost'].includes(config.forwarding)) throw new Error('请检查 frps 端口配置')
  if (config.forwarding === 'port' && config.vhostHTTPSPort === config.serverPort) throw new Error('frps 服务端口与 HTTPS 公网端口需要分别设置')
  if (!text(config.tlsCertPath) || !text(config.tlsKeyPath)) throw new Error('HTTPS 证书路径包含无效字符')
  config.tlsCertPath = config.tlsCertPath.trim()
  config.tlsKeyPath = config.tlsKeyPath.trim()
  if ((config.tlsCertPath || config.tlsKeyPath) && (!path.isAbsolute(config.tlsCertPath) || !path.isAbsolute(config.tlsKeyPath))) {
    throw new Error('使用已有证书时，请同时填写证书链和私钥的绝对路径')
  }
  if (typeof config.autoStart !== 'boolean') throw new Error('自动启动配置无效')
  if (!boundedInteger(config.accessCodeMaxAttempts, 1, 100)) throw new Error('访问码最大重试次数必须在 1 到 100 次之间')
  if (!boundedInteger(config.accessCodeValidityMinutes, 1, 1440)) throw new Error('访问码有效期必须在 1 到 1440 分钟之间')
  const webToken = trim(secrets.webToken)
  if (!/^\d{6}$/.test(webToken) && webToken.length < 24) throw new Error('Moss Web 访问码必须是 6 位数字')
  if (!text(secrets.frpToken) || !trim(secrets.frpToken)) throw new Error('请填写 frps 认证密钥')
  return { config, secrets: { webToken: secrets.webToken, frpToken: secrets.frpToken } }
}

const tomlString = value => JSON.stringify(String(value))

export function renderFrpcConfig(configValue, frpToken) {
  const config = normalizeConfig(configValue)
  if (!config.tlsCertPath || !config.tlsKeyPath) throw new Error('HTTPS 证书尚未就绪')
  const vhost = config.forwarding === 'vhost'
  return [
    `serverAddr = ${tomlString(config.frpsAddr || config.serverAddr)}`,
    `serverPort = ${config.serverPort}`,
    '', '[transport.tls]', 'enable = true',
    '', '[auth]', 'method = "token"', `token = ${tomlString(frpToken)}`,
    '', '[[proxies]]', 'name = "moss-web"',
    `type = "${vhost ? 'https' : 'tcp'}"`,
    vhost ? `customDomains = [${tomlString(config.serverAddr)}]` : `remotePort = ${config.vhostHTTPSPort}`,
    '', '[proxies.plugin]', 'type = "https2http"',
    `localAddr = "127.0.0.1:${config.localPort}"`,
    `crtPath = ${tomlString(config.tlsCertPath)}`,
    `keyPath = ${tomlString(config.tlsKeyPath)}`, '',
  ].join('\n')
}

export function publicUrl(configValue) {
  const config = normalizeConfig(configValue)
  const site = normalizeHost(config.serverAddr)
  const host = net.isIPv6(site) ? `[${site}]` : site
  return `https://${host}${config.vhostHTTPSPort === 443 ? '' : ':' + config.vhostHTTPSPort}`
}

async function existingFile(file) {
  try { return (await fs.stat(file)).isFile() } catch { return false }
}

function appendLines(buffer, chunk) {
  const lines = `${buffer}${chunk}`.split(/\r?\n/)
  return { lines: lines.slice(0, -1), rest: lines.at(-1) || '' }
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    const onError = error => { server.off('listening', onListening); reject(error) }
    const onListening = () => { server.off('error', onError); resolve() }
    server.once('error', onError); server.once('listening', onListening); server.listen(port, '127.0.0.1')
  })
}

function closeServer(server) {
  if (!server || !server.listening) return Promise.resolve()
  return new Promise(resolve => { server.close(() => resolve()); server.closeAllConnections?.() })
}

export function createWebGateway({ listenPort, targetPort, accessCode, accessCodeExpiresAt, accessCodeMaxAttempts = 5, internalToken }) {
  let failedAttempts = 0
  const proxy = (req, res) => {
    const isLogin = req.method === 'POST' && new URL(req.url || '/', 'http://local').pathname === '/api/login'
    const forward = body => {
      const headers = { ...req.headers, host: req.headers.host || `127.0.0.1:${listenPort}` }
      if (body !== undefined) {
        headers['content-length'] = Buffer.byteLength(body)
        delete headers['transfer-encoding']
      }
      const upstream = http.request({ hostname: '127.0.0.1', port: targetPort, method: req.method, path: req.url, headers }, response => {
        res.writeHead(response.statusCode || 502, response.headers)
        response.pipe(res)
      })
      upstream.on('error', error => { if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: error.message })) })
      if (body !== undefined) upstream.end(body); else req.pipe(upstream)
    }
    if (!isLogin) return forward()
    let body = ''
    req.setEncoding('utf8')
    req.on('data', chunk => { body += chunk; if (body.length > 16 * 1024) req.destroy() })
    req.on('end', () => {
      try {
        const input = JSON.parse(body || '{}')
        const expired = accessCodeExpiresAt && Date.now() >= accessCodeExpiresAt
        if (expired) {
          res.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          res.end(JSON.stringify({ error: '访问码已过期，请在 App 中重新启动穿透。' }))
          return
        }
        if (failedAttempts >= accessCodeMaxAttempts) {
          res.writeHead(429, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          res.end(JSON.stringify({ error: '访问码尝试次数已用尽，请在 App 中重新启动穿透。' }))
          return
        }
        if (input?.token !== accessCode) {
          failedAttempts += 1
          const exhausted = failedAttempts >= accessCodeMaxAttempts
          res.writeHead(exhausted ? 429 : 401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          res.end(JSON.stringify({ error: exhausted ? '访问码尝试次数已用尽，请在 App 中重新启动穿透。' : '访问码不正确。' }))
          return
        }
        // The gateway exchanges the shared code for the per-start Web Host token.
        forward(JSON.stringify({ token: internalToken, mobile: input.mobile === true }))
      } catch { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: '登录请求无效。' })) }
    })
  }
  const sockets = new Set()
  const server = http.createServer(proxy)
  server.on('connection', socket => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  server.on('upgrade', (req, clientSocket, head) => {
    const upstream = net.connect(targetPort, '127.0.0.1', () => {
      const headers = Object.entries(req.headers).map(([name, value]) => `${name}: ${Array.isArray(value) ? value.join(', ') : value}`)
      upstream.write(`${req.method} ${req.url} HTTP/${req.httpVersion}\r\n${headers.join('\r\n')}\r\n\r\n`)
      if (head.length) upstream.write(head)
      clientSocket.pipe(upstream).pipe(clientSocket)
    })
    const fail = () => { clientSocket.destroy(); upstream.destroy() }
    upstream.on('error', fail); clientSocket.on('error', fail)
    clientSocket.once('close', () => upstream.destroy())
    upstream.once('close', () => clientSocket.destroy())
  })
  return { server, start: () => listen(server, listenPort), stop: () => {
    const closing = closeServer(server)
    for (const socket of sockets) socket.destroy()
    return closing
  } }
}

function wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)) }

async function stopChild(child, timeoutMs = 3000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  const closed = new Promise(resolve => child.once('close', resolve))
  child.kill('SIGTERM')
  const timeout = ms => new Promise(resolve => setTimeout(resolve, ms).unref())
  await Promise.race([closed, timeout(timeoutMs)])
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  await Promise.race([closed, timeout(1000)])
}

function spawnProcess(command, args, options, source, log) {
  const child = spawn(command, args, { ...options, shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
  let stdoutBuffer = '', stderrBuffer = ''
  const consume = (current, chunk) => {
    const parsed = appendLines(current, String(chunk))
    for (const line of parsed.lines) if (line.trim()) log(source, line.trim())
    return parsed.rest
  }
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
  child.stdout.on('data', chunk => { stdoutBuffer = consume(stdoutBuffer, chunk) })
  child.stderr.on('data', chunk => { stderrBuffer = consume(stderrBuffer, chunk) })
  child.stdout.on('end', () => { if (stdoutBuffer.trim()) log(source, stdoutBuffer.trim()) })
  child.stderr.on('end', () => { if (stderrBuffer.trim()) log(source, stderrBuffer.trim()) })
  child.on('error', error => log(source, `进程错误：${error.message}`))
  return child
}

export function createTunnelController({ backend, getBinary = ensureBinary, launch = spawnProcess }) {
  let context = null
  let webHost = null
  let frpc = null
  let gateway = null
  let accessCodeExpiresAt = null
  let starting = null
  let transition = Promise.resolve()
  let closed = false
  let automatic
  function serialize(operation) {
    const task = transition.then(operation)
    transition = task.catch(() => {})
    return task
  }
  let logBuffer = []
  let state = 'stopped'
  let error = ''
  let startedAt = null
  let configPath = ''
  let currentUrl = ''
  let certificateFingerprint = ''

  const requestHost = (method, input = {}, signal) => {
    if (!context?.host?.request) throw new Error('当前 Moss 不支持动态 Web Host，请更新 Moss 后重试。')
    return context.host.request('moss.tunnel/v1', method, input, {
      signal,
      timeoutMs: method === 'web.start' ? 30_000 : 10_000,
    })
  }

  const log = (source, message) => {
    let safeMessage = String(message)
    for (const secret of [context?.secrets?.webToken, context?.secrets?.frpToken]) {
      if (secret) safeMessage = safeMessage.split(secret).join('[已隐藏]')
    }
    logBuffer = [...logBuffer, { at: new Date().toISOString(), source, message: safeMessage.slice(0, 4000) }].slice(-200)
    if (!closed) backend.emit('tunnel.changed', snapshot())
  }
  const setState = (next, message = '') => {
    state = next; error = message
    if (!closed) backend.emit('tunnel.changed', snapshot())
  }
  const snapshot = () => {
    const config = normalizeConfig(context?.config)
    const secrets = context?.secrets || {}
    return {
      state,
      error: error || null,
      startedAt,
      publicUrl: state === 'running' ? currentUrl : '',
      certificateFingerprint: state === 'running' ? certificateFingerprint : '',
      localUrl: `http://127.0.0.1:${config.localPort}`,
      webRunning: webHost?.state === 'running',
      frpcRunning: Boolean(frpc && frpc.exitCode === null && frpc.signalCode === null),
      accessCodeExpiresAt,
      configured: Boolean(trim(config.serverAddr) && secrets.webToken && secrets.frpToken),
      config,
      configuredSecrets: { webToken: Boolean(secrets.webToken), frpToken: Boolean(secrets.frpToken) },
      logs: logBuffer.slice(-80),
    }
  }
  async function cleanup() {
    const child = frpc
    frpc = null
    const current = gateway
    gateway = null
    const host = webHost
    webHost = null
    await Promise.all([
      stopChild(child), current?.stop(),
      host && !closed ? requestHost('web.stop', { hostId: host.hostId }) : null,
    ])
    if (configPath) await fs.rm(configPath, { force: true })
    startedAt = null; currentUrl = ''; certificateFingerprint = ''; accessCodeExpiresAt = null
  }

  function stop() {
    clearImmediate(automatic)
    starting?.abort()
    return serialize(async () => {
      try { await cleanup(); setState('stopped') }
      catch (cause) { setState('error', cause.message); throw cause }
    })
  }

  function start(externalSignal) {
    if (starting) return starting.task
    const controller = new AbortController()
    const signal = externalSignal ? AbortSignal.any([controller.signal, externalSignal]) : controller.signal
    starting = controller
    const connect = async () => {
      if (closed) throw new Error('App 已关闭')
      signal.throwIfAborted()
      if (state === 'running') return snapshot()
      await cleanup()
      setState('starting')
      if (!context) throw new Error('App 尚未初始化')
      const { config, secrets } = validateConfiguration(context.config, context.secrets)
      if (!config.tlsCertPath) Object.assign(config, await prepareSiteCertificate(context.dataDir, config.serverAddr))
      else if (!(await existingFile(config.tlsCertPath)) || !(await existingFile(config.tlsKeyPath))) throw new Error('找不到已配置的 HTTPS 证书或私钥文件')
      const fingerprint = await siteFingerprint(config)
      signal?.throwIfAborted()
      certificateFingerprint = fingerprint
      state = 'starting'; error = ''; logBuffer = []; currentUrl = publicUrl(config); startedAt = new Date().toISOString()
      const frpDir = path.join(context.dataDir, 'frp')
      accessCodeExpiresAt = null
      await fs.mkdir(frpDir, { recursive: true, mode: 0o700 })
      configPath = path.join(frpDir, 'frpc.toml')
      await fs.writeFile(configPath, renderFrpcConfig(config, secrets.frpToken), { mode: 0o600 })
      await fs.chmod(configPath, 0o600)
      const binary = await getBinary(frpcSpec, context.dataDir, signal)
      signal.throwIfAborted()
      webHost = await requestHost('web.start', { origin: currentUrl })
      signal?.throwIfAborted()
      accessCodeExpiresAt = Date.now() + config.accessCodeValidityMinutes * 60_000
      gateway = createWebGateway({ listenPort: config.localPort, targetPort: webHost.port, accessCode: secrets.webToken, accessCodeExpiresAt, accessCodeMaxAttempts: config.accessCodeMaxAttempts, internalToken: webHost.token })
      await gateway.start()
      let proxyReady = false
      let proxyError = ''
      const frpcLog = (source, message) => {
        log(source, message)
        if (message.includes('[moss-web] start proxy success')) proxyReady = true
        if (message.includes('[moss-web] start error:')) proxyError = 'frps 未接受公网映射，请查看 frpc 日志'
      }
      signal.throwIfAborted()
      frpc = launch(binary, ['-c', configPath], { cwd: frpDir, env: { ...process.env } }, 'frpc', frpcLog)
      const child = frpc
      child.once('close', (code, reason) => {
        if (frpc !== child) return
        proxyError = 'frpc 已退出'
        log('frpc', `进程已退出（${reason || code || '未知'}）`)
        void serialize(async () => {
          if (frpc !== child) return
          await cleanup()
          setState('error', proxyError)
        }).catch(cause => setState('error', cause.message))
      })
      const deadline = Date.now() + 20000
      while (!proxyReady) {
        signal?.throwIfAborted()
        if (proxyError) throw new Error(proxyError)
        if (!frpc || frpc.exitCode !== null || frpc.signalCode !== null) throw new Error('frpc 已退出，请查看日志和公网服务器配置')
        if (Date.now() >= deadline) throw new Error('等待 frps 确认公网映射超时，请检查服务端口和日志')
        await wait(100)
      }
      signal.throwIfAborted()
      if (proxyError) throw new Error(proxyError)
      log('web', `已连接当前 Moss Web Host：${webHost.port}`)
      setState('running')
      return snapshot()
    }
    controller.task = serialize(async () => {
      try { return await connect() }
      catch (cause) {
        try { await cleanup() }
        finally { setState('error', cause.message || String(cause)) }
        throw cause
      } finally { if (starting === controller) starting = null }
    })
    return controller.task
  }

  return {
    initialize(nextContext) {
      context = nextContext
      context.host?.on?.('moss.tunnel/v1', 'web.changed', next => {
        if (next.hostId !== webHost?.hostId || next.state !== 'stopping') return
        void stop().catch(cause => log('web', cause.message))
      })
      if (normalizeConfig(context.config).autoStart) automatic = setImmediate(() => start().catch(cause => { setState('error', cause instanceof Error ? cause.message : String(cause)); log('app', cause instanceof Error ? cause.message : String(cause)) }))
    },
    shutdown() { closed = true; return stop() },
    status: snapshot,
    start,
    stop,
    restart: async signal => { await stop(); return start(signal) },
    logs: () => ({ logs: logBuffer.slice(-200), configPath }),
  }
}
