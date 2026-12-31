import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import * as appSdk from '@moss/app-sdk'
import { APP_HOST_API_VERSION, validateAppManifest } from '@moss/app-sdk'
import { validateRepositoryAppManifest } from './lib.mjs'

const backend = {
  entry: 'dist/backend/main.mjs',
  runtime: 'node',
  apiVersion: 1,
  lifecycle: 'persistent',
  actions: [],
}

function manifest(backendOverrides: Record<string, unknown> = {}) {
  const { protocols = [], ...overrides } = backendOverrides
  return {
    schemaVersion: 2,
    id: 'example.app',
    version: '1.0.0',
    displayName: 'Example',
    hostApi: '^3.0.0',
    permissions: [],
    backend: { ...backend, ...overrides },
    host: { protocols },
  }
}

describe('App Backend manifest', () => {
  it.each([
    ['moss.mcp/v1', '^2.4.0'],
    ['moss.trace/v1', '^2.5.0'],
    ['moss.audit/v1', '^2.6.0'],
  ])('builds %s against its declared Host target while installation validates the actual Host', (protocol, hostApi) => {
    const source = { ...manifest({ protocols: [protocol] }), hostApi }
    expect(validateRepositoryAppManifest(source).hostApi).toBe(hostApi)
    expect(() => validateAppManifest(source, { hostApiVersion: '2.3.0' })).toThrow(/requires Host API/)
    expect(() => validateRepositoryAppManifest({ ...source, hostApi: 'invalid' })).toThrow()
  })
  it('advertises Host API 3 and rejects unsupported contracts', () => {
    expect(APP_HOST_API_VERSION).toBe('3.31.0')
    expect(validateAppManifest({ ...manifest(), hostApi: '^3.0.0' }).hostApi).toBe('^3.0.0')
    expect(() => validateAppManifest({ ...manifest(), hostApi: '^2.9.0' })).toThrow(/requires Host API/)
    expect(validateAppManifest({ ...manifest(), hostApi: '^3.23.0' }).hostApi).toBe('^3.23.0')
    expect(validateAppManifest({ ...manifest(), hostApi: '^3.31.0' }).hostApi).toBe('^3.31.0')
    expect(() => validateAppManifest({ ...manifest(), hostApi: '^3.32.0' })).toThrow(/requires Host API/)
    const rag = JSON.parse(readFileSync(new URL('../apps/anything-rag/app.moss.json', import.meta.url), 'utf8'))
    expect(validateAppManifest(rag).hostApi).toBe('^3.23.1')
    expect(() => validateAppManifest(rag, { hostApiVersion: '3.23.0' })).toThrow(/requires Host API/)
  })

  it.each(['backup', 'data-workbench'])(
    '%s requires the Host release with on-demand recovery and artifact previews', (name) => {
      const source = JSON.parse(readFileSync(new URL(`../apps/${name}/app.moss.json`, import.meta.url), 'utf8'))
      const expectedHostApi = '^3.21.0'
      expect(source.hostApi).toBe(expectedHostApi)
      expect(source.backend.lifecycle).toBe('on-demand')
      expect(source.host.protocols).toEqual(expect.arrayContaining(['moss.runtime/v1', 'moss.artifacts/v1']))
      expect(() => validateAppManifest(source, { hostApiVersion: '3.19.0' })).toThrow(/requires Host API/)
      expect(validateAppManifest(source).hostApi).toBe(expectedHostApi)
    },
  )

  it.each(['visualize', 'document-converter', 'pdf-tools', 'spreadsheets', 'presentations', 'templates'])(
    '%s requires session storage support and rejects older Hosts', (name) => {
      const source = JSON.parse(readFileSync(new URL(`../apps/${name}/app.moss.json`, import.meta.url), 'utf8'))
      expect(source.hostApi).toBe('^3.23.0')
      expect(source.backend.storage).toBe('session')
      expect(source.host.protocols).toContain('moss.session-storage/v1')
      expect(() => validateAppManifest(source, { hostApiVersion: '3.22.0' })).toThrow(/requires Host API/)
      expect(validateAppManifest(source).backend?.storage).toBe('session')
    },
  )

  it('accepts a new composition App that calls existing tools through Host API 3.19', () => {
    const source = {
      ...manifest({ protocols: ['moss.app-capabilities/v1'] }),
      hostApi: '^3.19.0',
      navigation: { location: 'none' },
      permissions: ['apps:invoke'],
      appCapabilities: { usesTools: [
        { appId: 'moss.database', tools: ['execute_sql'] },
        { appId: 'moss.data-workbench', tools: ['catalog'] },
      ] },
    }
    expect(validateRepositoryAppManifest(source).appCapabilities?.usesTools).toEqual(source.appCapabilities.usesTools)
    expect(() => validateRepositoryAppManifest({ ...source, hostApi: '^3.18.0' })).toThrow(/3\.19\.0/)
  })

  it('keeps cross-App declarations in the pinned SDK and rejects misspelled capability fields', () => {
    const source = {
      ...manifest(), hostApi: '^3.18.0', navigation: { location: 'none' }, permissions: ['dataset:share'],
      backend: { ...backend, actions: [{ name: 'dataset.describe', inputSchema: 'input.json', outputSchema: 'output.json' }] },
      appCapabilities: { provides: [{ protocol: 'moss.dataset/v1', methods: [
        { name: 'describe', action: 'dataset.describe', permission: 'dataset:share', effect: 'read' },
      ] }] },
    }
    expect(validateRepositoryAppManifest(source).appCapabilities?.provides?.[0].methods[0].name).toBe('describe')
    expect(() => validateRepositoryAppManifest({
      ...source,
      appCapabilities: { provides: [{ ...source.appCapabilities.provides[0], methods: [
        { ...source.appCapabilities.provides[0].methods[0], resourceReadMetod: 'result.read' },
      ] }] },
    })).toThrow(/Invalid appCapabilities declaration/)
  })

  it('preserves App-wide scope in repository output and excludes older Hosts', () => {
    for (const toolScope of ['session', 'global']) {
      const source = { ...manifest(), hostApi: '^3.1.0', toolScope }
      const result = validateRepositoryAppManifest(source)
      expect(result.toolScope).toBe(toolScope)
      expect(validateAppManifest(result).toolScope).toBe(toolScope)
      expect(() => validateAppManifest(result, { hostApiVersion: '3.0.0' })).toThrow(/requires Host API/)
      expect(() => validateRepositoryAppManifest({ ...source, hostApi: '^3.0.0' })).toThrow('3.1.0')
    }
    expect(() => validateAppManifest(validateRepositoryAppManifest(manifest()))).not.toThrow()
    expect(() => validateRepositoryAppManifest({ ...manifest(), toolScope: 'tool' })).toThrow()
  })

  it('uses one Backend and accepts the legacy single declaration without retaining it', () => {
    expect(validateAppManifest(manifest()).backend).not.toHaveProperty('instanceMode')
    expect(validateAppManifest(manifest({ instanceMode: 'single' })).backend).not.toHaveProperty('instanceMode')
    expect(() => validateAppManifest(manifest({ instanceMode: 'multiple' }))).toThrow(/instanceMode/)
  })

  it('normalizes legacy fields like Core without changing the source manifest', () => {
    const source = manifest({ targets: ['desktop'], serverOwnerScope: 'org', futureField: true })
    const result = validateAppManifest(source)
    expect(result.backend).not.toHaveProperty('targets')
    expect(result.backend).not.toHaveProperty('serverOwnerScope')
    expect(result.backend).not.toHaveProperty('futureField')
    expect(source.backend).toMatchObject({ targets: ['desktop'], serverOwnerScope: 'org', futureField: true })
  })

  it('rejects target declarations in repository Apps before SDK normalization', () => {
    expect(validateRepositoryAppManifest(manifest()).backend).not.toHaveProperty('targets')
    for (const targets of [['desktop'], ['server']]) {
      expect(() => validateRepositoryAppManifest(manifest({ targets }))).toThrow(/backend.targets/)
    }
  })

  it('allows a Desktop UI and Backend in the same App', () => {
    const result = validateAppManifest({ ...manifest(), ui: { entry: 'dist/ui/index.html' } })
    expect(result.ui?.entry).toBe('dist/ui/index.html')
    expect(result.backend).not.toHaveProperty('targets')
  })

  it('discards legacy view placement while retaining routes and leaving source manifests intact', () => {
    for (const location of ['more', 'sidebar', 'hidden']) {
      const view = { id: 'home', title: 'Home', route: '#/home', location }
      const result = validateAppManifest({ ...manifest(), ui: { entry: 'dist/ui/index.html' }, contributes: { views: [view] } })
      expect(result.contributes?.views[0]).not.toHaveProperty('location')
      expect(result.contributes?.views[0].route).toBe('#/home')
      expect(view.location).toBe(location)
    }
  })

  it('rejects Server-only Backend properties and APIs', () => {
    expect(() => validateRepositoryAppManifest(manifest({ serverOwnerScope: 'org' })))
      .toThrow(/backend.serverOwnerScope/)
    expect(() => validateRepositoryAppManifest(manifest({ protocols: ['moss.remote/v1'] })))
      .toThrow(/moss.remote\/v1/)
    expect(appSdk).not.toHaveProperty('MOSS_REMOTE_PROTOCOL')
    expect(appSdk.AppBackendClient.prototype).not.toHaveProperty('requestRemoteHost')
  })

  it('accepts only a flat protocol list', () => {
    const result = validateAppManifest(manifest({ protocols: ['moss.platform/v1'] }))
    expect(result.host?.protocols).toEqual(['moss.platform/v1'])
    expect(() => validateAppManifest(manifest({ protocols: { platform: ['moss.agent/v1'] } })))
      .toThrow(/host\/protocols/)
  })

  it('does not inject placement or Remote APIs into Backend contexts', async () => {
    let context: Record<string, unknown> | undefined
    const client = new appSdk.AppBackendClient({
      send: () => {},
      onMessage: () => {},
      onDisconnect: () => {},
      onInitialize: (value: Record<string, unknown>) => { context = value },
    })
    expect(client).not.toHaveProperty('remote')
    await client.handleMessage(appSdk.createEnvelope('service.init', {
      appId: 'example.app',
      version: '1.0.0',
      instanceId: 'example.app--default',
      generation: 1,
      launchToken: 'launch-1',
      config: {},
      secrets: {},
      protocols: [],
      permissions: [],
      grants: [],
    }, { id: 'init-1' }))
    expect(context).not.toHaveProperty('target')
    expect(context).not.toHaveProperty('remote')
  })
})
