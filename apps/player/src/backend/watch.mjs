import { watch } from 'node:fs'
import { lstat } from 'node:fs/promises'

export function observeSources(changed) {
  const watchers = new Map()
  let closed = false
  function schedule(root) {
    const entry = watchers.get(root)
    if (!entry) return
    clearTimeout(entry.timer)
    entry.timer = setTimeout(()=>changed(root),750)
    entry.timer.unref()
  }
  function release(root) {
    const entry = watchers.get(root)
    entry?.handle?.close()
    clearTimeout(entry?.timer)
    watchers.delete(root)
  }
  return {
    async sync(roots) {
      for (const root of watchers.keys()) if (!roots.includes(root)) release(root)
      for (const root of roots) {
        if (watchers.has(root)) continue
        const info = await lstat(root).catch(()=>null)
        if (closed || !info?.isDirectory()) continue
        const entry = {}
        watchers.set(root,entry)
        try {
          entry.handle = watch(root,{recursive:true,persistent:false},()=>schedule(root))
          entry.handle.on('error',()=>{release(root);changed(root)})
        } catch { release(root) }
      }
    },
    close() {
      closed=true
      for (const root of watchers.keys()) release(root)
    }
  }
}
