import { createHash, createPrivateKey, sign, verify } from 'node:crypto'
import fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { gzipSync } from 'node:zlib'
import { generateToolApp } from '../vendor/moss-core/packages/app-runtime/src/packages/generate-tool-app.mjs'
import { createAppSignaturePayload } from '../vendor/moss-core/packages/app-runtime/src/packages/index.mjs'
import { getAppCatalogDiscovery } from '../vendor/moss-core/packages/app-sdk/src/discovery.mjs'
import { listConnectors } from './connector-catalog.mjs'
import { listApps, readJson, repoRoot, writeJson } from './lib.mjs'
import { signingKeyFromEnvironment } from './release-signing.mjs'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const inline = new Set(['app.moss.json', 'mcp.json', 'connector/connector.json', 'connector/mcp.json',
  'connector/cli.json', 'connector/token-schema.json'])

export async function buildConnectorCatalog(output, privateKey, publicKey, connectors = listConnectors()) {
  const assetsDir = path.join(output, 'connector-assets')
  const ids = new Set(listApps().map(app => app.manifest.id))
  await fs.mkdir(assetsDir, { recursive: true })
  const entries = []
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'moss-connectors-'))
  try {
    for (const { definition, root, resourceRoot, marketplace } of connectors) {
      if (ids.has(definition.id)) throw new Error('Duplicate App id ' + definition.id)
      ids.add(definition.id)
      const destination = path.join(temporary, definition.id)
      const connector = path.join(root, 'connector')
      const runtime = path.join(root, 'runtime')
      const { manifest, checksums } = await generateToolApp({ definition, destination,
        runtimeDir: definition.mcpServers && existsSync(runtime) ? runtime : undefined,
        resourcesDir: existsSync(resourceRoot) ? resourceRoot : undefined,
        connectorDir: existsSync(connector) ? connector : undefined })
      const signature = { schemaVersion: 1, algorithm: 'ed25519', publisherId: 'moss', keyId: 'release-1' }
      signature.signature = sign(null, createAppSignaturePayload(manifest, checksums, signature), privateKey).toString('base64')
      const files = {}
      const resources = {}
      const entry = { files, signature, market: marketplace, discovery: getAppCatalogDiscovery(manifest) }
      for (const name of Object.keys(checksums).sort()) {
        const bytes = await fs.readFile(path.join(destination, name))
        if (inline.has(name)) files[name] = JSON.parse(bytes)
        else resources[name] = bytes.toString('base64')
        if (name === manifest.icon) {
          entry.icon = hash(bytes) + path.extname(name)
          await fs.writeFile(path.join(assetsDir, entry.icon), bytes)
        }
      }
      if (Object.keys(resources).length) {
        const json = JSON.stringify(resources)
        const bytes = gzipSync(json)
        if (bytes.length > 32 * 1024 ** 2 || Buffer.byteLength(json) > 64 * 1024 ** 2) throw new Error('Connector resources too large ' + definition.id)
        entry.assets = { sha256: hash(bytes), size: bytes.length }
        await fs.writeFile(path.join(assetsDir, entry.assets.sha256 + '.bin'), bytes)
      }
      entries.push(entry)
    }
  } finally { await fs.rm(temporary, { recursive: true, force: true }) }
  const catalog = JSON.stringify({ format: 'moss.connectors/v1', generatedAt: new Date().toISOString(), entries })
  const signature = sign(null, Buffer.from(catalog), privateKey)
  if (privateKey.asymmetricKeyType !== 'ed25519' || !verify(null, Buffer.from(catalog), publicKey, signature)) {
    throw new Error('Connector catalog signing key does not match publisher')
  }
  const envelope = JSON.stringify({ catalog, signature: signature.toString('base64') })
  if (Buffer.byteLength(envelope) > 5 * 1024 ** 2 || entries.length > 5000) throw new Error('Connector catalog too large')
  await fs.writeFile(path.join(output, 'connectors.json'), envelope)
  const index = path.join(output, 'index.json')
  await writeJson(index, { ...readJson(index), connectors: 'connectors.json' })
  return entries.length
}

if (import.meta.main || process.argv[1] === import.meta.filename) {
  const count = await buildConnectorCatalog(path.join(repoRoot, 'site/v1'),
    createPrivateKey(signingKeyFromEnvironment()), await fs.readFile(path.join(repoRoot, 'publishers/moss/release-1.pem')))
  console.log('Published connectors:', count)
}
