import { readNfo, subtitleMatches } from './sidecars.mjs'
import { createDrive } from './drive.mjs'
import { createSync } from './sync.mjs'
import { webdav, searchArticles } from './network.mjs'
import { randomUUID } from 'node:crypto'
import { createPreviews } from './preview.mjs'
import { observeSources } from './watch.mjs'
import { parseEpisode } from '../episodes.mjs'
import { inspect, nativePlayer } from './native.mjs'
import { openCatalog } from './catalog.mjs'
import { mkdir, readdir, realpath, stat, lstat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { basename, dirname, extname, join } from 'node:path'
import { serveMedia } from './stream.mjs'

const mime = new Map(Object.entries({
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.avi':'video/x-msvideo', '.flv':'video/x-flv', '.ts':'video/mp2t', '.m2ts':'video/mp2t',
  '.wmv':'video/x-ms-wmv', '.mpg':'video/mpeg', '.mpeg':'video/mpeg', '.mka':'audio/x-matroska',
  '.aiff':'audio/aiff', '.ape':'audio/ape', '.alac':'audio/alac', '.wma':'audio/x-ms-wma',
  '.mkv': 'video/x-matroska', '.ogv': 'video/ogg', '.mp3': 'audio/mpeg', '.aac': 'audio/aac',
  '.m4a': 'audio/mp4', '.flac': 'audio/flac', '.opus': 'audio/ogg', '.ogg': 'audio/ogg', '.wav': 'audio/wav'
}))
const key = path => createHash('sha256').update(path).digest('hex').slice(0, 32)

async function scan(path, items, source, signal) {
  signal?.throwIfAborted()
  if (await realpath(path) !== path) throw new Error('来源路径已改变，请重新选择')
  const info = await stat(path)
  if (info.isDirectory()) {
    const children=await readdir(path, { withFileTypes: true })
    const nfo=new Map(children.filter(e=>e.isFile() && /\.nfo$/i.test(e.name)).map(e=>[e.name.toLowerCase(),e.name]))
    for (const entry of children) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
      if (entry.isDirectory() || (entry.isFile() && mime.has(extname(entry.name).toLowerCase()))) {
        const child=join(path,entry.name)
        await scan(child, items, source, signal)
        if(entry.isFile() && nfo.size) {
          const file=items.get(key(child))
          const side=nfo.get(entry.name.replace(/\.[^.]+$/,'.nfo').toLowerCase())
          if(file?.mime.startsWith('video/') && side) file.nfo=await readNfo(join(path,side))
        }
      }
    }
    return
  }
  const type = mime.get(extname(path).toLowerCase())
  if (!info.isFile() || !type || !info.size) return
  const id = key(path)
  const item = items.get(id) || { path, id, sources: [], mime: type, ino: info.ino, dev: info.dev, size: info.size, birthtimeMs: info.birthtimeMs }
  item.sources.push(source)
  items.set(id, item)
}

