import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openCatalog } from '../src/backend/catalog.mjs'
import { createSync } from '../src/backend/sync.mjs'

test('two devices merge offline progress, conflict, deletion and account change',async t=>{
  const root=await mkdtemp(join(tmpdir(),'player-sync-'))
  const catalogs=[]
  t.after(async()=>{for(const catalog of catalogs) catalog.close();await rm(root,{recursive:true,force:true})})
  let document='{}',revision='',account='a'.repeat(64),offline=false,conflict=false,calls=0
  const ctx={host:{async request(protocol,method,input){
    calls++
    assert.equal(protocol,'moss.cloud-storage/v1')
    if(offline) throw Error('offline')
    if(input.account && input.account!==account) throw Error('ACCOUNT_CHANGED')
    if(method==='state.put') {
      if(conflict) {
        conflict=false
        revision='conflict'
        document=JSON.stringify({version:1,rows:[['3'.repeat(64),1000,4000,Date.now()]]})
        throw Error('REVISION_CHANGED')
      }
      assert.equal(revision,input.revision)
      revision='r'+calls
      document=input.document
    }
    return {document,revision,account}
  }}}
  async function device(name) {
    const dir=join(root,name)
    await mkdir(dir,{recursive:true})
    const catalog=await openCatalog(dir)
    catalogs.push(catalog)
    const sync=createSync(catalog)
    return {catalog,run:(mode='now')=>sync({mode},ctx)}
  }
  const a=await device('a'),b=await device('b')
  const id='1'.repeat(64)
  a.catalog.saveRemote('2'.repeat(64),2,10)
  await a.run()
  assert.equal(calls,0)
  await a.run('enable')
  assert.equal(document,'{}')
  offline=true
  a.catalog.saveRemote(id,35.25,120)
  await assert.rejects(a.run(),/同步未完成/)
  offline=false
  a.catalog.close()
  catalogs.shift()
  const restored=await device('a')
  conflict=true
  await restored.run()
  assert.equal(JSON.parse(document).rows.length,2)
  await b.run('enable')
  assert.equal(b.catalog.remoteProgress(id).time,35.25)
  b.catalog.saveRemote(id,0,0)
  await b.run()
  await restored.run()
  assert.equal(restored.catalog.remoteProgress(id),undefined)
  account='b'.repeat(64)
  await assert.rejects(restored.run(),/账号已切换/)
  assert.equal(restored.catalog.syncAccount(),'')
  await b.run('disable')
  const count=calls
  await b.run()
  assert.equal(calls,count)
})
