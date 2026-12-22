const limit = 800
function decode(document) {
  const state = JSON.parse(document)
  if (state && Object.getPrototypeOf(state)===Object.prototype && !Object.keys(state).length) return []
  if (state?.version !== 1 || !Array.isArray(state.rows) || state.rows.length>limit) throw Error('invalid')
  for (const row of state.rows) {
    if (!Array.isArray(row) || row.length!==4) throw Error('invalid')
    const [id,time,duration,updated]=row
    if (typeof id!=='string' || !/^[a-f0-9]{64}$/.test(id) ||
        ![time,duration,updated].every(n=>Number.isSafeInteger(n) && n>=0) ||
        time>duration || duration>1e12 || updated>Date.now()+86400000) throw Error('invalid')
  }
  return state.rows
}

// Time and duration are milliseconds. Zero is a deletion, which wins timestamp ties.
function merge(local,remote) {
  const byId=new Map()
  for(const row of [...local,...remote]) {
    const old=byId.get(row[0])
    if(!old || row[3]>old[3] || (row[3]===old[3] && row[1]<old[1])) byId.set(row[0],row)
  }
  return [...byId.values()].sort((a,b)=>b[3]-a[3] || a[0].localeCompare(b[0])).slice(0,limit)
}

export function createSync(catalog) {
  let active=false
  const status=()=>({enabled:!!catalog.syncAccount(),last:catalog.lastSync()})
  return async ({mode},ctx)=>{
    if(mode==='status') return status()
    if(active) throw Error('正在同步，请稍后重试')
    if(mode==='disable') {
      catalog.bindSync('')
      return status()
    }
    let account=catalog.syncAccount()
    if(!account && mode!=='enable') return status()
    active=true
    const request=(method,input)=>ctx.host.request('moss.cloud-storage/v1',method,input,{signal:ctx.signal,timeoutMs:10000})
    try {
      for(let attempt=0;attempt<2;attempt++) {
        const cloud=await request('state.get',account?{account}:{})
        if(!cloud.account || account && account!==cloud.account) throw Error('ACCOUNT_CHANGED')
        const remote=decode(cloud.document)
        account=cloud.account
        const local=catalog.syncRows(account)
        const rows=merge(local,remote)
        if(JSON.stringify(rows)!==JSON.stringify(remote)) {
          try {
            await request('state.put',{account,revision:cloud.revision,document:JSON.stringify({version:1,rows})})
          } catch(error) {
            if(!attempt && !ctx.signal?.aborted) continue
            throw error
          }
        }
        ctx.signal?.throwIfAborted()
        catalog.commitSync(account,merge(catalog.syncRows(account),rows))
        return status()
      }
    } catch(error) {
      const reason=String(error.code)+' '+error.message
      if(/ACCOUNT_CHANGED|another account/i.test(reason)) {
        catalog.bindSync('')
        throw Error('Moss 账号已切换，同步已关闭')
      }
      throw Error('同步未完成，请检查 Moss 登录、云存储权限及桌面端和服务端版本')
    } finally {active=false}
  }
}
