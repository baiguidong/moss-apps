import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const manifest = JSON.parse(await fs.readFile(path.join(root, 'app.moss.json'), 'utf8'))
const skill = await fs.readFile(path.join(root, 'resources/skills/bob/SKILL.md'), 'utf8')
const source = await fs.stat(path.join(root, 'src/bob-linux-x86_64'))

if (manifest.id !== 'moss.bob') throw new Error('Unexpected App id')
if (manifest.hostApi !== '^3.31.0') throw new Error('Bob requires Host API 3.31.0 for pathDirectories')
if (JSON.stringify(manifest.platforms) !== JSON.stringify(['linux-x64'])) throw new Error('Bob must be Linux x86-64 only')
if (JSON.stringify(manifest.pathDirectories) !== JSON.stringify(['dist/bin'])) throw new Error('Bob must register dist/bin in PATH')
if (!manifest.contributes?.skills?.some(item => item.path === 'resources/skills/bob/SKILL.md')) throw new Error('Bob Skill is not registered')
if (!skill.includes('bob spec') || !skill.includes('bob eval --json')) throw new Error('Bob Skill is incomplete')
if (source.size < 1_000_000) throw new Error('Bob binary is missing or unexpectedly small')

console.log(`Bob manifest and Skill are valid. Binary source is ${source.size} bytes.`)
