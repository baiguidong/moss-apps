import { AppBackendClient } from '@moss/app-sdk'
import { startStandalone } from 'our-free-model-standalone/packages/standalone/service.mjs'
import { openExternal } from 'our-free-model-standalone/packages/standalone/open-external.mjs'
import { startProxy, validateAppOrigin } from './proxy.mjs'

let starting
let closing = false

async function start(dataDir) {
  const service = await startStandalone({ dataDir })
  // Initial catalog refresh may use the network. Only wait for the local worker.
  void service.ready.catch(() => {})
  try {
    await service.channels.ready
    const proxy = await startProxy(service.port, openExternal)
    return { service, proxy }
  } catch (error) {
    await service.close()
    throw error
  }
}

async function close() {
  closing = true
  const running = await starting?.catch(() => null)
  if (running) await Promise.all([running.proxy.close(), running.service.close()])
}

const backend = new AppBackendClient({
  onShutdown: close,
  onDisconnect: finish => process.once('disconnect', () => { void close().then(finish, finish) }),
})
backend.registerAction('console.open', async ({ origin }) => {
  validateAppOrigin(origin)
  if (closing) throw new Error('本机服务正在关闭。')
  starting ??= start(backend.context.dataDir).catch(error => {
    starting = undefined
    throw error
  })
  const { proxy } = await starting
  if (closing) throw new Error('本机服务正在关闭。')
  return { url: proxy.open(origin) }
})
backend.start()
