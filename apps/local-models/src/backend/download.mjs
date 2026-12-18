import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat, statfs } from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'

export async function fileSize(file) {
  try {
    const entry = await stat(file)
    return entry.isFile() ? entry.size : 0
  } catch (error) {
    if (error.code === 'ENOENT') return 0
    throw error
  }
}

export async function sha256(file, signal) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file, { signal })) hash.update(chunk)
  return hash.digest('hex')
}

export async function downloadFile(item, destination, { signal, request = fetch }) {
  const folder = path.dirname(destination)
  await mkdir(folder, { recursive: true, mode: 0o700 })
  if (await fileSize(destination) === item.bytes) return
  const partial = destination + '.part'
  let offset = await fileSize(partial)
  if (offset > item.bytes) {
    await rm(partial)
    offset = 0
  }

  if (offset < item.bytes) {
    const { bavail, bsize } = await statfs(folder)
    if (bavail * bsize < item.bytes - offset) throw new Error('可用磁盘空间不足。')
    let failure
    for (const url of item.urls || [item.url]) {
      try {
        await transfer({ ...item, url }, partial, offset, signal, request)
        failure = null
        break
      } catch (error) {
        failure = error
        offset = await fileSize(partial)
        if (signal.aborted) throw error
      }
    }
    if (failure) throw failure
  }
  if (await fileSize(partial) !== item.bytes) throw new Error('下载中断，可继续下载。')
  if (await sha256(partial, signal) !== item.sha256) {
    await rm(partial)
    throw new Error('模型校验失败，请重新下载。')
  }
  signal.throwIfAborted()
  await rename(partial, destination)
}

async function transfer(item, partial, offset, signal, request) {
  const stalled = new AbortController()
  const transferSignal = AbortSignal.any([signal, stalled.signal])
  let timer
  const refresh = () => {
    clearTimeout(timer)
    timer = setTimeout(() => stalled.abort(), 30_000)
    timer.unref()
  }
  try {
    refresh()
    const response = await request(item.url, {
      headers: offset ? { Range: `bytes=${offset}-` } : {},
      signal: transferSignal,
    })
    if (new URL(response.url || item.url).protocol !== 'https:' || !response.body) {
      throw new Error('模型下载地址无效。')
    }
    if (response.status === 200) {
      offset = 0
    } else if (!offset || response.status !== 206 ||
      response.headers.get('content-range') !== `bytes ${offset}-${item.bytes - 1}/${item.bytes}`) {
      throw new Error(`模型来源返回 HTTP ${response.status} 或无效的下载范围。`)
    }
    let received = offset
    const count = new Transform({
      transform(chunk, _encoding, done) {
        refresh()
        received += chunk.length
        if (received > item.bytes) return done(new Error('下载大小与模型目录不符。'))
        done(null, chunk)
      },
    })
    await pipeline(response.body, count, createWriteStream(partial, { flags: offset ? 'a' : 'w', mode: 0o600 }), {
      signal: transferSignal,
    })
  } catch (error) {
    if (stalled.signal.aborted || error.message === 'fetch failed') throw new Error('模型下载连接中断，可继续下载。')
    if (error.code === 'ENOSPC') throw new Error('可用磁盘空间不足。')
    throw error
  } finally {
    clearTimeout(timer)
    stalled.abort()
  }
}
