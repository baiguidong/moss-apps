import { execFile } from 'node:child_process'
import { realpath, stat } from 'node:fs/promises'
import { join, parse } from 'node:path'
import { promisify } from 'node:util'
import { executable } from './native.mjs'

const run = promisify(execFile)
async function artwork(file) {
  const { dir, name } = parse(file)
  for (const base of [name + '-poster', name, 'poster', 'folder']) {
    for (const ext of ['.jpg','.jpeg','.png','.webp']) {
      const path = join(dir,base + ext)
      if (await realpath(path).catch(()=>null) !== path) continue
      const info = await stat(path).catch(()=>null)
      if (info?.isFile() && info.size < 20000000) return path
    }
  }
}

export function createPreviews(dir, checked, canReadCover) {
  const cache = new Map()
  const active = new Map()
  let bytes = 0
  const slots = [Promise.resolve(),Promise.resolve()]
  let slot = 0
  async function render(id, time, signal) {
    signal?.throwIfAborted()
    const item = await checked(id)
    if (!item.mime.startsWith('video/')) throw Error('需要视频文件')
    const cover = time == null && canReadCover(item) && await artwork(item.path)
    const file = cover || item.path
    const meta = await stat(file)
    const key = JSON.stringify([id,file,meta.ino,meta.mtimeMs,meta.size,time])
    if (cache.has(key)) {
      const result = cache.get(key)
      cache.delete(key)
      cache.set(key,result)
      return result
    }
    const bin = await executable(dir,'ffmpeg',signal)
    async function frame(input, seek) {
      const args = ['-v','error','-nostdin','-threads','2','-protocol_whitelist','file,pipe']
      if (seek) args.push('-ss',String(seek))
      args.push('-i',input,'-map','0:v:0','-frames:v','1','-an','-vf',
        'scale=480:720:force_original_aspect_ratio=decrease','-q:v','4','-f','image2pipe','-c:v','mjpeg','pipe:1')
      const {stdout} = await run(bin,args,{signal,encoding:'buffer',windowsHide:true,timeout:8000,maxBuffer:310000})
      if (!stdout.length) throw Error('视频没有可用画面')
      return 'data:image/jpeg;base64,' + stdout.toString('base64')
    }
    const image = await frame(file,cover ? 0 : time ?? 5).catch(async error=>{
      signal?.throwIfAborted()
      if (time != null) throw error
      return frame(item.path,0)
    })
    await checked(id)
    const output = {image, artwork:!!cover}
    cache.set(key,output)
    bytes += image.length
    while (bytes > 16*1024*1024) {
      const oldest = cache.keys().next().value
      bytes -= cache.get(oldest).image.length
      cache.delete(oldest)
    }
    return output
  }
  return ({id,time}, signal) => {
    const request = id + '/' + time
    if (!signal && active.has(request)) return active.get(request)
    const i = slot++ % slots.length
    const result = slots[i].then(()=>render(id,time,signal))
    if (!signal) active.set(request,result)
    slots[i] = result.catch(()=>{})
    return signal ? result : result.finally(()=>active.delete(request))
  }
}
