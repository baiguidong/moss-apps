import { seriesQueue } from './episodes.mjs'
import { computed, ref, reactive } from 'vue'

export const error = ref('')
export const busy = ref(false)
export const items = ref([])
export const roots = ref([])
export const current = ref(null)
export const queue = ref([])
export const videos = computed(() => items.value.filter(item => item.kind === 'video'))
export const songs = computed(() => items.value.filter(item => item.kind === 'audio'))

export const preferences = reactive({ engine:'web', resume:true, advance:true, speed:1, effect:'flat', visual:'particleStage', playlists:[] })
export async function configure(key, value) {
  try {
    await invoke('preferences',{ [key]:JSON.parse(JSON.stringify(value)) })
    preferences[key] = value
  } catch (cause) { error.value=cause.message }
}
export async function refreshUrl(item) {
  const {base,url} = await invoke('address',{id:item.id})
  if (url) return item.url=url
  item.url = base + item.id
  for (const entry of items.value) entry.url = base + entry.id
  return base + item.id
}
export async function metadata(item) {
  if (item.remote) return null
  if (item.info) return item.info
  const info = await invokeBackground('inspect',{id:item.id})
  item.info = info
  for (const key of ['title','artist','album','duration','cover']) if (info[key]) item[key]=info[key]
  return info
}
export async function invoke(action, input, requestId) {
  const response = await window.mossApp.actions.invoke('library.' + action, input, { timeoutMs: 300000, requestId })
  if (!response.ok) throw Object.assign(new Error(response.error.message), { code:response.error.code })
  return response.result
}
const backgroundRequests = new Set()
export async function invokeBackground(action, input, signal) {
  signal?.throwIfAborted()
  const requestId = crypto.randomUUID()
  const cancel = () => window.mossApp.actions.cancel?.(requestId)?.catch(() => {})
  backgroundRequests.add(requestId)
  signal?.addEventListener('abort', cancel, { once:true })
  try {
    return await invoke(action,input,requestId)
  } finally {
    backgroundRequests.delete(requestId)
    signal?.removeEventListener('abort', cancel)
  }
}
function cancelBackgroundRequests() {
  const { cancel } = window.mossApp.actions
  if (!cancel) return
  for (const requestId of backgroundRequests) void cancel(requestId).catch(()=>{})
  backgroundRequests.clear()
}
export const revision = ref(0)
let streamBase
let checking = false
export async function checkSources() {
  if (checking || busy.value || current.value || document.hidden) return
  checking = true
  try {
    const {changed,base,missing} = await invoke('changes',{})
    if (changed || streamBase !== base) await load()
    if (missing?.length) error.value='来源暂时不可用，已保留原记录 · '+missing.join('、')
  } catch (cause) { error.value=cause.message }
  finally { checking=false }
}
export async function load(action = 'list', input = {}) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    if (action !== 'list' && (await invoke(action, input)).canceled) return false
    const result = await invoke('list', {})
    Object.assign(preferences,result.preferences)
    const all = [...result.items]
    while (all.length < result.total) {
      const page = await invoke('list', { offset: all.length })
      if (!page.items.length) throw new Error('媒体库已变化，请刷新')
      all.push(...page.items)
    }
    items.value = all.map(item => ({
      ...item, url: result.base + item.id, title: item.name.replace(/\.[^.]+$/, '')
    }))
    streamBase = result.base
    revision.value++
    roots.value = result.roots
    const currentList = items.value
    void (async () => {
      for (const song of songs.value) {
        if (items.value !== currentList || current.value?.kind === 'video') return
        await metadata(song).catch(()=>{})
      }
    })()
    return true
  } catch (cause) {
    error.value = cause.message
  } finally {
    busy.value = false
  }
}
function save(item, fields) {
  Object.assign(item, fields)
  if (item.remote && (item.kind!=='video' || !preferences.resume || fields.time===undefined)) return
  invoke('save', { id: item.id, ...fields }).catch(cause => { error.value = cause.message })
}
export function favorite(item) { save(item, { favorite: !item.favorite }) }
export function remember(item, media) {
  if (!Number.isFinite(media.duration) || !media.duration) return
  if (item.remote && (!preferences.resume || (!media.currentTime && !media.ended))) return
  save(item, { time: media.ended ? 0 : media.currentTime, duration: media.duration })
  item.updated = Date.now()
}
export function play(item, group) {
  if (item.kind === 'video') cancelBackgroundRequests()
  queue.value = group || (item.episode ? seriesQueue(item,videos.value) : item.kind === 'video' ? videos.value.filter(v=>!v.episode) : songs.value)
  current.value = item
}
export function step(delta) {
  const list = queue.value
  const next = list[(list.indexOf(current.value) + delta + list.length) % list.length]
  if (next?.kind === 'video') cancelBackgroundRequests()
  current.value = next
}
export function clock(seconds) {
  if (!Number.isFinite(seconds)) return '–:–'
  const n = Math.floor(seconds)
  return [Math.floor(n / 3600) || null, Math.floor(n / 60) % 60, n % 60]
    .filter(v => v !== null).map(v => String(v).padStart(2, '0')).join(':')
}

export const cloud = reactive({enabled:false,busy:false,last:0,message:'',revision:0})
export async function sync(mode='now') {
  if (cloud.busy || (mode==='now' && !cloud.enabled)) return
  cloud.busy=true
  try {
    Object.assign(cloud,await invoke('sync',{mode}))
    if(mode!=='status') cloud.revision++
    cloud.message=''
  } catch(e) {
    cloud.message=e.message
    try { Object.assign(cloud,await invoke('sync',{mode:'status'})) } catch {}
  } finally { cloud.busy=false }
}
