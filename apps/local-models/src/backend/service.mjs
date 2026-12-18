import { spawn } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { appendFile, stat, mkdir, readFile, rename, rm, statfs, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { models } from './catalog.mjs'
import { downloadFile, fileSize, sha256 } from './download.mjs'
import { OpenSkyCore } from './opensky.mjs'

const visionUrl = 'http://127.0.0.1:38657'
const speechUrl = 'http://127.0.0.1:38658'
export const contextSizes = [8192, 16384, 32768, 65536, 131072]
export const languages = ['auto', 'zh', 'en', 'ja', 'ko', 'es', 'fr', 'de']

export class ModelService {
  constructor(dataDir, engines, { request = fetch, startProcess = spawn, catalog = models, platformRequest = null } = {}) {
    Object.assign(this, { dataDir, engines, request, startProcess, catalog, platformRequest })
    this.logFile = path.join(dataDir, 'model-service.log')
    this.logQueue = Promise.resolve()
    this.downloads = new Map()
    this.runs = new Map()
    this.errors = new Map()
    this.actions = Promise.resolve()
    this.contextSize = 8192
    this.language = 'auto'
    this.autoListen = false
    this.openSky = false
    this.selectedModels = { vision: null, speech: null }
  }

  log(event, details = {}) {
    const entry = JSON.stringify({
      time: new Date().toISOString(),
      event,
      ...details,
    }) + '\n'
    this.logQueue = this.logQueue
      .then(async () => {
        if ((await stat(this.logFile).catch(() => null))?.size >= 2_000_000) await rename(this.logFile, this.logFile + '.1')
        await appendFile(this.logFile, entry, { mode: 0o600 })
      })
      .catch(() => {})
    return this.logQueue
  }

  async initialize() {
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 })
    await this.log('initialize.start')
    const file = path.join(this.dataDir, 'connection.key')
    try {
      await writeFile(file, randomBytes(24).toString('hex'), { flag: 'wx', mode: 0o600 })
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    this.key = await readFile(file, 'utf8')
    if (!/^[a-f0-9]{48}$/.test(this.key)) {
      await this.log('initialize.error', { message: '本机连接密钥无效。' })
      throw new Error('本机连接密钥无效。')
    }
    this.speechPath = '/' + createHmac('sha256', this.key).update('whisper').digest('hex')
    const settingsFile = path.join(this.dataDir, 'settings.json')
    try {
      const settings = JSON.parse(await readFile(settingsFile, 'utf8'))
      if (contextSizes.includes(settings?.contextSize)) this.contextSize = settings.contextSize
      if (languages.includes(settings?.language)) this.language = settings.language
      if (typeof settings?.autoListen === 'boolean') this.autoListen = settings.autoListen
      this.restoreOpenSky = settings?.openSky === true
      for (const family of ['vision', 'speech']) {
        if (typeof settings?.selectedModels?.[family] === 'string') this.selectedModels[family] = settings.selectedModels[family]
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        await this.log('initialize.error', { message: '本地模型设置文件无效。' })
        throw new Error('本地模型设置文件无效。')
      }
    }
    if (this.restoreOpenSky) {
      void this.updateSettings({ openSky: true }).catch(() => {})
    }
    await this.log('initialize.ready', { contextSize: this.contextSize, language: this.language, openSky: this.openSky })
  }

  directory(model) {
    return path.join(this.dataDir, 'models', model.id)
  }

  async files(model) {
    return Promise.all(model.files.map(async item => {
      const destination = path.join(this.directory(model), item.name)
      const ready = await fileSize(destination) === item.bytes
      const bytes = ready ? item.bytes : Math.min(await fileSize(destination + '.part'), item.bytes)
      return { ...item, destination, ready, downloaded: bytes }
    }))
  }

  async status() {
    const { bavail, bsize } = await statfs(this.dataDir)
    const rows = await Promise.all(this.catalog.map(async model => {
      const files = await this.files(model)
      const run = this.runs.get(model.family)
      return {
        id: model.id, family: model.family, name: model.name,
        size: files.reduce((total, item) => total + item.bytes, 0),
        downloaded: files.reduce((total, item) => total + item.downloaded, 0),
        ready: files.every(item => item.ready),
        downloading: this.downloads.has(model.id),
        phase: run?.model === model ? run.phase : 'idle',
        error: this.errors.get(model.id) || '',
      }
    }))
    return {
      memoryBytes: os.totalmem(), freeBytes: bavail * bsize,
      contextSize: this.contextSize, contextSizes, language: this.language,
      autoListen: this.autoListen, openSky: this.openSkyStatus(), models: rows,
    }
  }

  openSkyStatus() {
    const vision = this.runs.get('vision')
    const speech = this.runs.get('speech')
    const ready = vision?.phase === 'running' && speech?.phase === 'running'
    return {
      enabled: this.openSky,
      phase: !this.openSky ? 'disabled' : ready ? 'running' : 'degraded',
      ready,
      error: this.openSky && !ready ? 'Opensky 需要同时启用视觉模型和语音模型。' : '',
      visionModel: vision?.model.id || null,
      speechModel: speech?.model.id || null,
    }
  }

  updateContextSize(value) {
    return this.updateSettings({ contextSize: value })
  }

  updateSettings(input) {
    const next = this.actions.then(async () => {
      if (this.closed) throw new Error('本地模型 App 正在关闭。')
      const contextSize = input.contextSize ?? this.contextSize
      const language = input.language ?? this.language
      if (!contextSizes.includes(contextSize)) throw new Error('请选择有效的上下文长度。')
      if (contextSize !== this.contextSize && this.runs.has('vision')) throw new Error('请先停用视觉模型，再修改上下文长度。')
      if (!languages.includes(language)) throw new Error('请选择有效的识别语言。')
      const previous = { contextSize: this.contextSize, openSky: this.openSky }
      this.contextSize = contextSize
      const autoListen = input.autoListen ?? this.autoListen
      try {
        if (input.openSky !== undefined) await this.setOpenSky(input.openSky)
        const temporary = path.join(this.dataDir, 'settings.json.next')
        await writeFile(temporary, JSON.stringify({ contextSize, language, autoListen, openSky: this.openSky, selectedModels: this.selectedModels }) + '\n', { mode: 0o600 })
        await rename(temporary, path.join(this.dataDir, 'settings.json'))
        Object.assign(this, { language, autoListen })
      } catch (error) {
        Object.assign(this, previous)
        await this.log('settings.error', { message: error.message })
        throw error
      }
      await this.log('settings.updated', {
        contextSize: this.contextSize,
        language: this.language,
        autoListen: this.autoListen,
        openSky: this.openSky,
      })
      return this.status()
    })
    this.actions = next.catch(() => {})
    return next
  }

  change(action, id) {
    const next = this.actions.then(async () => {
      if (this.closed) throw new Error('本地模型 App 正在关闭。')
      const model = this.catalog.find(item => item.id === id)
      if (!model) throw new Error('未知模型。')
      if (this.openSky && ['disable', 'remove', 'enable'].includes(action)) {
        throw new Error('请先关闭 Opensky，再单独调整模型服务。')
      }
      await this[action](model)
      return this.status()
    })
    this.actions = next.catch(() => {})
    return next
  }

  download(model) {
    if (this.downloads.has(model.id)) return
    const controller = new AbortController()
    const job = { controller }
    this.errors.delete(model.id)
    this.downloads.set(model.id, job)
    void this.log('model.download.start', { id: model.id, family: model.family })
    job.done = (async () => {
      for (const item of await this.files(model)) {
        controller.signal.throwIfAborted()
        await downloadFile(item, item.destination, { signal: controller.signal, request: this.request })
      }
      await this.log('model.download.complete', { id: model.id, family: model.family })
    })().catch(error => {
      if (!controller.signal.aborted) {
        this.errors.set(model.id, error.message)
        void this.log('model.download.error', { id: model.id, family: model.family, message: error.message })
      } else {
        void this.log('model.download.cancelled', { id: model.id, family: model.family })
      }
    }).finally(() => {
      this.downloads.delete(model.id)
    })
  }

  pause(model) {
    this.downloads.get(model.id)?.controller.abort()
    void this.log('model.download.pause', { id: model.id, family: model.family })
  }

  async remove(model) {
    if (this.runs.get(model.family)?.model === model) throw new Error('请先停用此模型。')
    const download = this.downloads.get(model.id)
    download?.controller.abort()
    await download?.done
    await rm(this.directory(model), { recursive: true, force: true })
    this.errors.delete(model.id)
    await this.log('model.removed', { id: model.id, family: model.family })
  }

  details(model) {
    if (model.family === 'vision') return {
      model: model.id, baseUrl: visionUrl, healthUrl: visionUrl + '/health',
      messagesUrl: visionUrl + '/v1/messages', chatUrl: visionUrl + '/v1/chat/completions', apiKey: this.key,
    }
    const baseUrl = speechUrl + this.speechPath
    return { model: model.id, baseUrl, healthUrl: baseUrl + '/health', inferenceUrl: baseUrl + '/inference' }
  }

  connection(id) {
    const run = [...this.runs.values()].find(item => item.model.id === id && item.phase === 'running')
    if (!run) throw new Error('模型服务尚未就绪。')
    return this.details(run.model)
  }

  async captureScreen(signal) {
    try {
      if (!this.platformRequest) throw new Error('Opensky 尚未连接 Moss 屏幕捕获能力。')
      const file = await this.platformRequest('screen.capture', {}, { signal, timeoutMs: 30_000 })
      if (!file?.path) throw new Error('Opensky 没有获得屏幕文件。')
      const thumbnail = await this.platformRequest('file.thumbnail', {
        path: file.path, width: 1440, height: 1440,
      }, { signal, timeoutMs: 30_000 })
      const data = await readFile(thumbnail?.path || file.path, { signal })
      await this.log('screen.capture.success', { bytes: data.byteLength })
      return `data:image/png;base64,${data.toString('base64')}`
    } catch (error) {
      await this.log('screen.capture.error', { reason: error.name, timeout: signal?.aborted === true })
      throw error
    }
  }

  async command(text, { signal } = {}) {
    const start = Date.now()
    await this.log('opensky.command.start')
    try {
      if (!this.openSky) throw new Error('请先开启 Opensky。')
      const vision = this.runs.get('vision')
      const speech = this.runs.get('speech')
      if (vision?.phase !== 'running' || speech?.phase !== 'running') {
        throw new Error('Opensky 需要同时启用视觉模型和语音模型。')
      }
      const core = new OpenSkyCore({
        request: this.request,
        capture: requestSignal => this.captureScreen(requestSignal),
        connection: this.details(vision.model),
      })
      const result = await core.command(text, { signal })
      await this.log('opensky.command.success', { durationMs: Date.now() - start, kind: result?.kind || 'text', steps: result?.steps?.length || 0 })
      return result
    } catch (error) {
      await this.log('opensky.command.error', { reason: error.name, timeout: signal?.aborted === true })
      throw error
    }
  }

  async enable(model) {
    const current = this.runs.get(model.family)
    if (current?.model === model && current.phase !== 'stopping') return
    if (this.downloads.has(model.id)) throw new Error('请等待模型下载和校验完成。')
    const files = await this.files(model)
    if (!files.every(item => item.ready)) throw new Error('请先下载模型。')
    if (current) await this.disable(current.model)
    this.errors.delete(model.id)
    this.selectedModels[model.family] = model.id

    const run = { model, files, phase: 'starting', controller: new AbortController() }
    this.runs.set(model.family, run)
    await this.log('model.launch.start', { id: model.id, family: model.family })
    run.done = this.launch(run).catch(async error => {
      if (!run.controller.signal.aborted) {
        this.errors.set(model.id, error.message)
        await this.log('model.launch.error', { id: model.id, family: model.family, message: error.message })
      }
      await this.kill(run)
      if (this.runs.get(model.family) === run) this.runs.delete(model.family)
    })
  }

  async waitForFamily(family, timeout = 180_000) {
    const deadline = Date.now() + timeout
    while (!this.closed && Date.now() < deadline) {
      const run = this.runs.get(family)
      if (run?.phase === 'running') return run
      if (!run) throw new Error(`${family === 'vision' ? '视觉' : '语音'}模型服务启动失败。`)
      await delay(100)
    }
    throw new Error(`${family === 'vision' ? '视觉' : '语音'}模型服务启动超时。`)
  }

  async ensureFamily(family) {
    const current = this.runs.get(family)
    if (current?.phase === 'running') return current
    if (current?.phase === 'starting') return this.waitForFamily(family)
    const candidates = []
    const catalog = this.catalog.filter(item => item.family === family)
    const preferred = catalog.find(item => item.id === this.selectedModels[family])
    for (const candidate of [preferred, ...catalog.filter(item => item !== preferred)]) {
      if (!candidate) continue
      const files = await this.files(candidate)
      if (files.every(item => item.ready)) candidates.push(candidate)
    }
    const selected = candidates[0]
    if (!selected) throw new Error(`请先下载一个${family === 'vision' ? '视觉' : '语音'}模型。`)
    await this.enable(selected)
    return this.waitForFamily(family)
  }

  async setOpenSky(enabled) {
    if (!enabled) {
      this.openSky = false
      await this.log('opensky.stopped')
      return
    }
    const existing = new Set(this.runs.keys())
    await this.log('opensky.start')
    try {
      const results = await Promise.allSettled(['speech', 'vision'].map(family => this.ensureFamily(family)))
      for (const result of results) if (result.status === 'rejected') throw result.reason
      if (this.closed || !this.openSkyStatus().ready) throw new Error('模型启动中断。')
    } catch (error) {
      for (const [family, run] of this.runs) if (!existing.has(family)) await this.disable(run.model)
      await this.log('opensky.error', { message: error.message })
      throw error
    }
    await this.log('opensky.ready')
    this.openSky = true
  }

  async launch(run) {
    const { model, files, controller } = run
    const { signal } = controller
    for (const item of files) {
      if (await sha256(item.destination, signal) !== item.sha256) {
        await rm(item.destination)
        throw new Error('模型文件校验失败，请重新下载。')
      }
    }
    signal.throwIfAborted()
    const vision = model.family === 'vision'
    const connection = this.details(model)
    const port = new URL(connection.baseUrl).port
    const program = path.join(this.engines, vision ? 'llama/llama-server' : 'whisper/whisper-server')
    const args = ['--host', '127.0.0.1', '--port', port, '--model', files[0].destination]
    run.args = args
    if (vision) args.push(
      '--mmproj', files[1].destination, '--alias', model.id, '--ctx-size', String(this.contextSize),
      '--parallel', '1', '--offline', '--no-webui', '--jinja',
    )
    else args.push('--request-path', this.speechPath)
    const child = this.startProcess(program, args, {
      cwd: path.dirname(program), stdio: 'ignore', windowsHide: true,
      env: vision ? { PATH: '/usr/bin:/bin', LLAMA_API_KEY: this.key } : { PATH: '/usr/bin:/bin' },
    })
    run.child = child
    let failure
    run.exited = new Promise(resolve => {
      child.once('error', error => { failure = error })
      child.once('close', code => {
        void this.log('model.exit', { id: model.id, code, stopped: signal.aborted })
        run.child = null
        if (!signal.aborted) {
          this.errors.set(model.id, failure?.code === 'ENOENT'
            ? 'App 包缺少本机推理程序。'
            : `模型服务已退出（${code ?? '已终止'}）。请检查可用内存和端口 ${port}。`)
        }
        if (this.runs.get(model.family) === run) this.runs.delete(model.family)
        resolve()
      })
    })

    const deadline = AbortSignal.timeout(180_000)
    const readySignal = AbortSignal.any([signal, deadline])
    while (!readySignal.aborted && run.child) {
      const health = vision ? connection.baseUrl + '/v1/models' : connection.healthUrl
      const response = await this.request(health, {
        redirect: 'error',
        headers: vision ? { Authorization: 'Bearer ' + this.key } : {},
        signal: AbortSignal.any([readySignal, AbortSignal.timeout(1500)]),
      }).catch(() => null)
      const body = response?.ok ? await response.json().catch(() => null) : null
      if (run.child && !readySignal.aborted && (vision
        ? body?.data?.some(modelInfo => modelInfo.id === model.id) && await this.healthy(connection.healthUrl, readySignal)
        : body?.status === 'ok')) {
        if (!run.child || readySignal.aborted) return
        run.phase = 'running'
        await this.log('model.launch.ready', { id: model.id, family: model.family, port })
        return
      }
      await delay(300, undefined, { signal: readySignal }).catch(() => {})
    }
    if (deadline.aborted && run.child) throw new Error('模型启动超时。请检查可用内存并重试。')
  }

  async healthy(url, signal) {
    const response = await this.request(url, {
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]),
    }).catch(() => null)
    return response?.ok && (await response.json().catch(() => null))?.status === 'ok'
  }

  async kill(run) {
    if (!run.child) return
    run.child.kill('SIGTERM')
    const force = setTimeout(() => run.child?.kill('SIGKILL'), 2000)
    try { await run.exited }
    finally { clearTimeout(force) }
  }

  async disable(model) {
    const run = this.runs.get(model.family)
    if (run?.model !== model) return
    run.phase = 'stopping'
    run.controller.abort()
    await this.kill(run)
    await run.done
    if (this.runs.get(model.family) === run) this.runs.delete(model.family)
    await this.log('model.stopped', { id: model.id, family: model.family })
  }

  close() {
    if (this.closing) return this.closing
    this.closed = true
    for (const run of this.runs.values()) run.controller.abort()
    this.closing = this.actions.then(async () => {
      const downloads = [...this.downloads.values()]
      for (const job of downloads) job.controller.abort()
      await Promise.all([
        ...downloads.map(job => job.done),
        ...[...this.runs.values()].map(run => this.disable(run.model)),
      ])
      await this.log('service.closed')
    })
    return this.closing
  }
}
