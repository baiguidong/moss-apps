import { AppBackendClient } from '@moss/app-sdk'
import { createTunnelController } from './tunnel.mjs'

const backend = new AppBackendClient({
  onDisconnect: finish => process.once('disconnect', () => {
    void controller.shutdown().then(finish, finish)
  }),
})
const controller = createTunnelController({
  backend,
})
backend.onInitialize = context => controller.initialize(context)
backend.onShutdown = () => controller.shutdown()
backend.registerAction('status.get', () => controller.status())
backend.registerAction('tunnel.start', (_input, context) => controller.start(context.signal))
backend.registerAction('tunnel.stop', () => controller.stop().then(() => controller.status()))
backend.registerAction('tunnel.restart', (_input, context) => controller.restart(context.signal))
backend.registerAction('logs.get', () => controller.logs())
backend.start()
