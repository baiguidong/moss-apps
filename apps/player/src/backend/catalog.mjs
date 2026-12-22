import { DatabaseSync } from 'node:sqlite'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function openCatalog(dir) {
  const db = new DatabaseSync(join(dir, 'library.sqlite'))
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sync_progress(
      account TEXT NOT NULL,id TEXT NOT NULL,time INTEGER NOT NULL,duration INTEGER NOT NULL,updated INTEGER NOT NULL,
      PRIMARY KEY(account,id)
    );
    CREATE TABLE IF NOT EXISTS remote_progress(
      id TEXT PRIMARY KEY, time REAL NOT NULL, duration REAL NOT NULL, updated INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS media(
      id TEXT PRIMARY KEY, item TEXT NOT NULL, position INTEGER NOT NULL,
      progress TEXT, fingerprint TEXT, metadata TEXT
    );
  `)
  const get = db.prepare('SELECT value FROM settings WHERE key=?')
  const put = db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES (?,?)')
  const syncAccount=()=>get.get('syncAccount')?.value || ''
  const syncPut=db.prepare('INSERT OR REPLACE INTO sync_progress VALUES (?,?,?,?,?)')
  const syncGet=db.prepare('SELECT time,duration,updated FROM sync_progress WHERE account=? AND id=?')
  const remoteGet = db.prepare('SELECT time,duration,updated FROM remote_progress WHERE id=?')
  const remotePut = db.prepare('INSERT OR REPLACE INTO remote_progress(id,time,duration,updated) VALUES (?,?,?,?)')
  const remoteClear = db.prepare('DELETE FROM remote_progress WHERE id=?')
  const progress = db.prepare('UPDATE media SET progress=? WHERE id=?')
  const upsert = db.prepare(`INSERT INTO media(id,item,position) VALUES (?,?,?)
    ON CONFLICT(id) DO UPDATE SET item=excluded.item,position=excluded.position
    WHERE item<>excluded.item OR position<>excluded.position`)
  const cached = db.prepare('SELECT metadata FROM media WHERE id=? AND fingerprint=?')
  const cache = db.prepare('UPDATE media SET fingerprint=?,metadata=? WHERE id=?')
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      fn()
      db.exec('COMMIT')
    } catch (cause) {
      db.exec('ROLLBACK')
      throw cause
    }
  }
  function index(roots, entries) {
    put.run('roots', JSON.stringify(roots))
    entries.forEach((entry, i) => upsert.run(entry.id, JSON.stringify(entry), i))
  }
  try {
    if (!get.get('roots')) {
      const legacy = await readFile(join(dir,'library.json'),'utf8').then(JSON.parse, cause => {
        if (cause.code !== 'ENOENT') throw cause
        return { roots:[], items:[] }
      })
      transaction(() => {
        index(legacy.roots, legacy.items)
        put.run('preferences',JSON.stringify(legacy.preferences || {}))
        for (const [id, value] of Object.entries(legacy.progress || {})) progress.run(JSON.stringify(value),id)
      })
    }
    const data = { roots:JSON.parse(get.get('roots').value), preferences:JSON.parse(get.get('preferences').value), items:[], progress:{} }
    for (const row of db.prepare('SELECT id,item,progress FROM media ORDER BY position').iterate()) {
      data.items.push(JSON.parse(row.item))
      if (row.progress) data.progress[row.id] = JSON.parse(row.progress)
    }
    return {
      data,
      syncAccount,
      lastSync:()=>Number(get.get('lastSync')?.value || 0),
      bindSync(account) { put.run('syncAccount',account) },
      syncRows(account) {
        return db.prepare('SELECT id,time,duration,updated FROM sync_progress WHERE account=? ORDER BY updated DESC,id LIMIT 800')
          .all(account).map(row=>[row.id,row.time,row.duration,row.updated])
      },
      commitSync(account,rows) {
        transaction(()=>{
          db.prepare('DELETE FROM sync_progress WHERE account=?').run(account)
          for(const row of rows) syncPut.run(account,...row)
          put.run('syncAccount',account)
          put.run('lastSync',String(Date.now()))
        })
      },
      remoteProgress(id) {
        const account=syncAccount()
        const state=account && syncGet.get(account,id)
        const local=remoteGet.get(id)
        if (!state || (local && local.updated>state.updated)) return local
        return state.time ? {...state,time:state.time/1000,duration:state.duration/1000} : undefined
      },
      saveRemote(id, time, duration, sync=true) {
        const account=syncAccount()
        if(sync && account && duration<=1e9) {
          const stamp=Math.max(Date.now(),(syncGet.get(account,id)?.updated||0)+1)
          syncPut.run(account,id,time>=duration?0:Math.round(time*1000),Math.round(duration*1000),stamp)
        }
        if (time === 0 || time >= duration) remoteClear.run(id)
        else remotePut.run(id, time, duration, Date.now())
      },
      replace(roots,next) {
        const entries = [...next.values()]
        const identity = item => item.ino ? [item.dev,item.ino,item.size,item.birthtimeMs].join(':') : null
        const previous = new Map()
        for (const item of data.items) {
          const key = identity(item)
          if (key && item.birthtimeMs && !next.has(item.id)) previous.set(key,previous.has(key) ? null : item)
        }
        const moved = {}
        for (const item of entries) {
          const old = previous.get(identity(item))
          if (!old || data.progress[item.id] || !data.progress[old.id] ||
              !old.sources.some(id=>item.sources.includes(id))) continue
          moved[item.id] = data.progress[old.id]
        }
        transaction(() => {
          index(roots, entries)
          for (const [id,value] of Object.entries(moved)) progress.run(JSON.stringify(value),id)
          const drop = db.prepare('DELETE FROM media WHERE id=?')
          for (const { id } of data.items) if (!next.has(id)) drop.run(id)
        })
        for (const id of Object.keys(data.progress)) if (!next.has(id)) delete data.progress[id]
        Object.assign(data.progress,moved)
        data.roots = roots
        data.items = entries
      },
      configure(patch) {
        const prefs = {...data.preferences,...patch}
        put.run('preferences',JSON.stringify(prefs))
        data.preferences = prefs
      },
      save(id, patch) {
        const value = {...data.progress[id],...patch}
        progress.run(JSON.stringify(value),id)
        data.progress[id] = value
      },
      async inspect(item, version, probe) {
        const hit = cached.get(item.id,version)
        if (hit) return JSON.parse(hit.metadata)
        const result = await probe()
        if (db.isOpen) cache.run(version,JSON.stringify(result),item.id)
        return result
      },
      close() { db.close() }
    }
  } catch (error) {
    db.close()
    throw error
  }
}
