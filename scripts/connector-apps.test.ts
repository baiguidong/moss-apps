import { test, expect } from 'bun:test'
import { listApps, readJson } from './lib.mjs'
import { validateAppManifest } from '@moss/app-sdk'
import { validateAppPackage } from '../vendor/moss-core/packages/app-runtime/src/packages/index.mjs'
import { readConnectorAppPackage } from '../vendor/moss-core/packages/app-runtime/src/packages/connector-app.mjs'
import { generateToolApp } from '../vendor/moss-core/packages/app-runtime/src/packages/generate-tool-app.mjs'
import { listConnectors } from './connector-catalog.mjs'
import { buildConnectorCatalog } from './build-connector-catalog.mjs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { generateKeyPairSync } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

test('all 114 service sources use short App identities with matching payloads', async () => {
  const apps = listConnectors().filter(app => app.manifest.connectorApp)
  expect(apps.length).toBeGreaterThanOrEqual(114)
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'service-packages-'))
  try {
    for (const app of apps) {
      const name = app.directoryName
      expect(path.basename(app.root)).toBe(name)
      expect(app.manifest.id).toBe(`moss.connector.${app.manifest.connectorApp.id}`)
      expect(app.marketplace.appId).toBe(app.manifest.id)
      expect(app.kind).toBe('connector')
      expect(await fs.stat(path.join(app.root, 'package.json')).catch(() => null)).toBeNull()
      expect(await fs.stat(path.join(app.root, 'app.moss.json')).catch(() => null)).toBeNull()
      expect(app.manifest.discovery.group).toBe('online')
      expect(app.manifest.navigation.location).toBe('none')
      expect(app.manifest.backend).toBeUndefined()
      expect(app.manifest.ui).toBeUndefined()
      const packageRoot = path.join(root, name)
      const definition = app.definition
      const connectorDir = await fs.stat(path.join(app.root, 'connector')).then(() => path.join(app.root, 'connector'), () => undefined)
      await generateToolApp({ definition, resourcesDir: definition.icon ? app.resourceRoot : undefined, connectorDir, destination: packageRoot })
      const pkg = await validateAppPackage(packageRoot, { requireChecksums: false })
      expect(pkg.manifest.connectorApp).toEqual(app.manifest.connectorApp)
      expect(readJson(path.join(packageRoot, 'connector/connector.json'))).toEqual(definition.connector)
      if (definition.mcp) expect(readJson(path.join(packageRoot, 'connector/mcp.json'))).toEqual(definition.mcp)
      if (definition.cli) expect(readJson(path.join(packageRoot, 'connector/cli.json'))).toEqual(definition.cli)
      if (definition.connector.credentialSchema) expect(readJson(path.join(packageRoot, 'connector/token-schema.json'))).toEqual(definition.connector.credentialSchema)
    }
  } finally { await fs.rm(root, { recursive: true, force: true }) }
  expect(apps.find(app => app.manifest.id === 'moss.connector.feishu')?.manifest.discovery.authMethods).toEqual(['browser'])
  expect(apps.find(app => app.manifest.id === 'moss.connector.tencent-map')?.manifest.discovery.authMethods).toEqual(['api-key'])
  expect(listApps().find(app => app.manifest.id === 'moss.feishu')?.manifest.connectorApp).toBeUndefined()
}, 60000)

