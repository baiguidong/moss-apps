import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { pathToFileURL } from 'node:url'
import { unzipSync } from 'fflate'
import semver from 'semver'
import { copySourceTree, validateSourcePackage, sourcePath, runtimeFileList, restoreSourceModes, sourceFileList, excludeSourceEntry, SHARED_SDK_WORKSPACES } from '../vendor/moss-core/packages/app-runtime/src/packages/source.mjs'
import { validateAppPackage, DEFAULT_PACKAGE_LIMITS } from '../vendor/moss-core/packages/app-runtime/src/packages/index.mjs'
import { verifyPackageRuntime } from '../vendor/moss-core/packages/app-runtime/src/packages/verify-runtime.mjs'
import { repoRoot, selectApps, optionValue, sha256Hex } from './lib.mjs'
import { run, runAppBuild } from './source-package.mjs'

async function stageSharedSdk(workspace) {
  const coreRoot = path.join(repoRoot, 'vendor/moss-core')
  for (const [relative, source] of [
    [SHARED_SDK_WORKSPACES[0], path.join(coreRoot, 'packages/app-sdk')],
    [SHARED_SDK_WORKSPACES[1], path.join(coreRoot, 'packages/host-contracts')],
    [SHARED_SDK_WORKSPACES[2], path.join(coreRoot, 'packages/app-runtime')],
  ]) await copySourceTree(source, sourcePath(workspace, relative))
}

async function sharedSdkHash() {
  const coreRoot = path.join(repoRoot, 'vendor/moss-core')
  const files = []
  for (const [relative, source] of [
    [SHARED_SDK_WORKSPACES[0], path.join(coreRoot, 'packages/app-sdk')],
    [SHARED_SDK_WORKSPACES[1], path.join(coreRoot, 'packages/host-contracts')],
    [SHARED_SDK_WORKSPACES[2], path.join(coreRoot, 'packages/app-runtime')],
  ]) for (const file of await sourceFileList(source, { filter: (name, entry) => entry.name !== 'node_modules' && !excludeSourceEntry(entry.name, name) })) files.push({ path: `${relative}/${file.path}`, size: file.size, sha256: file.sha256 })
  return sha256Hex(Buffer.from(JSON.stringify(files)))
}

