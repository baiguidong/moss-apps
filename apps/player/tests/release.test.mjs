import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createLibrary } from '../src/backend/library.mjs'
import { davFixture } from './dav-fixture.mjs'

test('folder NFO and timed subtitle tools respect single-file selection',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'player-tools-'))
  const library=await createLibrary(join(dir,'database'))
  t.after(async()=>{library.close();await rm(dir,{recursive:true,force:true})})
  const folder=join(dir,'local')
  await mkdir(folder)
  const movie=join(folder,'clip.mp4')
  await writeFile(movie,'movie')
  await writeFile(join(folder,'clip.nfo'),'<movie><title>海浪</title><year>2026</year><genre>纪录片</genre><rating>8.5</rating></movie>')
  await writeFile(join(folder,'clip.srt'),'1\r\n00:01:03,250 --> 00:01:09,110\r\n浪花飞溅\r\n')
  const {invoke}=library
  const pick=(path,kind)=>invoke('pick',{kind},{host:{request:async()=>({paths:[path]})}})
  await pick(movie,'file')
  const {id}=(await invoke('find')).items[0]
  await assert.rejects(invoke('captions',{id}),/文件夹/)
  assert.equal((await invoke('find',{query:'海浪'})).items.length,0)
  await pick(folder,'directory')
  const found=await invoke('find',{query:'纪录片'})
  assert.equal(found.items[0].title,'海浪')
  assert.equal(JSON.stringify(found).includes(dir),false)
  assert.deepEqual((await invoke('captions',{id,query:'浪花'})).items,[{time:63.25,text:'浪花飞溅'}])
  await invoke('save',{id,time:12,duration:90})
  assert.equal((await invoke('find',{resume:true})).items[0].time,12)
  await assert.rejects(invoke('start',{id:'missing'}),/文件/)
})

test('WebDAV bookmarks are opt-in, deduplicated and exclude secrets',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'player-server-'))
  const server=await davFixture(Buffer.from('data'))
  let library=await createLibrary(dir)
  t.after(async()=>{library.close();server.close();await rm(dir,{recursive:true,force:true})})
  await library.invoke('connect',server)
  assert.equal((await library.invoke('servers')).servers.length,0)
  for(let i=0;i<2;i++) await library.invoke('connect',{...server,remember:true})
  library.close()
  library=await createLibrary(dir)
  const {servers}=await library.invoke('servers')
  assert.equal(servers.length,1)
  assert.deepEqual(Object.keys(servers[0]).sort(),['id','url','username'])
  assert.equal((await library.invoke('servers',{remove:servers[0].id})).servers.length,0)
})
