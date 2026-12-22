import { SaxesParser } from 'saxes'
import { createHash, randomUUID } from 'node:crypto'
import { extname } from 'node:path'
import { pipeline } from 'node:stream/promises'

async function read(response,limit) {
  const parts=[]
  let total=0
  for await (const chunk of response.body) {
    total+=chunk.length
    if(total>limit) throw Error('响应过大，请选择更小的目录')
    parts.push(chunk)
  }
  return Buffer.concat(parts).toString('utf8')
}

export function entries(xml,parent,mime) {
  const parser=new SaxesParser({xmlns:true})
  const files=new Map()
  let record, field, valid=false
  parser.on('doctype',()=>{throw Error('不支持的 XML 文档')})
  parser.on('opentag',tag=>{
    if(tag.local==='multistatus') valid=true
    if(tag.local==='response') record={}
    if(!record) return
    if(tag.local==='collection') record.folder=true
    if(['href','getcontentlength','getetag','getlastmodified'].includes(tag.local)) field=tag.local
  })
  const append=text=>{if(record && field) record[field]=(record[field]||'')+text}
  parser.on('text',append)
  parser.on('cdata',append)
  parser.on('closetag',tag=>{
    field=null
    if(tag.local!=='response' || !record?.href) return
    const row=record
    record=null
    let url,name
    try {
      url=new URL(row.href.trim(),parent)
      if(url.origin!==parent.origin || url.username || url.password || url.search || url.hash ||
         !url.pathname.startsWith(parent.pathname)) return
      name=decodeURIComponent(url.pathname.slice(parent.pathname.length).replace(/\/$/,''))
    } catch {return}
    if(!name || /[\\/\x00-\x1f]|%[0-9a-f]{2}/i.test(name) || name.startsWith('.')) return
    const folder=!!row.folder || url.pathname.endsWith('/')
    if(folder && !url.pathname.endsWith('/')) url.pathname+='/'
    const type=mime.get(extname(name).toLowerCase())
    if(!folder && !type) return
    files.set(url.href,{name,folder,mime:type,url,version:(row.getetag || row.getlastmodified || '').trim(),size:Number(row.getcontentlength)||0})
  })
  parser.write(xml).close()
  if(!valid) throw Error('无法识别 WebDAV 响应')
  return [...files.values()]
}

