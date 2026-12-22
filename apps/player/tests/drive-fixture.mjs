import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function driveFixture(directory,video,audio) {
  const core=process.env.MOSS_CORE_ROOT || resolve(import.meta.dirname,'../../../../moss')
  const {CloudStorageHost}=await import(pathToFileURL(join(core,'ui/src/apps/cloud-storage.mjs')).href)
  const files=[
    {id:'film',kind:'file',name:'海岸航拍.webm',revision:'v1',size:video.length},
    {id:'song',kind:'file',name:'远岸.wav',revision:'v1',size:audio.length}
  ]
  const host=new CloudStorageHost({
    directory, getSettings:()=>({enterpriseAccount:{serverUrl:'http://drive.test',accessToken:'session'}}),
    resolveConnection:async()=>({serverUrl:'http://drive.test',userId:'u',orgId:'o',authToken:'token'}),
    authorizeApp:async()=>true,
    fetchImpl:async(url,init)=>{
      const {pathname,searchParams}=new URL(url)
      if(pathname.endsWith('/files')) {
        if(!searchParams.has('parentId')) return Response.json({files:[{id:'cinema',name:'旅行影像',kind:'folder'}]})
        return Response.json(searchParams.has('cursor')?{files:files.slice(1)}:{files:files.slice(0,1),nextCursor:'page2'})
      }
      const file=files.find(f=>pathname.includes('/files/'+f.id))
      if(!pathname.endsWith('/content')) return Response.json(file)
      const [a,b]=init.headers.range.slice(6).split('-').map(Number)
      const data=file.id==='film'?video:audio
      return new Response(data.subarray(a,b+1),{status:206,headers:{etag:'"v1"','content-length':b-a+1,'content-range':'bytes '+a+'-'+b+'/'+data.length}})
    }
  })
  const handle=host.handle.bind(host)
  return {
    host,
    request:(method,input)=>handle(method,input,{appId:'moss.player',instanceId:'default'})
  }
}
