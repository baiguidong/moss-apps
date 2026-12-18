import { createIcons, createElement, AudioLines, Cpu, MonitorCog, Mic, Plug, ShieldCheck, RefreshCw, Trash2, Pause, Download, Play, Square, Copy } from 'lucide'
createIcons({ icons: { AudioLines, Cpu, MonitorCog, Mic, Plug, ShieldCheck, RefreshCw } })
import { createAppClient } from '@moss/app-sdk/ui'

const client = window.mossApp && createAppClient(window.mossApp)
const byId = id => document.getElementById(id)
const contextSelect = byId('context-size')
const languageSelect = byId('voice-language')
const autoListenToggle = byId('auto-listen')
const openSkyToggle = byId('opensky-toggle')
const nativePermissions = byId('native-permissions')
const speechService = byId('speech-service')
const visionService = byId('vision-service')
const microphone = byId('microphone')
const transcript = byId('transcript')
const panel = byId('connection')
const feedback = byId('feedback')
const nativeStatusText = byId('native-status')
const confirmation = byId('action-confirmation')
const confirmationText = byId('action-confirmation-text')
const confirmAction = byId('confirm-action')
const cancelAction = byId('cancel-action')
const rows = new Map()
let updating = false
let refreshing = false
let revision = 0
let connectionId
let connectionRequest = 0
let latestStatus
let voiceCapture
let autoListenStarted = false
let openSkyUpdating = false
let nativeStatus
let pendingPlan

const label = (tag, value, className) => {
  const element = document.createElement(tag)
  if (className) element.className = className
  element.textContent = value
  return element
}

function button(title, onClick) {
  const element = label('button', title)
  element.type = 'button'
  element.addEventListener('click', onClick)
  return element
}

async function invoke(action, input = {}, options = {}) {
  if (!client) throw new Error('请在 Moss 中打开本地模型 App。')
  return client.actions.invoke(action, input, options)
}

async function hostRequest(method, input = {}, options = {}) {
  if (!client) throw new Error('请在 Moss 中打开本地模型 App。')
  return client.host.request('moss.host/v1', method, input, options)
}

const resultText = byId('result')
const volume = byId('volume')
const events = []
let checking = false
let saving = false
let micPending = false
let nativeRevision = 0
let operation = ''
let operationStarted
let feedbackTimer

function trace(stage, state, start = performance.now()) {
  const durationMs = Math.round(performance.now() - start)
  events.unshift(new Date().toLocaleTimeString() + '  ' + stage + '  ' + state + (durationMs ? '  ' + durationMs + ' ms' : ''))
  events.length = Math.min(50, events.length)
  byId('events').textContent = events.join('\n')
  void invoke('diagnostics.record', { stage, state, durationMs }).catch(() => {})
}

function show(element, message, kind = '') {
  element.textContent = message
  element.dataset.kind = kind
}
function say(message, kind = 'success') {
  clearTimeout(feedbackTimer)
  show(feedback, message, kind)
  if (kind === 'success') feedbackTimer = setTimeout(() => show(feedback, ''), 4000)
}
function report(error) {
  say(error?.message || String(error), 'error')
}

function redraw() {
  if (latestStatus) render(latestStatus)
}

async function save(input) {
  saving = true
  revision++
  try {
    const status = await invoke('settings.update', input, { timeoutMs: 210_000 })
    revision++
    render(status)
  } finally {
    saving = false
    redraw()
  }
}

function permissionStatus() {
  const p = nativeStatus?.permissions
  const ok = p?.accessibility && p.screenRecording && p.hostIdentity
  if (checking) show(nativeStatusText, '检查中，首次使用请在 Moss 确认授权…')
  else if (ok) show(nativeStatusText, '辅助功能已授权 · 屏幕录制已授权', 'success')
  else if (!nativeStatus) show(nativeStatusText, '读取权限中…')
  else show(nativeStatusText, nativeStatus.error || '桌面权限未就绪', 'warning')
  nativePermissions.disabled = checking || openSkyUpdating
  byId('check-label').textContent = checking ? '检查中…' : '检查桌面权限'
  return ok
}

