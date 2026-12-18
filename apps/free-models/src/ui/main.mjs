import { createAppClient } from '@moss/app-sdk/ui'

const notice = document.querySelector('#notice')
const status = document.querySelector('#status')
const frame = document.querySelector('#console')
const retry = document.querySelector('#retry')
const client = window.mossApp && createAppClient(window.mossApp)

async function openConsole() {
  if (!client || location.protocol !== 'moss-app:') {
    status.textContent = '请在 Moss Desktop 中打开此 App。'
    return
  }
  retry.hidden = true
  status.textContent = '正在打开免费模型…'
  try {
    const { url } = await client.actions.invoke('console.open', {
      origin: `${location.protocol}//${location.host}`,
    })
    frame.src = url
    frame.hidden = false
    notice.hidden = true
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : '本机服务启动失败。'
    retry.hidden = false
  }
}

retry.addEventListener('click', openConsole)
void openConsole()
