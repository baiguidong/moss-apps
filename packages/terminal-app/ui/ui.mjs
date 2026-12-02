const el = id => document.getElementById(id)
const api = window.mossApp
const form = el('connection')
let instance
let saving = false
let opening = false
let replying = false
let sessionId

function status(message, error = false) {
  el('status').textContent = message
  el('status').dataset.error = String(error)
}

function configDraft() {
  return { custom: form.elements.mode.value === 'custom', model: el('model').value.trim(), url: el('url').value.trim() }
}

function refresh() {
  const config = instance?.config || {}
  const draft = configDraft()
  const dirty = draft.custom !== Boolean(config.custom) || draft.model !== (config.model || '')
    || draft.url !== (config.url || '') || Boolean(el('key').value.trim())
  el('fields').hidden = !draft.custom
  el('mode-hint').textContent = draft.custom ? '使用兼容 ' + form.dataset.protocol + ' 的模型服务。' : '启动时使用 Moss 当前的模型和凭据。'
  for (const input of el('fields').querySelectorAll('input')) input.disabled = !draft.custom
  el('save').disabled = !instance || saving || !dirty
  el('open').disabled = !api?.app?.openTerminal || !instance || opening || saving || dirty
  el('open').textContent = opening ? '正在打开…' : '打开终端'
  el('active-connection').textContent = config.custom ? '当前模型 · ' + config.model : '当前连接 · 跟随 Moss'
  el('send').disabled = !instance || !api?.app?.sendTerminalMessage || dirty || saving || replying || !el('prompt').value.trim()
  el('send').hidden = replying
  el('stop').hidden = !replying
  return dirty
}

form.oninput = () => status(refresh() ? '有未保存的更改' : '')
el('open').onclick = async () => {
  opening = true
  refresh()
  try { await api.app.openTerminal(); status('终端已打开') }
  catch (error) { status(error.message, true) }
  finally { opening = false; refresh() }
}
form.onsubmit = async event => {
  event.preventDefault()
  if (saving || !instance) return
  const config = configDraft()
  const apiKey = el('key').value.trim()
  if (config.custom && (!config.model || !/^https?:\/\//i.test(config.url))) return status('请填写模型和 HTTP(S) API URL。', true)
  if (config.url !== (instance.config?.url || '') && instance.secretRefs?.apiKey?.configured && !apiKey) {
    form.elements.mode.value = 'custom'
    refresh()
    el('key').focus()
    return status('更改地址时请重新填写 API Key。', true)
  }
  saving = true
  el('settings').disabled = true
  refresh()
  try {
    instance = await api.instances.update(instance.id, { config, ...(apiKey ? { secrets: { apiKey } } : {}) })
    el('key').value = ''
    el('key').placeholder = instance.secretRefs?.apiKey?.configured ? '已保存，留空保留' : ''
    status('配置已保存，下次启动时生效。')
  } catch (error) { status(error.message, true) }
  finally { saving = false; el('settings').disabled = false; refresh() }
}
try {
  const state = await api.app.getInstallationState()
  instance = state.instances[0]
  form.elements.mode.value = instance.config?.custom ? 'custom' : 'moss'
  el('model').value = instance.config?.model || ''
  el('url').value = instance.config?.url || ''
  el('key').placeholder = instance.secretRefs?.apiKey?.configured ? '已保存，留空保留' : ''
  el('settings').disabled = false
  refresh()
  if (!api.app.openTerminal) status('请在 Moss 桌面端打开终端。')
} catch (error) { status(error.message, true) }

function addMessage(label, content) {
  const message = document.createElement('article')
  const author = document.createElement('strong')
  author.textContent = label
  const body = document.createElement('div')
  body.textContent = content
  message.append(author, body)
  el('messages').append(message)
  message.scrollIntoView({ block: 'nearest' })
}
el('prompt').oninput = refresh
el('prompt').onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    if (!el('send').disabled) el('composer').requestSubmit()
  }
}
el('composer').onsubmit = async event => {
  event.preventDefault()
  if (el('send').disabled) return
  const prompt = el('prompt')
  const message = prompt.value
  replying = true
  prompt.value = ''
  refresh()
  addMessage('你', message)
  el('chat-status').textContent = '正在回复…'
  try {
    const result = await api.app.sendTerminalMessage({ message, sessionId })
    sessionId = result.sessionId
    addMessage(document.title, result.text)
    el('chat-status').textContent = ''
  } catch (error) {
    el('chat-status').textContent = error.message
    if (!prompt.value) prompt.value = message
  } finally { replying = false; refresh(); prompt.focus() }
}
el('stop').onclick = async () => {
  try { await api.app.stopTerminalMessage() } catch (error) { el('chat-status').textContent = error.message }
}
