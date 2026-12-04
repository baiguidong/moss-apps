import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createHash, createPrivateKey, sign, verify } from 'node:crypto'
import { zipSync } from 'fflate'
import Ajv from 'ajv'
import semver from 'semver'
import { signingKeyFromEnvironment } from './release-signing.mjs'

const text = maxLength => ({ type: 'string', minLength: 1, maxLength })
const list = (items, maxItems) => ({ type: 'array', items, maxItems, uniqueItems: true })
const object = properties => ({ type: 'object', required: Object.keys(properties), additionalProperties: false, properties })
const validate = new Ajv().compile(object({
  id: { ...text(100), pattern: '^[a-z0-9.-]+$' },
  version: text(32),
  executionTarget: { const: 'server' },
  displayName: text(100),
  description: { type: 'string', maxLength: 300 },
  adapter: { ...text(80), pattern: '^[a-z0-9/-]+$' },
  tools: list({ ...text(64), pattern: '^[A-Za-z0-9_-]+$' }, 64),
  prompts: list(text(80), 64),
  skills: list(object({ name: text(100), uri: text(256) }), 32),
}))

const apps = []
for (const id of (await readdir('server-apps')).sort()) {
  const dir = path.join('server-apps', id)
  for (const version of (await readdir(dir)).sort()) {
    const source = path.join(dir, version, 'release.json')
    const app = JSON.parse(await readFile(source, 'utf8'))
    if (!validate(app) || app.id !== id || !semver.valid(app.version) || version !== app.version) {
      throw new Error('Invalid server release ' + source)
    }
    const uris = app.skills.map(skill => skill.uri)
    if (new Set(uris).size !== uris.length || uris.some(uri => !URL.canParse(uri))) {
      throw new Error('Invalid Skill URI in ' + source)
    }
    // A bundled ES module is the Node runtime entry. No install hooks run on the enterprise host.
    const entry = await readFile(path.join(dir, version, 'server.mjs'))
    if (!entry.length || entry.length > 8 * 1024 * 1024) throw new Error('Invalid bundled Node entry size')
    const zip = zipSync({ 'server.mjs': entry }, { level: 6, mtime: new Date('2000-01-01T12:00:00Z') })
    const sha256 = createHash('sha256').update(zip).digest('hex')
    const directory = 'site/v1/server-packages'
    await mkdir(directory, { recursive: true })
    await writeFile(path.join(directory, sha256 + '.zip'), zip)
    apps.push({ ...app, artifact: { runtime: 'node', sha256, size: zip.length,
      url: 'https://baiguidong.github.io/moss-apps/v1/server-packages/' + sha256 + '.zip' } })
  }
}
const catalog = JSON.stringify({ schemaVersion: 2, apps })
if (apps.length > 500 || Buffer.byteLength(catalog) > 512 * 1024) throw new Error('Server catalog exceeds control plane limits')
const privateKey = createPrivateKey(signingKeyFromEnvironment())
const publicKey = await readFile('vendor/moss-core/ui/resources/app-market/publishers/moss/release-1.pem')
const signature = sign(null, Buffer.from(catalog), privateKey)
if (privateKey.asymmetricKeyType !== 'ed25519' || !verify(null, Buffer.from(catalog), publicKey, signature)) {
  throw new Error('Server catalog signing key does not match the Moss publisher')
}
await mkdir('site/v1', { recursive: true })
await writeFile('site/v1/server-apps.json', JSON.stringify({ catalog, signature: signature.toString('base64') }) + '\n')
console.log('Published server app declarations:', apps.map(app => app.id + '@' + app.version).join(', '))
