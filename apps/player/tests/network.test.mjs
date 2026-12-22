import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { entries } from '../src/backend/network.mjs'
import { createLibrary } from '../src/backend/library.mjs'
import { davFixture } from './dav-fixture.mjs'

test('WebDAV validates access, lists only direct children and revokes Range playback', async t=>{
  const server=await davFixture(Buffer.from('0123456789'))
  const dir=await mkdtemp(join(tmpdir(),'player-dav-'))
  const library=await createLibrary(dir)
  t.after(async()=>{library.close();server.close();await rm(dir,{recursive:true,force:true})})
  const {invoke}=library
  assert.throws(()=>entries('<!DOCTYPE html><html/>'),/XML/)
  await assert.rejects(invoke('connect',{...server,url:'http://example.org'}),/HTTPS/)
  await assert.rejects(invoke('connect',{...server,password:'wrong'}),/登录失败/)
  await assert.rejects(invoke('connect',{...server,url:server.url.replace('dav','redirect')}),/302/)
  const root=await invoke('connect',server)
  assert.deepEqual(root.items.map(e=>e.name),['Movies','live.mp3'])
  const folder=await invoke('browse',{id:root.items[0].id})
  assert.equal(folder.parent,root.id)
  assert.equal(folder.items[0].name,'海边.webm')
  const {id}=folder.items[0]
  const {base}=await invoke('address',{id})
  const head=await fetch(base+id,{method:'HEAD'})
  assert.equal(head.headers.get('content-length'),'10')
  const r=await fetch(base+id,{headers:{range:'bytes=2-5'}})
  assert.equal(r.status,206)
  assert.equal(r.headers.get('content-range'),'bytes 2-5/10')
  assert.equal(await r.text(),'2345')
  assert.equal((await fetch(base+id,{headers:{range:'bytes=20-'}})).status,416)
  await invoke('disconnect')
  assert.equal((await fetch(base+id)).status,404)
  assert.equal((await invoke('browse')).offline,true)
  assert.equal((await invoke('list')).total,0)
})

test('article selection persists with progress and can be cleared offline',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'player-match-'))
  const path=join(dir,'movie.mp4')
  await writeFile(path,'123')
  let library=await createLibrary(dir)
  t.after(async()=>{library.close();await rm(dir,{recursive:true,force:true})})
  const mock=t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url.searchParams.get('q'),'影片')
    return Response.json({pages:[{title:'电影',excerpt:'<span>影片</span>',key:'电影'}]})
  })
  await library.invoke('pick',{kind:'file'},{host:{request:async()=>({paths:[path]})}})
  const {id}=(await library.invoke('list')).items[0]
  assert.equal(mock.mock.callCount(),0)
  const {token}=(await library.invoke('search',{query:'影片'})).items[0]
  await assert.rejects(library.invoke('match',{id,token:'expired'}),/过期/)
  await library.invoke('match',{id,token})
  await library.invoke('save',{id,time:3,duration:5})
  library.close()
  library=await createLibrary(dir)
  const item=(await library.invoke('list')).items[0]
  assert.equal(item.article.summary,'影片')
  assert.equal(item.time,3)
  await library.invoke('match',{id})
  assert.equal((await library.invoke('list')).items[0].article,null)
  assert.equal(mock.mock.callCount(),1)
})

test('WebDAV resumes after restart, separates accounts and revisions, clears completed video',async t=>{
  const server=await davFixture(Buffer.from('test-video'))
  const dir=await mkdtemp(join(tmpdir(),'remote-resume-'))
  let library=await createLibrary(dir)
  t.after(async()=>{library.close();server.close();await rm(dir,{recursive:true,force:true})})
  const call=(name,input)=>library.invoke(name,input)
  async function open(username='player') {
    const root=await call('connect',{...server,username})
    return (await call('browse',{id:root.items[0].id})).items[0]
  }
  const first=await open()
  await call('save',{id:first.id,time:17,duration:60})
  library.close()
  library=await createLibrary(dir)
  assert.equal((await open('other')).time,undefined)
  const second=await open()
  assert.notEqual(first.id,second.id)
  assert.equal(second.time,17)
  assert.equal(second.duration,60)
  await call('preferences',{resume:false})
  await call('save',{id:second.id,time:25,duration:60})
  assert.equal((await call('position',{id:second.id})).time,17)
  await call('preferences',{resume:true})
  await call('save',{id:second.id,time:0,duration:60})
  assert.equal((await call('position',{id:second.id})).time,0)
  await call('save',{id:second.id,time:32,duration:60})
  await call('position',{id:second.id,clear:true})
  assert.equal((await open()).time,undefined)
  await call('save',{id:(await open()).id,time:41,duration:60})
  server.replace()
  assert.equal((await open()).time,undefined)
  assert.equal((await call('list')).total,0)
})
