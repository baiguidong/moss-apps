import fs from 'node:fs'
import path from 'node:path'
import { createToolAppManifest } from '../vendor/moss-core/packages/app-runtime/src/packages/generate-tool-app.mjs'
import { readJson, repoRoot, validateMarketplaceMetadata } from './lib.mjs'

const source = path.join(repoRoot, 'connectors/connectors.json')
const platforms = ['darwin-arm64', 'darwin-x64', 'win32-x64', 'win32-arm64', 'linux-x64', 'linux-arm64']

function checkMcp(mcp, id) {
  const variants = mcp.variants ? Object.values(mcp.variants) : [mcp]
  if (!variants.length) throw new Error('Missing variants ' + id)
  for (const variant of variants) {
    const servers = Object.values(variant.mcpServers || {})
    if (!servers.length) throw new Error('Missing MCP servers ' + id)
    for (const server of servers) {
      if (server.command && (!server.type || server.type === 'stdio') && typeof server.command === 'string'
        && (!server.args || (Array.isArray(server.args) && server.args.every(arg => typeof arg === 'string')))) continue
      if (['http', 'sse'].includes(server.type) && typeof server.url === 'string' && !server.command
        && /^(https?:\/\/|\$\{)/.test(server.url)) continue
      throw new Error('Invalid MCP transport ' + id)
    }
  }
}

export function listConnectors(input = readJson(source)) {
  if (input.schemaVersion !== 1 || !Array.isArray(input.connectors)) throw new Error('Invalid connector catalog')
  const services = new Set()
  const ids = new Set()
  return input.connectors.map(item => {
    const { id, name, version = '1.0.0', category, description = name,
      keywords = [], icon, discovery = { group: 'online' }, toolScope = 'session', mcp, cli, connector = {},
      mcpServers, runtime, presentation, market = {} } = item
    const appId = 'moss.connector.' + id
    if (item.appId !== undefined || typeof id !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/.test(id)
      || services.has(id) || ids.has(appId)) throw new Error('Invalid or duplicate connector ' + id)
    services.add(id)
    ids.add(appId)
    if (mcp) checkMcp(mcp, id)
    if (mcpServers && (mcp || cli || item.connector)) throw new Error('Mixed native MCP definition ' + id)
    if (cli && (!Object.keys(cli).length || Array.isArray(cli))) throw new Error('Invalid CLI ' + id)
    const directoryName = item.resources ?? id
    if (typeof directoryName !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/.test(directoryName)) throw new Error('Invalid connector resources ' + id)
    const root = path.join(repoRoot, 'tool-apps', directoryName)
    const resourceRoot = path.join(root, 'resources')
    const definition = {
      schemaVersion: 1, id: appId, displayName: name, version, description, category, keywords,
      publisher: { id: 'moss', name: 'Moss' }, discovery, toolScope, ...(icon && { icon }),
      ...(mcpServers ? { mcpServers, runtime, presentation } : {
        connector: { source: id, enabled: true, ...connector, id, name: item.serviceName || name, description,
          hasMcp: !!mcp, hasCli: !!cli, hasSkills: !!connector.skillNames?.length,
          hasCredentialSchema: !!connector.credentialSchema },
        ...(mcp && { mcp }), ...(cli && { cli }),
      }),
    }
    const manifest = createToolAppManifest(definition)
    if (icon && !fs.existsSync(path.join(resourceRoot, icon))) throw new Error('Missing icon ' + id)
    const marketplace = validateMarketplaceMetadata({ schemaVersion: 1, appId, platforms,
      summary: description.slice(0, 160), ...market }, manifest, source)
    return { kind: 'connector', directoryName, root, resourceRoot, manifest, definition, marketplace }
  })
}
