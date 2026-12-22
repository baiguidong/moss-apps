import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEpisode, seriesQueue } from '../src/episodes.mjs'
import { openCatalog } from '../src/backend/catalog.mjs'
import { playbackCommand } from '../src/backend/native.mjs'

test('legacy import, cache invalidation, restart and incremental progress',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'player-index-'))
  const old=join(dir,'library.json')
  const item={id:'id',path:'demo.mp4'}
  const json=JSON.stringify({roots:['media'],items:[item],progress:{id:{favorite:true,time:2}},preferences:{speed:1.5}})
  await writeFile(old,json)
  let store=await openCatalog(dir)
  t.after(async()=>{store.close();await rm(dir,{recursive:true,force:true})})
  assert.equal(store.data.progress.id.time,2)
  assert.equal(store.data.preferences.speed,1.5)
  store.save('id',{time:95})
  let read=0
  const probe=()=>({n:++read})
  assert.equal((await store.inspect(item,'one',probe)).n,1)
  store.close()
  store=await openCatalog(dir)
  assert.equal(store.data.progress.id.time,95)
  assert.equal(store.data.progress.id.favorite,true)
  assert.equal((await store.inspect(item,'one',probe)).n,1)
  assert.equal((await store.inspect(item,'two',probe)).n,2)
  assert.equal(await readFile(old,'utf8'),json)
})

test('episode names, seasons and separate series in a single source',()=>{
  const entries=['潮汐.S02E03.mkv','云海.S01E01.mp4','潮汐 第1季第12集.mp4','潮汐 EP02.mkv','影片 2024.mp4']
    .map(name=>({name,episode:parseEpisode(name),sources:['root']}))
  assert.deepEqual(seriesQueue(entries[0],entries).map(x=>x.episode.number),[2,12,3])
  assert.equal(parseEpisode('S02E01.mp4','Season 2','潮汐').title,'潮汐')
  assert.equal(entries.at(-1).episode,undefined)
})

test('native controls reject unsupported commands and invalid values',()=>{
  assert.throws(()=>playbackCommand({command:'volume',value:500}))
  assert.throws(()=>playbackCommand({command:'pause-any'}))
  assert.deepEqual(playbackCommand({command:'subtitle',value:0}),['set_property','sid','no'])
})
