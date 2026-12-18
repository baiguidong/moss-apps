import { AppBackendClient } from '@moss/app-sdk'
import { fileURLToPath } from 'node:url'
import { ModelService } from './service.mjs'

let service
const backend = new AppBackendClient({
  async onInitialize({ dataDir }) {
    service = new ModelService(dataDir, fileURLToPath(new URL('../engines', import.meta.url)), {
      platformRequest: (method, input, options) => backend.platform.request(method, input, options),
    })
    await service.initialize()
  },
  onShutdown: () => service?.close(),
  onDisconnect: finish => process.once('disconnect', () => {
    void Promise.resolve(service?.close()).then(finish, finish)
  }),
})

backend.registerAction('status.get', () => service.status())
backend.registerAction('diagnostics.record', async input => {
  await service.log('ui.operation', input)
  return {}
})
backend.registerAction('settings.update', input => service.updateSettings(input))
backend.registerAction('connection.get', ({ id }) => service.connection(id))
backend.registerAction('opensky.command', ({ text }, context) => service.command(text, context))
for (const action of ['download', 'pause', 'remove', 'enable', 'disable']) {
  backend.registerAction('models.' + action, ({ id }) => service.change(action, id))
}
backend.start()
