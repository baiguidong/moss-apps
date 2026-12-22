import { AppBackendClient } from '@moss/app-sdk'
import { createLibrary } from './library.mjs'

import manifest from '../../app.moss.json' with { type: 'json' }

let library
const backend = new AppBackendClient({
  async onInitialize(context) { library = await createLibrary(context.dataDir) },
  onShutdown() { library?.close() }
})
for (const { name } of manifest.backend.actions) {
  const operation = name.slice('library.'.length)
  backend.registerAction(name, (input, ctx) => library.invoke(operation, input, ctx))
}
backend.start()