async function checkPermissions(openSettings) {
  const start = performance.now()
  nativeRevision++
  checking = true
  permissionStatus()
  redraw()
  trace('桌面权限', '开始')
  try {
    nativeStatus = await hostRequest('native.settings', { operation: 'check' }, { timeoutMs: 45_000 })
    const p = nativeStatus.permissions
    if (!p?.hostIdentity) throw new Error(nativeStatus.error || '无法验证 Moss 宿主身份。')
    if (!p.accessibility || !p.screenRecording) {
      if (openSettings) await hostRequest('native.settings', { operation: 'open-settings', permission: !p.accessibility ? 'accessibility' : 'screen' })
      throw new Error(nativeStatus.error || '请在系统设置中允许辅助功能和屏幕录制。')
    }
    trace('桌面权限', '完成', start)
    if (openSettings) say('权限检查通过 · ' + new Date().toLocaleTimeString())
  } catch (error) {
    nativeStatus = { phase: 'error', error: error.message }
    trace('桌面权限', '失败', start)
    throw error
  } finally {
    checking = false
    permissionStatus()
    redraw()
  }
}

async function updateOpenSky() {
  if (openSkyUpdating) return
  const enabled = openSkyToggle.checked
  const start = performance.now()
  const stage = enabled ? '开启 Opensky' : '关闭 Opensky'
  const missing = ['speech', 'vision'].find(f => !latestStatus.models.some(m => m.family === f && m.ready && !m.downloading))
  if (enabled && missing) return needDownload(missing)
  openSkyUpdating = true
  operationStarted = performance.now()
  operation = enabled ? '正在检查桌面权限…' : '正在关闭 Opensky…'
  say('')
  redraw()
  let rollback = false
  try {
    if (enabled) {
      await checkPermissions(false)
      rollback = !nativeStatus.enabled
      nativeStatus = await hostRequest('native.settings', { operation: 'enable', enabled }, { timeoutMs: 15_000 })
      if (nativeStatus.phase !== 'ready') throw new Error(nativeStatus.error || '桌面控制未就绪。')
      operation = '正在准备 Whisper 和 Qwen'
    } else {
      await stopMicrophone()
      nativeStatus = await hostRequest('native.settings', { operation: 'enable', enabled }, { timeoutMs: 15_000 })
    }
    redraw()
    await save({ openSky: enabled, autoListen: enabled })
    trace(stage, '完成', start)
    say(enabled ? 'Opensky 已启用。' : 'Opensky 已关闭，模型服务保持运行。')
  } catch (error) {
    if (rollback) await hostRequest('native.settings', { operation: 'enable', enabled: false }).catch(report)
    trace(stage, '失败', start)
    report(error)
  } finally {
    operation = ''
    openSkyUpdating = false
    redraw()
    void refreshNative()
  }
}

function needDownload(family) {
  redraw()
  select(family)
  byId(family).scrollIntoView({ block: 'nearest' })
  report('请先下载一个 ' + (family === 'speech' ? 'Whisper 语音' : 'Qwen 视觉') + '模型。')
}

function hideConfirmation() {
  pendingPlan = null
  confirmation.hidden = true
}

async function executePlan(steps, confirmed) {
  const start = performance.now()
  trace('桌面动作', '开始')
  show(resultText, '正在执行桌面动作…')
  hideConfirmation()
  try {
    const result = await hostRequest('native.invoke', {
      action: 'opensky_control', input: { steps, confirmed },
    }, { timeoutMs: 120_000 })
    show(resultText, result?.content?.find(item => item.type === 'text')?.text || '已完成桌面动作。', 'success')
    trace('桌面动作', '完成', start)
  } catch (error) {
    show(resultText, '桌面动作执行失败：' + error.message, 'error')
    trace('桌面动作', '失败', start)
  }
}

