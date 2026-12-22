import { open, realpath } from 'node:fs/promises'
import { extname } from 'node:path'
import { SaxesParser } from 'saxes'

async function sidecar(path,limit) {
  try {
    if (await realpath(path)!==path) return
    const handle=await open(path,'r')
    try {
      const info=await handle.stat()
      if (!info.isFile() || info.size>limit) return
      const buffer=Buffer.alloc(info.size)
      const {bytesRead}=await handle.read(buffer,0,info.size,0)
      return buffer.toString('utf8',0,bytesRead)
    } finally {await handle.close()}
  } catch {return}
}

export async function readNfo(path) {
  const xml=await sidecar(path,512*1024)
  if (!xml) return
  const parser=new SaxesParser()
  const data={genres:[]}
  const stack=[]
  let value=''
  parser.on('doctype',()=>{throw Error('DTD')})
  parser.on('opentag',tag=>{stack.push(tag.name);value=''})
  const append=text=>{if(value.length<1000)value+=text.slice(0,1000)}
  parser.on('text',append)
  parser.on('cdata',append)
  parser.on('closetag',()=>{
    const name=stack.pop()
    if(stack.length!==1) return
    const text=value.trim()
    if(!text) return
    if(name==='title') data.title=text.slice(0,120)
    if(name==='plot') data.plot=text.slice(0,480)
    if(name==='genre' && data.genres.length<8) data.genres.push(text.slice(0,32))
    if(name==='year' && /^\d{4}$/.test(text)) data.year=text
    if(name==='rating' && Number(text)>0 && Number(text)<=10) data.rating=Number(text)
  })
  try {parser.write(xml).close();return data} catch {return}
}

export async function subtitleMatches(path,query,offset=0) {
  const stem=path.slice(0,-extname(path).length)
  const text=await sidecar(stem+'.srt',2097152) || await sidecar(stem+'.vtt',2097152)
  if(!text) return {items:[]}
  const items=[]
  const words=query.trim().toLowerCase()
  const blocks=text.replace(/\r/g,'').split(/\n[ \t]*\n+/)
  for(let i=offset;i<blocks.length;i++) {
    const match=/(?:^|\n)(?:(\d{1,3}):)?(\d\d):(\d\d)[,.](\d{3})\s*-->[^\n]*\n([\s\S]+)/.exec(blocks[i])
    if(!match) continue
    const line=match[5].replace(/<[^>]*>/g,'').replace(/\s+/g,' ').trim()
    if(!line.toLowerCase().includes(words)) continue
    const time=Number(match[1]||0)*3600+Number(match[2])*60+Number(match[3])+Number(match[4])/1000
    items.push({time,text:line.slice(0,220)})
    if(items.length===30) return {items,nextOffset:i+1}
  }
  return {items}
}
