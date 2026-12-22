import { createHash } from 'node:crypto'
import { extname } from 'node:path'

export function createDrive(mime,catalog) {
  const files = new Map()
  const leases = new Map()
  const identity = (file)=>createHash('sha256').update(JSON.stringify(['moss.drive',file.id,file.revision])).digest('hex')
  const call = (ctx,method,input)=>ctx.host.request('moss.cloud-storage/v1',method,input,{timeoutMs:30000,signal:ctx.signal})
  async function release(id,ctx) {
    const lease=leases.get(id)
    if(!lease) return
    leases.delete(id)
    const {streamId}=await lease
    await call(ctx,'streams.close',{streamId})
  }
  return {
    get:id=>files.get(id),
    release,
    async list(input,ctx) {
      let page
      try { page=await call(ctx,'files.list',{...input,limit:200}) }
      catch {throw Error('无法读取 Moss 云盘，请检查登录状态和云存储权限')}
      const items=[]
      for (const file of page.files) {
        if(file.kind==='folder') {
          items.push({id:file.id,name:file.name,kind:'folder'})
          continue
        }
        const type=mime.get(extname(file.name).toLowerCase())
        if(!type || !file.size) continue
        const kind=type.split('/')[0]
        const id=identity(file)
        const key=kind==='video'?id:undefined
        files.set(id,{id,remote:true,identity:key,fileId:file.id,revision:file.revision})
        items.push({id,name:file.name,size:file.size,kind,...(key && catalog.remoteProgress(key))})
      }
      return {items,nextCursor:page.nextCursor}
    },
    async address(id,ctx) {
      const {fileId,revision}=files.get(id)
      if(!leases.has(id)) leases.set(id,call(ctx,'streams.open',{fileId,revision}))
      try {
        const {url}=await leases.get(id)
        if(!/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{64}$/.test(url)) throw Error('invalid stream')
        return url
      } catch {
        leases.delete(id)
        throw Error('云盘播放地址不可用，请刷新目录并确认 Moss 桌面端已支持云盘直放')
      }
    }
  }
}