function requestPlanConfirmation(result) {
  pendingPlan = result
  show(resultText, '等待确认', 'warning')
  confirmationText.textContent = result.text + ' ' + result.steps.map(step => [step.action, step.text].filter(Boolean).join(' ')).join(' → ')
  confirmation.hidden = false
  confirmation.scrollIntoView({ block: 'nearest' })
}

function toggleService(family, enabled) {
  const model = serviceModel(family)
  if (!model?.ready) return needDownload(family)
  void run(enabled ? 'enable' : 'disable', model.id)
}

function wav(parts) {
  const pcm = parts instanceof Int16Array ? parts : new Int16Array(parts.length * 320)
  if (pcm !== parts) parts.forEach((part, i) => pcm.set(part, i * 320))
  const data = new ArrayBuffer(44 + pcm.length * 2)
  const view = new DataView(data)
  const text = (offset, value) => [...value].forEach((character, index) => view.setUint8(offset + index, character.charCodeAt(0)))
  text(0, 'RIFF'); view.setUint32(4, data.byteLength - 8, true); text(8, 'WAVE')
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, 16000, true); view.setUint32(28, 32000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  text(36, 'data'); view.setUint32(40, pcm.length * 2, true)
  pcm.forEach((sample, index) => view.setInt16(44 + index * 2, sample, true))
  return new Blob([data], { type: 'audio/wav' })
}

async function transcribe(connection, audio, signal) {
  const form = new FormData()
  form.append('file', wav(audio), 'command.wav')
  form.append('response_format', 'json')
  form.append('language', latestStatus?.language || 'auto')
  const timeout = AbortSignal.timeout(15_000)
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  let response
  try {
    response = await fetch(connection.inferenceUrl, { method: 'POST', body: form, signal: requestSignal })
  } catch (error) {
    if (timeout.aborted && !signal?.aborted) throw new Error('Whisper 转写超时，请检查语音模型服务是否正常。')
    throw error
  }
  if (!response.ok) throw new Error('Whisper 转写失败，请检查模型服务。')
  const result = await response.json()
  return typeof result.text === 'string'
    ? result.text.trim().replace(/[.!?。]+$/u, '').trim()
    : ''
}

class Speech {
  constructor(connection) {
    this.connection = connection
    this.parts = []
    this.loudBlocks = 0
    this.quietBlocks = 0
    this.controller = new AbortController()
  }

  push(data) {
    if (this.busy || pendingPlan || confirmAction.disabled || openSkyUpdating) return
    const block = new Int16Array(data)
    let power = 0
    for (const sample of block) power += sample * sample
    const level = Math.sqrt(power / block.length)
    volume.value = Math.max(volume.value * .8, Math.min(1, level / 4000))
    const loud = level > 320
    this.parts.push(block)
    if (!this.active) {
      if (this.parts.length > 16) this.parts.shift()
      this.loudBlocks = loud ? this.loudBlocks + 1 : 0
      if (this.loudBlocks >= 4) {
        this.active = true
        show(transcript, '正在听…')
        show(resultText, '等待转写')
      }
      return
    }
    this.quietBlocks = loud ? 0 : this.quietBlocks + 1
    if (this.quietBlocks < 30 && this.parts.length < 1500) return
    const audio = this.parts
    this.parts = []
    this.active = false
    this.loudBlocks = this.quietBlocks = volume.value = 0
    this.busy = true
    void this.submit(audio).finally(() => { this.busy = false })
  }

