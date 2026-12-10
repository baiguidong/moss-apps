import fs from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { execFile as execFileCallback, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { promisify } from 'node:util'
import { ensureBinary } from '@moss/engine-apps/runtime'
import frpcSpec from '../../resources/frpc.json' with { type: 'json' }
import { prepareSiteCertificate, siteFingerprint } from './certificates.mjs'
import { normalizeConfig, normalizeHost } from '../config.mjs'
export { normalizeConfig, DEFAULT_CONFIG } from '../config.mjs'

const port = value => Number.isInteger(value) && value >= 1 && value <= 65535
const boundedInteger = (value, min, max) => Number.isInteger(value) && value >= min && value <= max
const text = (value, max = 4096) => typeof value === 'string' && value.length <= max && !value.includes('\0')
const trim = value => typeof value === 'string' ? value.trim() : ''
const execFile = promisify(execFileCallback)

export function validateConfiguration(configValue, secretsValue = {}) {
  const config = normalizeConfig(configValue)
  const secrets = secretsValue && typeof secretsValue === 'object' && !Array.isArray(secretsValue) ? secretsValue : {}
  if (!text(config.clientExecutable) || !text(config.clientAppPath) || !text(config.mossHome)) throw new Error('Moss 客户端路径配置包含无效字符')
  if (trim(config.clientExecutable) && !path.isAbsolute(trim(config.clientExecutable))) throw new Error('Moss 客户端可执行文件必须是绝对路径')
  if (trim(config.clientAppPath) && !path.isAbsolute(trim(config.clientAppPath))) throw new Error('Moss 客户端 App 路径必须是绝对路径')
  if (trim(config.mossHome) && !path.isAbsolute(trim(config.mossHome))) throw new Error('MOSS_HOME 必须是绝对路径')
  config.serverAddr = normalizeHost(config.serverAddr)
  config.frpsAddr = trim(config.frpsAddr) ? normalizeHost(config.frpsAddr) : ''
  if (!port(config.serverPort) || !port(config.localPort) || !port(config.vhostHTTPSPort)) throw new Error('端口必须在 1 到 65535 之间')
  if (config.localPort === 65535) throw new Error('本地 Web 端口不能使用 65535')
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
  return { config: { ...config, clientExecutable: trim(config.clientExecutable), clientAppPath: trim(config.clientAppPath), mossHome: trim(config.mossHome) }, secrets: { webToken: secrets.webToken, frpToken: secrets.frpToken } }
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

function installedClientCandidates() {
  if (process.platform === 'darwin') return ['/Applications/Moss.app/Contents/MacOS/Moss']
  if (process.platform === 'win32') return [
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Moss', 'Moss.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Moss', 'Moss.exe'),
  ]
  return ['/opt/Moss/moss', '/opt/moss/moss', '/usr/local/bin/moss', '/usr/bin/moss']
}

export function clientExecutableHint(configured = '') {
  return trim(configured) || installedClientCandidates()[0] || ''
}

async function existingFile(file) {
  try { return (await fs.stat(file)).isFile() } catch { return false }
}

async function resolveClientLaunch(config) {
  const configured = trim(config.clientExecutable)
  const candidates = [...new Set([configured, ...installedClientCandidates()].filter(Boolean))]
  for (const candidate of candidates) if (await existingFile(candidate)) {
    const appPath = trim(config.clientAppPath)
    return { executable: candidate, args: appPath ? [appPath] : [] }
  }
  throw new Error(`找不到已安装的 Moss 客户端，请检查安装位置（${clientExecutableHint(config.clientExecutable)}）`)
}

export async function stageMacClientBundle(client, dataDir) {
  if (process.platform !== 'darwin') return client
  const match = client.executable.match(/^(.*\.app)\/Contents\/MacOS\/[^/]+$/)
  if (!match) return client
  const sourceApp = match[1]
  const resources = path.join('Contents', 'Resources')
  if (await existingFile(path.join(sourceApp, resources, 'package.json'))) return client

  const stagedApp = path.join(dataDir, 'moss-web-client.app')
  const stagedExecutable = path.join(stagedApp, 'Contents', 'MacOS', path.basename(client.executable))
  const stagedPackage = path.join(stagedApp, resources, 'package.json')
  const { stdout } = await execFile('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', path.join(sourceApp, 'Contents', 'Info.plist')])
  const version = stdout.trim()
  const archive = await fs.stat(path.join(sourceApp, resources, 'app.asar')).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return fs.stat(client.executable)
  })
  const installedClient = { path: sourceApp, version, size: archive.size, mtimeMs: archive.mtimeMs }
  const cached = await fs.readFile(stagedPackage, 'utf8').then(JSON.parse).catch(() => null)
  // A locally patched Web Host can have its own version. Refresh when the installed desktop changes.
  const previous = cached?.installedClient
  if (previous?.version !== version || previous.path !== sourceApp || previous.size !== archive.size ||
      previous.mtimeMs !== archive.mtimeMs || !(await existingFile(stagedExecutable))) {
    const temp = await fs.mkdtemp(path.join(dataDir, 'moss-web-stage-'))
    const nextApp = path.join(temp, 'moss-web-client.app')
    try {
      try {
        await execFile('/bin/cp', ['-cR', sourceApp, nextApp], { maxBuffer: 1024 * 1024 })
      } catch {
        await fs.rm(nextApp, { recursive: true, force: true })
        await execFile('/bin/cp', ['-R', sourceApp, nextApp], { maxBuffer: 1024 * 1024 })
      }
      await fs.writeFile(path.join(nextApp, resources, 'package.json'), JSON.stringify({ name: 'moss-desktop', version, installedClient }) + '\n', { mode: 0o644 })
      await fs.rm(stagedApp, { recursive: true, force: true })
      await fs.rename(nextApp, stagedApp)
    } finally { await fs.rm(temp, { recursive: true, force: true }) }
  }
  const args = client.args.map(argument => argument.startsWith(sourceApp + '/') ? stagedApp + argument.slice(sourceApp.length) : argument)
  return { executable: stagedExecutable, args }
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
        forward(JSON.stringify({ token: internalToken }))
      } catch { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: '登录请求无效。' })) }
    })
  }
  const server = http.createServer(proxy)
  server.on('upgrade', (req, clientSocket, head) => {
    const upstream = net.connect(targetPort, '127.0.0.1', () => {
      const headers = Object.entries(req.headers).map(([name, value]) => `${name}: ${Array.isArray(value) ? value.join(', ') : value}`)
      upstream.write(`${req.method} ${req.url} HTTP/${req.httpVersion}\r\n${headers.join('\r\n')}\r\n\r\n`)
      if (head.length) upstream.write(head)
      clientSocket.pipe(upstream).pipe(clientSocket)
    })
    const fail = () => { clientSocket.destroy(); upstream.destroy() }
    upstream.on('error', fail); clientSocket.on('error', fail)
  })
  return { server, start: () => listen(server, listenPort), stop: () => closeServer(server) }
}

function wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)) }

async function stopChild(child, timeoutMs = 3000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  const closed = new Promise(resolve => child.once('close', resolve))
  child.kill('SIGTERM')
  await Promise.race([closed, wait(timeoutMs)])
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  await Promise.race([closed, wait(1000)])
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

async function waitForWeb(child, url, signal, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    signal?.throwIfAborted()
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Moss Web Host 启动失败，请查看日志')
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) })
      if (response.status > 0) return
    } catch {}
    await wait(250)
  }
  throw new Error('Moss Web Host 启动超时，请检查已安装客户端路径和独立 MOSS_HOME')
}

export function createTunnelController({ backend }) {
  let context = null
  let web = null
  let frpc = null
  let gateway = null
  let accessCodeExpiresAt = null
  let startPromise = null
  let stopPromise = null
  let logBuffer = []
  let state = 'stopped'
  let error = ''
  let startedAt = null
  let configPath = ''
  let currentUrl = ''
  let certificateFingerprint = ''

  const log = (source, message) => {
    let safeMessage = String(message)
    for (const secret of [context?.secrets?.webToken, context?.secrets?.frpToken]) {
      if (secret) safeMessage = safeMessage.split(secret).join('[已隐藏]')
    }
    logBuffer = [...logBuffer, { at: new Date().toISOString(), source, message: safeMessage.slice(0, 4000) }].slice(-200)
    backend.emit('tunnel.changed', snapshot())
  }
  const setState = (next, message = '') => {
    state = next; error = message
    backend.emit('tunnel.changed', snapshot())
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
      webRunning: Boolean(web && web.exitCode === null && web.signalCode === null),
      frpcRunning: Boolean(frpc && frpc.exitCode === null && frpc.signalCode === null),
      accessCodeExpiresAt,
      configured: Boolean(trim(config.serverAddr) && secrets.webToken && secrets.frpToken),
      clientExecutableHint: clientExecutableHint(config.clientExecutable),
      mossHome: trim(config.mossHome) || (context ? path.join(context.dataDir, 'web-home') : ''),
      config,
      configuredSecrets: { webToken: Boolean(secrets.webToken), frpToken: Boolean(secrets.frpToken) },
      logs: logBuffer.slice(-80),
    }
  }
  const childEnded = (source, child, code, signal) => {
    log(source, `进程已退出（${signal || code || '未知'}）`)
    if (source === 'web' && web === child) web = null
    if (source === 'frpc' && frpc === child) frpc = null
    if (state === 'starting' || state === 'running') setState('error', `${source === 'web' ? 'Moss Web Host' : 'frpc'} 已退出`)
  }
  const attachExit = (source, child) => child.once('close', (code, signal) => childEnded(source, child, code, signal))

  async function stop() {
    if (stopPromise) return stopPromise
    stopPromise = (async () => {
      await stopChild(frpc); frpc = null
      await gateway?.stop(); gateway = null
      await stopChild(web); web = null
      startedAt = null; currentUrl = ''; certificateFingerprint = ''; accessCodeExpiresAt = null
      setState('stopped')
    })().finally(() => { stopPromise = null })
    return stopPromise
  }

  async function start(signal) {
    if (state === 'running') return snapshot()
    if (startPromise) return startPromise
    startPromise = (async () => {
      if (!context) throw new Error('App 尚未初始化')
      const { config, secrets } = validateConfiguration(context.config, context.secrets)
      if (!config.tlsCertPath) Object.assign(config, await prepareSiteCertificate(context.dataDir, config.serverAddr))
      else if (!(await existingFile(config.tlsCertPath)) || !(await existingFile(config.tlsKeyPath))) throw new Error('找不到已配置的 HTTPS 证书或私钥文件')
      const fingerprint = await siteFingerprint(config)
      const installed = await resolveClientLaunch(config)
      signal?.throwIfAborted()
      await stop()
      const client = await stageMacClientBundle(installed, context.dataDir)
      signal?.throwIfAborted()
      certificateFingerprint = fingerprint
      state = 'starting'; error = ''; logBuffer = []; currentUrl = publicUrl(config); startedAt = new Date().toISOString()
      const webHome = config.mossHome || path.join(context.dataDir, 'web-home')
      const frpDir = path.join(context.dataDir, 'frp')
      const internalPort = config.localPort + 1
      const internalToken = randomBytes(32).toString('base64url')
      accessCodeExpiresAt = null
      await fs.mkdir(frpDir, { recursive: true, mode: 0o700 })
      await fs.mkdir(webHome, { recursive: true, mode: 0o700 })
      configPath = path.join(frpDir, 'frpc.toml')
      await fs.writeFile(configPath, renderFrpcConfig(config, secrets.frpToken), { mode: 0o600 })
      await fs.chmod(configPath, 0o600)
      const webEnv = {
        ...process.env,
        MOSS_WEB_MODE: '1', MOSS_HOME: webHome, MOSS_WEB_HOST: '127.0.0.1',
        MOSS_WEB_PORT: String(internalPort), MOSS_WEB_TOKEN: internalToken,
        MOSS_WEB_TUNNEL_MODE: '1', MOSS_WEB_ORIGIN: currentUrl,
      }
      for (const name of [
        'MOSS_WEB_AUTH_SERVER', 'MOSS_WEB_OWNER_ID', 'MOSS_WEB_OWNER_ORG_ID',
        'MOSS_WEB_CONTROL_TOKEN', 'MOSS_WEB_PREVIEW_DOMAIN',
        'MOSS_ENVIRONMENT_ID', 'MOSS_ENVIRONMENT_GENERATION',
      ]) delete webEnv[name]
      log('web', `启动已安装 Moss 客户端：${client.executable}`)
      web = spawnProcess(client.executable, client.args, { cwd: path.dirname(client.executable), env: webEnv }, 'web', log)
      attachExit('web', web)
      try {
        await waitForWeb(web, `http://127.0.0.1:${internalPort}/`, signal)
        signal?.throwIfAborted()
        accessCodeExpiresAt = Date.now() + config.accessCodeValidityMinutes * 60_000
        gateway = createWebGateway({ listenPort: config.localPort, targetPort: internalPort, accessCode: secrets.webToken, accessCodeExpiresAt, accessCodeMaxAttempts: config.accessCodeMaxAttempts, internalToken })
        await gateway.start()
        const binary = await ensureBinary(frpcSpec, context.dataDir, signal)
        let proxyReady = false
        let proxyError = ''
        const frpcLog = (source, message) => {
          log(source, message)
          if (message.includes('[moss-web] start proxy success')) proxyReady = true
          if (message.includes('[moss-web] start error:')) proxyError = 'frps 未接受公网映射，请查看 frpc 日志'
        }
        frpc = spawnProcess(binary, ['-c', configPath], { cwd: frpDir, env: { ...process.env } }, 'frpc', frpcLog)
        attachExit('frpc', frpc)
        const deadline = Date.now() + 20000
        while (!proxyReady) {
          signal?.throwIfAborted()
          if (proxyError) throw new Error(proxyError)
          if (!frpc || frpc.exitCode !== null || frpc.signalCode !== null) throw new Error('frpc 已退出，请查看日志和公网服务器配置')
          if (Date.now() >= deadline) throw new Error('等待 frps 确认公网映射超时，请检查服务端口和日志')
          await wait(100)
        }
        setState('running')
        return snapshot()
      } catch (cause) {
        await stop()
        setState('error', cause instanceof Error ? cause.message : String(cause))
        throw cause
      }
    })().finally(() => { startPromise = null })
    return startPromise
  }

  return {
    initialize(nextContext) {
      context = nextContext
      if (normalizeConfig(context.config).autoStart) setImmediate(() => start().catch(cause => { setState('error', cause instanceof Error ? cause.message : String(cause)); log('app', cause instanceof Error ? cause.message : String(cause)) }))
    },
    shutdown: stop,
    status: snapshot,
    start,
    stop,
    restart: async signal => { await stop(); return start(signal) },
    logs: () => ({ logs: logBuffer.slice(-200), configPath }),
  }
}
