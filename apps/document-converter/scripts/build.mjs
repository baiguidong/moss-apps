import { buildApp } from '@moss/engine-apps/build'
import { fileURLToPath } from 'node:url'
await buildApp(fileURLToPath(new URL('..', import.meta.url)), {
  assetBundleOptions: { compression: 'br', quality: 6, threshold: 0 },
})
