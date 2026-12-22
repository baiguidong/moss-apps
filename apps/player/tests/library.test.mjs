import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, truncate, symlink, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLibrary } from '../src/backend/library.mjs'

test('large files, seeking, library restart, stale links and removal', async t => {
  const root = await mkdtemp(join(tmpdir(), 'moss-player-'))
  const folder = join(root, 'media')
  await mkdir(folder)
  const file = join(folder, 'movie.mp4')
  const size = 120 * 1024 * 1024
  await writeFile(file, '0123456789')
  await truncate(file, size)
  await writeFile(join(root, 'other.mp4'), 'private')
  if (process.platform !== 'win32') await symlink(join(root, 'other.mp4'), join(folder, 'link.mp4'))
  let library = await createLibrary(join(root, 'data'))
  t.after(async () => { library.close(); await rm(root, { recursive: true, force: true }) })
  const ctx = { host: { request: async () => ({ paths: [folder] }) } }
  await library.invoke('pick', { kind: 'directory' }, ctx)
  const { base, items, roots } = await library.invoke('list')
  assert.equal(items.length, 1)
  const { id } = items[0]
  assert.equal(items[0].size, size)
  const get = range => fetch(base + id, { headers: { Range: 'bytes=' + range } })
  const part = await get('1-3')
  assert.equal(part.status, 206)
  assert.equal(await part.text(), '123')
  assert.equal((await get('-5')).headers.get('content-range'), 'bytes ' + (size-5) + '-' + (size-1) + '/' + size)
  assert.equal((await get(size + '-')).status, 416)
  assert.equal((await fetch(base + 'unknown')).status, 404)
  await library.invoke('save', { id, favorite: true, time: 53, duration: 130 })
  library.close()
  library = await createLibrary(join(root, 'data'))
  const restored = await library.invoke('list')
  assert.equal(restored.items[0].time, 53)
  assert.equal(restored.items[0].favorite, true)
  assert.notEqual(restored.base, base)
  await library.invoke('forget', { id: roots[0].id })
  assert.equal((await fetch(restored.base + id)).status, 404)
  assert.equal((await library.invoke('list')).total, 0)
})