  async submit(audio) {
    const { signal } = this.controller
    const control = latestStatus.openSky.enabled
    let start = performance.now()
    let stage = '语音转写'
    trace(stage, '开始')
    show(transcript, 'Whisper 转写中…')
    try {
      const text = await transcribe(this.connection, audio, signal)
      signal.throwIfAborted()
      if (!text) throw new Error('未识别到有效语音，请再说一次。')
      show(transcript, text)
      trace(stage, '完成', start)
      if (!control || !latestStatus.openSky.enabled) return show(resultText, '仅转写')
      stage = '指令解析'
      start = performance.now()
      trace(stage, '开始')
      show(resultText, 'Opensky 正在处理…')
      const result = await invoke('opensky.command', { text }, { timeoutMs: 90_000, signal })
      signal.throwIfAborted()
      if (!latestStatus.openSky.enabled) return
      trace(stage, '完成', start)
      if (result.kind === 'plan' && result.steps?.length) {
        if (result.costs?.length) requestPlanConfirmation(result)
        else await executePlan(result.steps, false)
      } else show(resultText, result.text || '已完成', 'success')
    } catch (error) {
      trace(stage, signal.aborted ? '取消' : '失败', start)
      if (signal.aborted) return
      if (stage === '语音转写') {
        show(transcript, '转写失败：' + error.message, 'error')
        show(resultText, '未执行')
      } else show(resultText, 'Opensky 指令解析失败：' + error.message, 'error')
    }
  }
}

async function stopMicrophone() {
  const capture = voiceCapture
  voiceCapture = null
  clearTimeout(capture?.audioTimer)
  capture?.speech?.controller.abort()
  if (capture?.speech?.active || transcript.textContent === 'Whisper 转写中…') show(transcript, '已停止录音')
  if (pendingPlan || resultText.textContent === '等待转写' || resultText.textContent === 'Opensky 正在处理…') show(resultText, '已取消')
  hideConfirmation()
  volume.hidden = true
  volume.value = 0
  if (capture) trace('麦克风', '取消')
  capture?.source?.disconnect()
  capture?.processor?.disconnect()
  capture?.silent?.disconnect()
  capture?.stream?.getTracks().forEach(track => track.stop())
  if (capture?.context) await capture.context.close().catch(() => {})
  byId('mic-label').textContent = '开启麦克风'
  microphone.classList.add('primary')
  redraw()
}

async function startMicrophone() {
  const speechModel = latestStatus?.models.find(model => model.family === 'speech' && model.phase === 'running')
  if (!speechModel) throw new Error('请先下载并启用一个 Whisper 模型。')
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前 Moss 页面没有麦克风权限。')
  const connection = await invoke('connection.get', { id: speechModel.id })
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
  const AudioContextClass = window.AudioContext || window.webkitAudioContext
  if (!AudioContextClass) {
    stream.getTracks().forEach(track => track.stop())
    throw new Error('当前系统不支持本地麦克风采集。')
  }
  const context = new AudioContextClass({ sampleRate: 16000 })
  const source = context.createMediaStreamSource(stream)
  try {
    await context.audioWorklet.addModule('audio.js')
  } catch (error) {
    stream.getTracks().forEach(track => track.stop())
    await context.close().catch(() => {})
    throw new Error(`本地麦克风初始化失败：${error instanceof Error ? error.message : String(error)}`)
  }
  const processor = new AudioWorkletNode(context, 'pcm')
  const silent = context.createGain()
  silent.gain.value = 0
  const speech = new Speech(connection)
  const capture = { context, source, processor, silent, stream, speech }
  voiceCapture = capture
  let lastBlock = performance.now()
  const audioFailed = () => {
    if (voiceCapture === capture) {
      void stopMicrophone()
      report('麦克风没有继续提供音频，请检查系统权限和输入设备。')
    }
  }
  const checkAudio = () => {
    if (voiceCapture !== capture) return
    if (performance.now() - lastBlock >= 5000) return audioFailed()
    capture.audioTimer = setTimeout(checkAudio, 1000)
  }
  capture.audioTimer = setTimeout(checkAudio, 1000)
  const track = stream.getAudioTracks()[0]
  if (!track || track.readyState === 'ended') return audioFailed()
  track.onended = audioFailed
  processor.onprocessorerror = audioFailed
  processor.port.onmessage = ({ data }) => {
    if (voiceCapture !== capture) return
    if (!(data instanceof ArrayBuffer) || data.byteLength !== 640) return audioFailed()
    lastBlock = performance.now()
    speech.push(data)
  }
  source.connect(processor); processor.connect(silent); silent.connect(context.destination)
  await context.resume()
  byId('mic-label').textContent = '关闭麦克风'
  microphone.classList.remove('primary')
  volume.hidden = false
  trace('麦克风', '完成')
}