test('Godot discovers its tools from the signed catalog assets without installing packages', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'godot-connector-'))
  const client = new Client({ name: 'catalog-test', version: '1.0.0' })
  try {
    const godot = listConnectors().find(app => app.manifest.id === 'moss.connector.godot')!
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    await fs.writeFile(path.join(root, 'index.json'), '{}')
    await buildConnectorCatalog(root, privateKey, publicKey, [godot])
    const [entry] = JSON.parse(readJson(path.join(root, 'connectors.json')).catalog).entries
    const config = entry.files['mcp.json'].mcpServers.godot
    expect(config.command).toBe('node')
    expect(config.args).toEqual(['@app/runtime/godot.mjs'])
    const asset = await fs.readFile(path.join(root, 'connector-assets', entry.assets.sha256 + '.bin'))
    const files = JSON.parse(gunzipSync(asset).toString())
    expect(files['runtime/scripts/godot_operations.gd']).toBeTruthy()
    const script = path.join(root, 'godot.mjs')
    await fs.writeFile(script, Buffer.from(files['runtime/godot.mjs'], 'base64'))
    // Discovery only probes the engine with --version. CI does not need Godot.
    await client.connect(new StdioClientTransport({
      command: config.command, args: [script], cwd: root, env: { GODOT_PATH: process.execPath },
    }))
    const { tools } = await client.listTools()
    expect(tools).toHaveLength(14)
    expect(tools.map(tool => tool.name)).toContain('create_scene')
  } finally {
    await client.close()
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('service metadata identity is explicit and independent of App ID', async () => {
  const app = listConnectors().find(app => app.manifest.id === 'moss.connector.feishu')!
  const manifest = validateAppManifest({ ...app.manifest, id: 'example.team-chat' })
  expect(manifest.id).toBe('example.team-chat')
  expect(manifest.connectorApp.id).toBe('feishu')
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'service-identity-'))
  try {
    const packageRoot = path.join(root, 'package')
    await generateToolApp({ definition: app.definition, resourcesDir: app.resourceRoot, connectorDir: path.join(app.root, 'connector'), destination: packageRoot })
    const pkg = await readConnectorAppPackage(packageRoot, manifest)
    expect(pkg.metadata.id).toBe('feishu')
    await expect(readConnectorAppPackage(packageRoot, {
      ...manifest, connectorApp: { ...manifest.connectorApp, id: 'dingtalk' },
    })).rejects.toThrow('identity mismatch')
  } finally { await fs.rm(root, { recursive: true, force: true }) }
})

test('short service identities retain manifest and permission validation', () => {
  const app = listConnectors().find(app => app.manifest.id === 'moss.connector.dingtalk')!
  expect(() => validateAppManifest({ ...app.manifest, id: 'invalid/app' })).toThrow('Invalid app.moss.json')
  expect(() => validateAppManifest({ ...app.manifest, permissions: [] })).toThrow('connector:use')
  expect(() => validateAppManifest({ ...app.manifest, permissions: ['connector:use', 'platform:files'] })).toThrow('connector:use')
  expect(() => validateAppManifest({ ...app.manifest, hostApi: '^3.14.0' })).toThrow('hostApi >=3.15.0')
  expect(() => validateAppManifest({ ...app.manifest, navigation: { location: 'more' } })).toThrow('Connector Apps require')
})

test('a new endpoint needs only a record and no app project', () => {
  const item = { id: 'demo', name: 'Demo', category: 'development', mcp: { mcpServers: { demo: { type: 'http', url: 'https://example.org' } } } }
  expect(listConnectors({ schemaVersion: 1, connectors: [item] })[0].manifest.id).toBe('moss.connector.demo')
  expect(() => listConnectors({ schemaVersion: 1, connectors: [item, item] })).toThrow('duplicate')
  expect(listApps().some(app => app.manifest.connectorApp)).toBe(false)
})

test('the App catalog omits old connector releases and preserves ordinary App cards', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'connector-catalog-'))
  try {
    const records = path.join(root, 'releases'), site = path.join(root, 'site')
    await fs.mkdir(records)
    for (const [id, displayName] of [['moss.tencent-map', '腾讯地图'], ['moss.trace', '原有调用追踪卡片']]) {
      await fs.writeFile(path.join(records, `${id}.release.json`), JSON.stringify({ schemaVersion: 1,
        app: { id, displayName, summary: 'Preserved summary', publisher: { id: 'moss', name: 'Moss' } },
        version: { version: '0.1.0', hostApi: '^3.15.0', permissions: [], platforms: ['darwin-arm64'], artifact: { downloadUrl: 'https://example.invalid/app.zip', sha256: 'a'.repeat(64) } } }))
    }
    const result = spawnSync(process.execPath, ['scripts/build-catalog.mjs', '--artifacts', records, '--output', site], { cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8' })
    expect(result.status, result.stderr).toBe(0)
    const apps = readJson(path.join(site, 'v1/index.json')).apps
    expect(apps).toHaveLength(1)
    expect(apps.find(app => app.id === 'moss.tencent-map')).toBeUndefined()
    expect(apps.find(app => app.id === 'moss.trace').displayName).toBe('原有调用追踪卡片')
    expect(apps.find(app => app.id === 'moss.trace').summary).toBe('Preserved summary')
  } finally { await fs.rm(root, { recursive: true, force: true }) }
})
