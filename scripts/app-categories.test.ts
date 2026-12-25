import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import semver from 'semver'
import { APP_CATEGORIES, getAppCategoryForApp, validateAppManifest } from '@moss/app-sdk'
import { listApps, validateMarketplaceMetadata } from './lib.mjs'
import { listConnectors } from './connector-catalog.mjs'

test('repository Apps declare supported primary categories and derive marketplace metadata from their manifests', () => {
  const apps = [...listApps(), ...listConnectors()]
  const expected = {
    communication: ['moss.feishu', 'moss.openim'],
    knowledge: ['moss.library', 'moss.connector.notion', 'moss.connector.zsxq'],
    files: ['moss.drive', 'moss.connector.filesystem', 'moss.backup', 'moss.file-management'],
    creative: ['moss.drawio', 'moss.connector.canva', 'moss.media-tools'],
    data: ['moss.database', 'moss.excel', 'moss.connector.bazhuayu'],
    sales: ['moss.connector.sharecrm', 'moss.connector.yunke-cli'],
    marketing: ['moss.connector.tencentads', 'moss.connector.tiktok'],
    finance: ['moss.connector.tushare', 'moss.connector.wind-finance'],
    business: ['moss.connector.tplus-api', 'moss.connector.yzf-general-mcp-server'],
    hr: ['moss.connector.beisen-cli', 'moss.connector.moka'],
    education: ['moss.connector.fenbi-baokao-decision', 'moss.connector.xiaoe-cloud-cli'],
    legal: ['moss.connector.qcc-company', 'moss.connector.pkulaw'],
    life: ['moss.connector.tencent-map', 'moss.connector.ctrip-wendao'],
    automation: ['moss.workflow', 'moss.browser-use', 'moss.computer-use'],
    ai: ['moss.memory', 'moss.connector.sequential-thinking', 'moss.mcp'],
    development: ['moss.app-builder', 'moss.devtools', 'moss.git'],
    diagnostics: ['moss.trace', 'moss.audit'],
  }
  for (const [category, ids] of Object.entries(expected)) {
    for (const id of ids) expect(apps.find(app => app.manifest.id === id)?.manifest.category).toBe(category)
  }
  for (const app of apps) {
    const raw = app.definition || JSON.parse(readFileSync(app.manifestPath, 'utf8'))
    const category = APP_CATEGORIES.find(category => category.id === raw.category)
    expect(category).toBeDefined()
    expect(raw.category, app.manifest.id).not.toBe('other')
    expect(app.marketplace.category).toBe(raw.category)
    expect(app.marketplace.categories).toEqual([category!.label])
    expect(app.marketplace.keywords).toEqual(raw.keywords || [])
    if (app.marketplacePath) expect(JSON.parse(readFileSync(app.marketplacePath, 'utf8'))).not.toHaveProperty('categories')
  }
})

test('legacy installed categories use display-only migration without rewriting manifests', () => {
  const legacy = { id: 'moss.tencent-map', category: 'other' }
  expect(getAppCategoryForApp(legacy).id).toBe('life')
  expect(legacy.category).toBe('other')
  expect(getAppCategoryForApp({ id: 'moss.filesystem', category: 'knowledge' }).id).toBe('files')
  expect(getAppCategoryForApp({ id: 'moss.tencent-map', category: 'data' }).id).toBe('data')
  expect(getAppCategoryForApp({ id: 'external.custom', category: 'other' }).id).toBe('other')
})

test('extended categories require a compatible Host and allow stricter App requirements', () => {
  const manifest = listApps().find(app => app.manifest.id === 'moss.database')!.manifest
  expect(semver.subset(manifest.hostApi, '>=3.21.0')).toBe(true)
  expect(() => validateAppManifest({ ...manifest, hostApi: '^3.20.0' })).toThrow('Extended App categories')
  expect(() => validateAppManifest(manifest, { hostApiVersion: '3.20.0' })).toThrow('requires Host API')
  for (const id of ['moss.connector.filesystem', 'moss.connector.tencent-map']) {
    const app = listConnectors().find(app => app.manifest.id === id)!
    expect(semver.subset(app.manifest.hostApi, '>=3.21.0'), id).toBe(true)
    expect(() => validateAppManifest({ ...app.manifest, hostApi: '^3.20.0' })).toThrow('Extended App categories')
  }
})

test('conflicting legacy marketplace categories and keywords cannot override the Manifest', () => {
  const app = listApps().find(app => app.manifest.id === 'moss.browser-use')!
  const metadata = JSON.parse(readFileSync(app.marketplacePath, 'utf8'))
  expect(() => validateMarketplaceMetadata({ ...metadata, categories: ['开发工具'] }, app.manifest, app.marketplacePath)).toThrow(/generated from/)
  expect(() => validateMarketplaceMetadata({ ...metadata, keywords: ['unrelated'] }, app.manifest, app.marketplacePath)).toThrow(/generated from/)
  expect(validateMarketplaceMetadata({ ...metadata, categories: ['自动化'], keywords: app.manifest.keywords }, app.manifest, app.marketplacePath).category).toBe('automation')
})

test('the Builder template exposes category and preserves it with the pinned SDK', () => {
  const template = JSON.parse(readFileSync(new URL('../apps/app-builder/resources/authoring/app.moss.json', import.meta.url), 'utf8'))
  expect(validateAppManifest(template).category).toBe('development')
  expect(validateAppManifest({ ...template, category: 'knowledge', keywords: ['资料'] })).toMatchObject({ category: 'knowledge', keywords: ['资料'] })
})
