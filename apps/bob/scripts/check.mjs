import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { binaries, readBinary } from './binaries.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const manifest = JSON.parse(await fs.readFile(path.join(root, 'app.moss.json'), 'utf8'))
const marketplace = JSON.parse(await fs.readFile(path.join(root, 'marketplace.json'), 'utf8'))
const skill = await fs.readFile(path.join(root, 'resources/skills/bob/SKILL.md'), 'utf8')
const scenes = await fs.readFile(path.join(root, 'resources/skills/bob/scenes.md'), 'utf8')
const platforms = Object.keys(binaries)

if (manifest.id !== 'moss.bob') throw new Error('Unexpected App id')
if (manifest.hostApi !== '^3.31.0') throw new Error('Bob requires Host API 3.31.0 for pathDirectories')
if (JSON.stringify([...marketplace.platforms].sort()) !== JSON.stringify(platforms)) throw new Error('Bob marketplace platforms do not match the bundled binaries')
// Platform packages narrow the source manifest to the target runner.
const manifestPlatforms = [...manifest.platforms].sort()
if (manifestPlatforms.length === 1 ? !platforms.includes(manifestPlatforms[0]) : JSON.stringify(manifestPlatforms) !== JSON.stringify(platforms)) {
  throw new Error('Bob manifest platforms do not match the bundled binaries')
}
if (JSON.stringify(manifest.pathDirectories) !== JSON.stringify(['dist/bin'])) throw new Error('Bob must register dist/bin in PATH')
if (!manifest.contributes?.skills?.some(item => item.path === 'resources/skills/bob/SKILL.md')) throw new Error('Bob Skill is not registered')
if (!skill.includes('bob spec') || !skill.includes('scenes.md') || !scenes.includes('Game-ready GLB')) throw new Error('Bob Skill is incomplete')
await Promise.all(platforms.map(readBinary))

console.log(`Bob manifest, Skill and binary checksums are valid for ${platforms.join(', ')}.`)