export async function verifySourceArchive(archive, { rebuild = false, requireSignature = false, requireSource = false } = {}) {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'moss-zip-source-')))
  const root = path.join(temp, 'package')
  try {
    const bytes = await fs.readFile(archive)
    if (bytes.length > 250 * 1024 * 1024) throw new Error('Archive exceeds package limit')
    let total = 0, count = 0
    const seen = new Set()
    const entries = unzipSync(bytes, { filter: entry => {
      const destination = sourcePath(root, entry.name)
      if (seen.has(destination)) throw new Error(`Duplicate archive path: ${entry.name}`)
      seen.add(destination)
      total += entry.originalSize; count++
      if (entry.originalSize > DEFAULT_PACKAGE_LIMITS.maxFileBytes || total > DEFAULT_PACKAGE_LIMITS.maxPackageBytes || count > DEFAULT_PACKAGE_LIMITS.maxFiles) throw new Error('Expanded archive exceeds package limits')
      return true
    } })
    for (const [relative, data] of Object.entries(entries)) {
      const file = sourcePath(root, relative)
      if (relative.endsWith('/')) { await fs.mkdir(file, { recursive: true }); continue }
      await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data, { flag: 'wx' })
    }
    const signature = await fs.readFile(path.join(root, 'app-signature.json'), 'utf8').then(JSON.parse, () => null)
    const trustedPublishers = {}
    if (signature) {
      for (const value of [signature.publisherId, signature.keyId]) if (!/^[a-zA-Z0-9._-]+$/.test(value)) throw new Error('Invalid signing identity')
      trustedPublishers[signature.publisherId] = { keys: { [signature.keyId]: await fs.readFile(path.join(repoRoot, 'publishers', signature.publisherId, `${signature.keyId}.pem`), 'utf8') } }
    }
    // Verify the package against its declared target. Installation still checks the actual Host.
    const manifest = JSON.parse(await fs.readFile(path.join(root, 'app.moss.json'), 'utf8'))
    const platform = manifest.platforms?.length === 1 ? manifest.platforms[0] : undefined
    const hostApiVersion = semver.validRange(manifest.hostApi || '') ? semver.minVersion(manifest.hostApi)?.version : undefined
    const pkg = await validateAppPackage(root, { platform, hostApiVersion, requireSource, requireTrustedPublisher: requireSignature, trustedPublishers })
    const hasSource = await fs.access(path.join(root, 'source-manifest.json')).then(() => true, () => false)
    if (requireSource && !hasSource) throw new Error('Archive does not contain the required editable source')
    const source = hasSource ? await validateSourcePackage(root, { required: true }) : null
    if (source?.descriptor.sdk?.sdkHash) {
      const actualSdkHash = await sharedSdkHash()
      if (source.descriptor.sdk.sdkHash !== actualSdkHash || (source.descriptor.sdk.coreHash && source.descriptor.sdk.coreHash !== actualSdkHash)) throw new Error('Source was built against a different Moss SDK/Core snapshot')
    }
    const currentPlatform = `${process.platform}-${process.arch}`
    const canRun = !pkg.manifest.platforms?.length || pkg.manifest.platforms.includes(currentPlatform)
    if (rebuild && source && !canRun) throw new Error(`Source rebuild requires a supported platform: ${pkg.manifest.platforms.join(', ')}; current ${currentPlatform}`)
    const runtime = canRun ? await verifyPackageRuntime(root, { nodeExecutable: process.execPath }) : { backend: 'not-run-foreign-platform', currentPlatform }
    const rebuilt = Boolean(rebuild && source)
    if (rebuilt) {
      const workspace = path.join(temp, 'workspace')
      await copySourceTree(source.root, workspace, { includeSdk: true })
      await stageSharedSdk(workspace)
      await restoreSourceModes(workspace, source.descriptor)
      for (const phase of ['install', 'check', 'test', 'build']) {
        const command = source.descriptor.commands[phase]
        if (!command) continue
        const [executable, ...args] = command.argv
        const cwd = sourcePath(workspace, command.cwd)
        if (phase === 'build') runAppBuild(manifest.id, executable, args, cwd)
        else run(executable, args, cwd)
      }
      const output = path.join(temp, 'rebuilt'), app = sourcePath(workspace, source.descriptor.appRoot)
      await fs.mkdir(output)
      const declarativeTool = manifest.connectorApp && await fs.stat(path.join(app, 'app.json')).then(() => true, () => false)
      if (manifest.mcpApp || declarativeTool) {
        await fs.cp(path.join(app, 'dist'), output, { recursive: true })
      } else {
        for (const name of ['dist', 'schemas', 'assets', 'resources', 'README.md', 'LICENSE', 'LICENSE.md', ...(manifest.connectorApp ? ['connector'] : [])]) {
          try { await fs.cp(path.join(app, name), path.join(output, name), { recursive: true }) }
          catch (error) { if (error.code !== 'ENOENT') throw error }
        }
        await fs.copyFile(path.join(root, 'app.moss.json'), path.join(output, 'app.moss.json'))
      }
      const actual = await runtimeFileList(output), expected = await runtimeFileList(root)
      if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        const byPath = new Map(actual.map(file => [file.path, file.sha256]))
        const changed = expected.filter(file => byPath.get(file.path) !== file.sha256).map(file => file.path)
        const added = actual.filter(file => !expected.some(before => before.path === file.path)).map(file => file.path)
        throw new Error(`ZIP source rebuild does not match shipped runtime files: ${[...changed, ...added].slice(0, 20).join(', ')}`)
      }
    }
    return { appId: pkg.manifest.id, version: pkg.manifest.version, sourceHash: source?.descriptor.sourceHash || null, platforms: pkg.manifest.platforms, publisherId: signature?.publisherId, keyId: signature?.keyId, origin: source?.descriptor.origin || null, sdk: source?.descriptor.sdk || null, rebuild: rebuilt, runtime }
  } finally { await fs.rm(temp, { recursive: true, force: true }) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2)
  const files = argv.filter(arg => arg.endsWith('.zip'))
  if (!files.length) for (const app of selectApps(argv)) {
    const platform = app.manifest.platforms ? (optionValue(argv, '--platform') || `${process.platform}-${process.arch}`) : ''
    files.push(path.join(repoRoot, 'artifacts', app.manifest.id, app.manifest.version, `${app.manifest.id}-${app.manifest.version}${platform ? `-${platform}` : ''}.zip`))
  }
  for (const file of files) console.log(JSON.stringify(await verifySourceArchive(file, { rebuild: argv.includes('--rebuild'), requireSignature: argv.includes('--require-signature') })))
}