export async function createLibrary(dir) {
  await mkdir(dir, { recursive: true })
  const catalog = await openCatalog(dir)
  const { data } = catalog
  let items = new Map(data.items.map(item => [item.id, item]))
  const sync=createSync(catalog)
  const dav = webdav(mime,catalog.remoteProgress)
  const drive=createDrive(mime,catalog)
  const remoteItem=id=>dav.get(id)||drive.get(id)
  const matches = new Map()
  const stream = await serveMedia(id => items.get(id) || dav.get(id),dav)
  let closed = false
  function savePosition(id,time,duration) {
    if(closed || !Number.isFinite(time) || time<0 || !Number.isFinite(duration) || duration<=0) return
    const remote = remoteItem(id)
    if(remote?.identity && data.preferences.resume!==false) catalog.saveRemote(remote.identity,time,duration,!drive.get(id))
    else if(items.has(id)) catalog.save(id,{time,duration,updated:Date.now()})
  }
  const player = nativePlayer(dir, savePosition)
  async function checked(id) {
    const item = items.get(id)
    if (item && await realpath(item.path).catch(()=>null) === item.path) {
      const info = await stat(item.path)
      if (info.ino === item.ino && info.dev === item.dev && info.isFile()) return item
    }
    throw Error('文件已移动、被替换或不可用，请刷新媒体库')
  }
  const previews = createPreviews(dir,checked, item =>
    data.roots.some(root => root !== item.path && item.sources.includes(key(root))))
  const dirty = new Set(data.roots)
  const observer = observeSources(root=>dirty.add(root))
  await observer.sync(data.roots)
  async function replace(roots, next) {
    catalog.replace(roots, next)
    items = next
    await observer.sync(roots)
  }
  async function action(name, input, ctx) {
    switch (name) {
      case 'find': {
        const term=(input.query||'').trim().toLowerCase()
        return {items:data.items.filter(item=>{
          const saved=data.progress[item.id]||{}
          return (!input.resume || saved.time>0) && (!input.kind || item.mime.startsWith(input.kind+'/')) &&
            [basename(item.path),item.nfo?.title,saved.article?.title,...(item.nfo?.genres||[])].join(' ').toLowerCase().includes(term)
        }).sort((a,b)=>(data.progress[b.id]?.updated||0)-(data.progress[a.id]?.updated||0)).slice(0,30).map(item=>{
          const saved=data.progress[item.id]||{}
          return {id:item.id,kind:item.mime.split('/')[0],title:saved.article?.title||item.nfo?.title||basename(item.path),
            time:saved.time||0,duration:saved.duration||0,year:item.nfo?.year,rating:item.nfo?.rating}
        })}
      }
      case 'captions': {
        const file=await checked(input.id)
        if(!file.mime.startsWith('video/') || !data.roots.some(root=>root!==file.path && file.sources.includes(key(root))))
          throw Error('请添加字幕所在的视频文件夹')
        return subtitleMatches(file.path,input.query||'',input.offset)
      }
      case 'start': {
        const file=await checked(input.id)
        const time=input.time ?? data.progress[input.id]?.time ?? 0
        await player.play(file,{time,speed:data.preferences.speed||1})
        return {id:file.id,time,title:basename(file.path)}
      }
      case 'drive': return drive.list(input,ctx)
      case 'release':
        await drive.release(input.id,ctx)
        return {}
      case 'sync': return sync(input,ctx)
      case 'connect':
        if(dav.get(player.status().id)) player.stop()
        {
          const result=await dav.connect(input)
          if(input.remember) {
            const url=new URL(input.url)
            if(!url.pathname.endsWith('/')) url.pathname+='/'
            const username=input.username||''
            const id=key(JSON.stringify([url.href,username]))
            const saved=data.preferences.servers||[]
            catalog.configure({servers:[{id,url:url.href,username},...saved.filter(s=>s.id!==id)].slice(0,20)})
          }
          return result
        }
      case 'servers': {
        const saved=data.preferences.servers||[]
        if(input.remove) catalog.configure({servers:saved.filter(s=>s.id!==input.remove)})
        return {servers:data.preferences.servers||[]}
      }
      case 'positions': {
        const values={}
        for(const id of input.ids) {
          const identity=remoteItem(id)?.identity
          if(identity) values[id]=catalog.remoteProgress(identity) || {time:0,duration:0,updated:0}
        }
        return {items:values}
      }
      case 'position': {
        const entry = remoteItem(input.id)
        if (!entry?.identity) throw Error('请重新打开 WebDAV 目录')
        if(input.clear) catalog.saveRemote(entry.identity,0,0,!drive.get(input.id))
        return catalog.remoteProgress(entry.identity) || {time:0,duration:0,updated:0}
      }
      case 'browse': return dav.browse(input)
      case 'disconnect':
        if (dav.get(player.status().id)) player.stop()
        dav.disconnect()
        return {}
      case 'search': {
        const result = await searchArticles(input.query)
        if (matches.size>60) matches.clear()
        return {items:result.map(article=>{
          const token=randomUUID()
          matches.set(token,article)
          return {token,...article}
        })}
      }
      case 'match': {
        if (!items.has(input.id)) throw Error('媒体已移除')
        const article=input.token ? matches.get(input.token) : null
        if(input.token && !article) throw Error('搜索结果已过期，请重新搜索')
        catalog.save(input.id,{article})
        return {article}
      }
      case 'preview': return previews(input,ctx.signal)
      case 'changes': {
        if (!dirty.size) return { changed:false, base:stream.base }
        const pendingRoots = [...dirty].filter(root=>data.roots.includes(root))
        dirty.clear()
        const found = new Map()
        const revised = new Set()
        const missing = []
        for (const root of pendingRoots) {
          const batch = new Map()
          try {
            if (!(await lstat(root)).isDirectory()) continue
            await scan(root,batch,key(root),ctx.signal)
            revised.add(key(root))
            for (const [id,item] of batch) {
              if (found.has(id)) found.get(id).sources.push(...item.sources)
              else found.set(id,item)
            }
          } catch {
            missing.push(basename(root))
          }
        }
        if (revised.size) {
          for (const item of items.values()) {
            const sources = item.sources.filter(id=>!revised.has(id))
            if (!sources.length) continue
            if (found.has(item.id)) found.get(item.id).sources.push(...sources)
            else found.set(item.id,{...item,sources})
          }
          await replace(data.roots,found)
        }
        return { changed:!!revised.size, base:stream.base, missing }
      }
      case 'preferences':
        catalog.configure(input)
        return {}
      case 'control': return player.control(input)
      case 'status': return player.status()
      case 'address':
        if(drive.get(input.id)) return {url:await drive.address(input.id,ctx)}
        if(!dav.get(input.id)) await checked(input.id)
        return { base:stream.base }
      case 'native': {
        const file=drive.get(input.id)
        if(file) return player.play({...file,path:await drive.address(input.id,ctx)},input)
        const remote=dav.get(input.id)
        return player.play(remote ? {...remote,path:stream.base+input.id} : await checked(input.id),input)
      }
      case 'inspect': {
        const item = await checked(input.id)
        const info = await stat(item.path)
        const lyric = item.mime.startsWith('audio/') ? await lstat(item.path.replace(/\.[^.]+$/,'.lrc')).catch(()=>null) : null
        const version = [info.ino,info.size,info.mtimeMs,lyric?.mtimeMs,lyric?.size].join('/')
        return catalog.inspect(item,version,()=>inspect(dir,item,ctx.signal))
      }
      case 'pick': {
        const { paths } = await ctx.host.request('moss.local-files/v1', 'pick',
          { kind: input.kind, multiple: true }, { signal: ctx.signal, timeoutMs: 290000 })
        if (!paths.length) return { canceled: true }
        const roots = [...new Set(await Promise.all(paths.map(p => realpath(p))))]
        const found = new Map()
        for (const root of roots) await scan(root, found, key(root), ctx.signal)
        if (!found.size) throw new Error('所选来源没有可导入的音视频文件')
        for (const item of items.values()) {
          const remaining = item.sources.filter(id => !roots.some(path => key(path) === id))
          if (!remaining.length) continue
          if (found.has(item.id)) found.get(item.id).sources.push(...remaining)
          else found.set(item.id, { ...item, sources: remaining })
        }
        await replace([...new Set([...data.roots, ...roots])], found)
        return {}
      }
      case 'refresh': {
        const next = new Map()
        for (const root of data.roots) await scan(root, next, key(root), ctx.signal)
        await replace(data.roots, next)
        return {}
      }
      case 'forget': {
        const next = new Map()
        for (const item of items.values()) {
          const sources = item.sources.filter(id => id !== input.id)
          if (sources.length) next.set(item.id, { ...item, sources })
        }
        await replace(data.roots.filter(root => key(root) !== input.id), next)
        return {}
      }
      case 'list': {
        const offset = input.offset || 0
        return { preferences:data.preferences || {}, base: stream.base, total: items.size,
          roots: offset ? [] : data.roots.map(root => ({ id: key(root), title: basename(root) || root })),
          items: data.items.slice(offset, offset + 120).map(({ path, mime, id, sources, size, nfo }) => ({
            id, sources, size, nfo, name: basename(path), album: basename(dirname(path)), kind: mime.split('/')[0],
            episode: mime.startsWith('video/') ? parseEpisode(basename(path),basename(dirname(path)),basename(dirname(dirname(path)))) : undefined,
            ...data.progress[id]
          })) }
      }
      case 'save': {
        const { id, favorite, time, duration } = input
        if (remoteItem(id)?.identity) {
          savePosition(id,time,duration)
          return {}
        }
        if (!items.has(id)) throw new Error('媒体已移除')
        const patch = { ...(favorite != null && { favorite }), ...(time != null && { time, duration, updated: Date.now() }) }
        catalog.save(id,patch)
        return {}
      }
      default: throw new Error('未知操作')
    }
  }
  let pending = Promise.resolve()
  function invoke(name, input = {}, ctx = {}) {
      if (['drive','sync','inspect','address','status','control','preview','search','browse'].includes(name)) return action(name,input,ctx)
      const next = pending.then(() => action(name, input, ctx))
      pending = next.catch(() => {})
      return next
  }
  return { invoke, close() { player.stop(); closed = true; dav.disconnect(); observer.close(); stream.close(); catalog.close() } }
}
