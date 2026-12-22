import { createServer } from 'node:http'
import { byteRange } from '../src/backend/stream.mjs'

export async function davFixture(data) {
  let version='v1'
  const file='/dav/Movies/'+encodeURIComponent('海边.webm')
  const response=(path,folder=false)=>'<d:response><d:href>'+path+'</d:href><d:propstat><d:prop>'+
    (folder?'<d:resourcetype><d:collection/></d:resourcetype>':'<d:getetag>'+version+'</d:getetag><d:getcontentlength>'+data.length+'</d:getcontentlength>')+
    '</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>'
  const server=createServer((req,res)=>{
    if(!['player:test','other:test'].some(pair=>req.headers.authorization==='Basic '+Buffer.from(pair).toString('base64'))) return res.writeHead(401).end()
    if(req.url==='/redirect/') return res.writeHead(302,{location:'/dav/'}).end()
    if(req.method==='PROPFIND' && req.headers.depth==='1') {
      const listing=req.url==='/dav/'?response('/dav/Movies',true)+response('/dav/live.mp3')+
        response('/dav/../hidden.mp4')+response('/dav/%2fescape.mp4')+response('https://example.org/dav/out.mp4'):
        response(file)
      return res.writeHead(207,{'Content-Type':'application/xml'}).end('<d:multistatus xmlns:d="DAV:">'+
        response(req.url,true)+listing+'</d:multistatus>')
    }
    if(req.url!==file) return res.writeHead(404).end()
    const range=byteRange(req.headers.range,data.length)
    if(!range) return res.writeHead(416,{'Content-Range':'bytes */'+data.length}).end()
    const {start,end}=range
    if(req.headers.range) res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+data.length)
    res.writeHead(req.headers.range?206:200,{'Content-Length':end-start+1,'Accept-Ranges':'bytes'})
    res.end(data.subarray(start,end+1))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  return {url:'http://127.0.0.1:'+server.address().port+'/dav/',username:'player',password:'test',
    replace(){version='v2'},
    close(){server.close();server.closeAllConnections()}}
}