async function listen() {
  if (micPending) return
  micPending = true
  redraw()
  trace('麦克风', '开始')
  try {
    await startMicrophone()
  } catch (error) {
    await stopMicrophone()
    trace('麦克风', '失败')
    report('麦克风启动失败：' + error.message)
  } finally {
    micPending = false
    redraw()
  }
}

microphone.addEventListener('click', () => {
  if (voiceCapture) void stopMicrophone()
  else void listen()
})

function size(bytes) {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.round(bytes / 1e6)} MB`
}

function dismissConnection() {
  connectionRequest++
  connectionId = null
  panel.hidden = true
  byId('connection-content').replaceChildren()
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const field = document.createElement('textarea')
    field.value = text
    document.body.append(field)
    field.select()
    const copied = document.execCommand('copy')
    field.remove()
    if (!copied) throw new Error('无法自动复制，请选中后手动复制。')
  }
  say('已复制。')
}

function field(name, value) {
  const row = label('div', '', 'connection-row')
  row.append(label('span', name), label('code', value),
    toolButton('复制' + name, Copy, () => void copy(value).catch(report)))
  return row
}

async function connection(id) {
  const request = ++connectionRequest
  const value = await invoke('connection.get', { id })
  if (request !== connectionRequest) return
  connectionId = id
  const content = byId('connection-content')
  content.replaceChildren(field('模型名称', value.model), field('本机地址', value.baseUrl))
  if (value.messagesUrl) {
    content.append(field('API Key', value.apiKey), field('Messages API', value.messagesUrl), field('Chat API', value.chatUrl))
  } else {
    const example = [
      `curl -fsS '${value.inferenceUrl}'`,
      '  -F "file=@command.wav;type=audio/wav"',
      '  -F response_format=json -F language=auto',
    ].join(' \\\n')
    content.append(field('健康检查', value.healthUrl), field('转写 API', value.inferenceUrl),
      label('pre', example), button('复制调用示例', () => void copy(example).catch(report)))
  }
  panel.hidden = false
  panel.scrollIntoView({ block: 'nearest' })
}

function icon(control, title, glyph) {
  if (control.title !== title) {
    control.title = title
    control.setAttribute('aria-label', title)
    control.classList.add('icon')
    control.replaceChildren(createElement(glyph))
  }
  return control
}

function toolButton(title, glyph, click) {
  return icon(button('', click), title, glyph)
}

async function run(action, id) {
  if (updating) return
  updating = true
  revision++
  redraw()
  say('')
  try {
    render(await invoke('models.' + action, { id }))
  } catch (error) { report(error) }
  finally { updating = false; revision++; redraw() }
}

function createRow(model) {
  const { id, name, family } = model
  const outer = label('article', '', 'model')
  const info = label('div', '')
  const meta = label('p', '', 'model-meta')
  const progress = label('progress', '', 'progress')
  progress.setAttribute('aria-label', name + '下载进度')
  info.append(label('h2', name), meta, progress)
  const actions = label('div', '', 'actions')
  const download = button('下载', () => void run(download.dataset.action, id))
  const enable = button('启用', () => void run(enable.dataset.action, id))
  const remove = button('删除', () => {
    if (window.confirm(`删除 ${name} 的本地文件？`)) void run('remove', id)
  })
  icon(remove, '删除 ' + name, Trash2).classList.add('danger')
  actions.append(download, enable, remove)
  outer.append(info, actions)
  byId(family).append(outer)
  const row = { meta, progress, download, enable, remove }
  rows.set(id, row)
  return row
}

const states = { starting: '正在启动', running: '已启用', stopping: '正在停用' }

function serviceModel(family) {
  const models = latestStatus.models.filter(item => item.family === family)
  return models.find(m => m.phase !== 'idle') || models.find(m => m.ready && !m.downloading) || models.find(m => m.downloading)
}

function render(status) {
  latestStatus = status
  const { openSky } = status
  const locked = openSkyUpdating || openSky.enabled
  byId('resources').textContent = '内存 ' + size(status.memoryBytes) + ' · 可用空间 ' + size(status.freeBytes)
  if (!openSkyUpdating) openSkyToggle.checked = openSky.enabled
  openSkyToggle.disabled = openSkyUpdating || saving || updating || checking
  const ok = permissionStatus()
  const ready = openSky.ready && nativeStatus?.phase === 'ready' && ok
  byId('opensky-state').textContent = openSkyUpdating ? (openSkyToggle.checked ? '启动中' : '关闭中')
    : openSky.enabled ? (ready ? '已启用' : '未就绪') : '已关闭'
  const missing = ['speech', 'vision'].filter(f => !serviceModel(f)?.ready)
  const hint = missing.length ? '待下载 · ' + missing.map(f => f === 'speech' ? 'Whisper' : 'Qwen').join('、') : '独立服务模式'
  const progress = operation && operation + ' · ' + Math.floor((performance.now() - operationStarted) / 1000) + ' 秒'
  show(byId('opensky-status'), progress || (!openSky.enabled ? hint : !ready ? openSky.error || '桌面控制未就绪'
    : voiceCapture ? '语音控制已就绪' : '模型已就绪，麦克风未开启'), openSky.enabled && !ready ? 'warning' : '')
  for (const family of ['speech', 'vision']) {
    const model = serviceModel(family)
    const control = byId(family + '-service')
    const api = byId(family + '-api')
    const running = model?.phase === 'running'
    control.checked = running || model?.phase === 'starting'
    control.disabled = locked || updating || model?.phase === 'stopping'
    control.title = locked ? '由 Opensky 管理' : ''
    byId(family + '-state').textContent = states[model?.phase] || (model?.downloading ? '下载中' : '已关闭')
    byId(family + '-name').textContent = model?.name || '未下载模型'
    api.hidden = !running
    api.onclick = () => void connection(model.id).catch(report)
  }
  const options = status.contextSizes
  if (!contextSelect.options.length) contextSelect.replaceChildren(...options.map(v => new Option(v / 1024 + 'K tokens', v)))
  contextSelect.value = String(status.contextSize)
  contextSelect.disabled = saving || openSkyUpdating || visionService.checked || updating
  contextSelect.title = visionService.checked ? '请先关闭视觉服务' : ''
  languageSelect.value = status.language
  autoListenToggle.checked = status.autoListen
  languageSelect.disabled = autoListenToggle.disabled = saving || openSkyUpdating || updating
  const speechRunning = serviceModel('speech')?.phase === 'running'
  if (!speechRunning || !status.autoListen) autoListenStarted = false
  microphone.disabled = micPending || openSkyUpdating || (!speechRunning && !voiceCapture)
  byId('mic-state').textContent = micPending ? '正在连接…' : voiceCapture ? '监听中' : speechRunning ? '麦克风已关闭' : '语音服务未启动'
  if (!speechRunning && voiceCapture) void stopMicrophone()
  if (speechRunning && status.autoListen && !autoListenStarted && !voiceCapture && !openSkyUpdating && !micPending) {
    autoListenStarted = true
    void listen()
  }
  for (const model of status.models) {
    const row = rows.get(model.id) || createRow(model)
    const { phase, downloaded, size: bytes, ready, downloading } = model
    const parts = [size(bytes), states[phase] || (ready ? '已下载' : '未下载')]
    if (!ready && downloaded) parts.push(`${size(downloaded)} 已下载`)
    if (model.error) parts.push(model.error)
    if (model.id === serviceModel(model.family)?.id && model.error && phase === 'idle') show(byId(model.family + '-name'), model.error, 'error')
    if (downloading) parts[1] = downloaded === bytes ? '正在校验' : '下载中 ' + Math.floor(downloaded / bytes * 100) + '%'
    show(row.meta, parts.join(' · '), model.error ? 'error' : phase === 'running' ? 'success' : '')
    row.progress.hidden = !downloading
    row.progress.max = bytes
    row.progress.value = downloaded
    row.download.hidden = ready && !downloading
    row.download.disabled = updating
    row.download.classList.toggle('primary', !downloading)
    row.download.dataset.action = downloading ? 'pause' : 'download'
    const downloadText = downloading ? '暂停' : downloaded ? '继续下载' : '下载'
    icon(row.download, downloadText + ' ' + model.name, downloading ? Pause : Download)
    row.enable.hidden = !ready || locked
    row.enable.disabled = updating || downloading || phase === 'stopping'
    row.enable.classList.toggle('primary', phase === 'idle')
    row.enable.dataset.action = phase === 'idle' ? 'enable' : 'disable'
    icon(row.enable, (phase === 'idle' ? '启动 ' : '停止 ') + model.name, phase === 'idle' ? Play : Square)
    row.remove.disabled = updating
    row.remove.hidden = locked || phase !== 'idle' || downloading || (!ready && !downloaded)
    if (model.id === connectionId && phase !== 'running') dismissConnection()
  }
}

function select(family) {
  byId('context-label').hidden = family !== 'vision'
  dismissConnection()
  for (const id of ['vision', 'speech']) {
    byId(id).hidden = id !== family
    byId(id + '-tab').setAttribute('aria-selected', String(id === family))
  }
}

for (const id of ['vision', 'speech']) {
  byId(id + '-tab').addEventListener('click', () => select(id))
}
byId('close-connection').addEventListener('click', dismissConnection)
confirmAction.addEventListener('click', () => {
  if (!pendingPlan) return
  confirmAction.disabled = true
  void executePlan(pendingPlan.steps, true).finally(() => { confirmAction.disabled = false })
})
cancelAction.addEventListener('click', () => { hideConfirmation(); show(resultText, '已取消桌面动作') })
contextSelect.addEventListener('change', () => void save({ contextSize: Number(contextSelect.value) }).catch(report))
languageSelect.addEventListener('change', () => void save({ language: languageSelect.value }).catch(report))
autoListenToggle.addEventListener('change', () => void save({ autoListen: autoListenToggle.checked }).catch(report))
openSkyToggle.addEventListener('change', () => void updateOpenSky())
nativePermissions.addEventListener('click', () => void checkPermissions(true).catch(report))
speechService.addEventListener('change', () => toggleService('speech', speechService.checked))
visionService.addEventListener('change', () => toggleService('vision', visionService.checked))

async function refreshNative() {
  if (checking || openSkyUpdating) return
  const expected = ++nativeRevision
  const value = await hostRequest('native.settings', { operation: 'status' }, { timeoutMs: 6000 })
    .catch(error => ({ phase: 'error', error: error.message }))
  if (expected === nativeRevision) {
    nativeStatus = value
    permissionStatus()
    redraw()
  }
}
async function refresh() {
  if (updating || refreshing || saving && !openSkyUpdating) return
  refreshing = true
  const expected = revision
  try {
    const status = await invoke('status.get')
    if (expected === revision) render(status)
  } catch (error) {
    if (expected === revision) report(error)
  } finally { refreshing = false }
}
void refresh()
if (client) {
  void refreshNative()
  window.addEventListener('focus', refreshNative)
  window.setInterval(refresh, 1000)
}