export function webdav(mime, progress = () => undefined) {
  let session
  function disconnect() {
    session?.abort.abort()
    session=null
  }
  async function list(s,node) {
    const response=await fetch(node.url,{
      method:'PROPFIND',redirect:'manual',
      headers:{...s.headers,Depth:'1','Content-Type':'application/xml; charset=utf-8'},
      body:'<d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getetag/><d:getlastmodified/></d:prop></d:propfind>',
      signal:AbortSignal.any([s.abort.signal,AbortSignal.timeout(15000)])
    })
    if(response.status!==207) {
      await response.body?.cancel()
      throw Error([401,403].includes(response.status)?'登录失败或没有读取权限':'请检查 WebDAV 目录地址，HTTP '+response.status)
    }
    const rows=entries(await read(response,4*1024*1024),node.url,mime)
    if(rows.length>1800) throw Error('该目录超过 1800 项，请选择子目录')
    const items=rows.map(entry=>{
      const kind=entry.folder?'folder':entry.mime.split('/')[0]
      // URLs and credentials stay in this session. Only the opaque identity reaches SQLite.
      const identity=kind==='video' ? createHash('sha256').update(JSON.stringify([
        s.username,entry.url.href,entry.size,entry.version
      ])).digest('hex') : undefined
      const old=s.ids.get(entry.url.href)
      if(old && s.nodes.get(old)?.identity!==identity) s.nodes.delete(old)
      const id=old && s.nodes.has(old)?old:randomUUID()
      s.ids.set(entry.url.href,id)
      s.nodes.set(id,{...entry,id,identity,parent:node.id})
      return {id,name:entry.name,size:entry.size,kind,...(identity && progress(identity))}
    })
    return {id:node.id,parent:node.parent,name:node.name,items}
  }
  return {
    disconnect,
    get(id) {
      const entry=session?.nodes.get(id)
      return entry && !entry.folder ? {id,mime:entry.mime,remote:true,identity:entry.identity} : null
    },
    async connect({url,username='',password=''}) {
      let root
      try { root=new URL(url) } catch { throw Error('请输入有效的 WebDAV 地址') }
      if(!['https:','http:'].includes(root.protocol)||root.username||root.password||root.search||root.hash)
        throw Error('请填写不含凭据或查询参数的目录地址')
      if((username||password) && root.protocol!=='https:' && !['127.0.0.1','localhost','[::1]'].includes(root.hostname))
        throw Error('账号登录需要 HTTPS')
      if(username.includes(':') || (password && !username)) throw Error('请检查用户名')
      if(!root.pathname.endsWith('/')) root.pathname+='/'
      const headers=username?{Authorization:'Basic '+Buffer.from(username+':'+password).toString('base64')}:{}
      const node={id:randomUUID(),folder:true,url:root,name:root.host}
      const next={root:node,username,headers,abort:new AbortController(),ids:new Map(),nodes:new Map([[node.id,node]])}
      const result=await list(next,node)
      disconnect()
      session=next
      return result
    },
    async browse({id}) {
      if(!session && !id) return {offline:true}
      const node=id?session?.nodes.get(id):session?.root
      if(!node?.folder) throw Error('连接已结束，请重新连接')
      return list(session,node)
    },
    async stream(item,req,res) {
      const node=session?.nodes.get(item.id)
      if(!node || node.folder) return res.writeHead(404).end()
      const controller=new AbortController()
      res.once('close',()=>controller.abort())
      const headers={...session.headers,'Accept-Encoding':'identity'}
      if(req.headers.range) {
        if(!/^bytes=\d*-\d*$/.test(req.headers.range)) return res.writeHead(416).end()
        headers.Range=req.headers.range
      }
      const timer=setTimeout(()=>controller.abort(),20000)
      let upstream
      try {
        upstream=await fetch(node.url,{method:req.method,headers,redirect:'manual',
          signal:AbortSignal.any([session.abort.signal,controller.signal])})
      } finally {clearTimeout(timer)}
      if(![200,206,416].includes(upstream.status)) {
        await upstream.body?.cancel()
        return res.writeHead(502).end()
      }
      const outgoing={'Content-Type':node.mime,'Access-Control-Allow-Origin':'*','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}
      for(const key of ['content-length','content-range','accept-ranges']) {
        if(upstream.headers.has(key)) outgoing[key]=upstream.headers.get(key)
      }
      res.writeHead(upstream.status,outgoing)
      if(!upstream.body) return res.end()
      await pipeline(upstream.body,res)
    }
  }
}

export async function searchArticles(query) {
  const term=query.trim()
  if(!term) throw Error('请输入片名')
  const url=new URL('https://api.wikimedia.org/core/v1/wikipedia/zh/search/page')
  url.search=new URLSearchParams({q:term,limit:6}).toString()
  const r=await fetch(url,{headers:{'User-Agent':'MossPlayer/1.0 (https://github.com/baiguidong/moss-apps)'},signal:AbortSignal.timeout(10000)})
  if(!r.ok) throw Error('在线资料暂时不可用，HTTP '+r.status)
  const {pages}=JSON.parse(await read(r,500000))
  return pages.map(page=>({
    title:page.title.slice(0,120), url:'https://zh.wikipedia.org/wiki/'+encodeURIComponent(page.key),
    summary:(page.excerpt || page.description || '').replace(/<[^>]*>/g,'').replaceAll('&amp;','&').replaceAll('&quot;','"').slice(0,500)
  }))
}
