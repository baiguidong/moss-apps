import { driveFixture } from './drive-fixture.mjs'
// Run with the Electron binary in a local Moss Core checkout, after packaging.
import { davFixture } from './dav-fixture.mjs'
import { app, BrowserWindow, ipcMain, dialog } from 'electron'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import { rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const core = process.env.MOSS_CORE_ROOT || path.resolve(import.meta.dirname, '../../../../moss')
const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'moss-player-')))
const dir = path.join(temp, 'Media')
const { id, version } = JSON.parse(await fs.readFile(new URL('../app.moss.json', import.meta.url)))
const zip = path.resolve(import.meta.dirname, '../../../artifacts', id, version, id + '-' + version + '-' + process.platform + '-' + process.arch + '.zip')
process.env.MOSS_HOME = process.env.MOSS_CONFIG_DIR = temp
if (process.env.MOSS_TEST_RUNTIME_HOME) {
  await fs.mkdir(path.join(temp,'runtimes'), {recursive:true})
  await fs.symlink(path.join(process.env.MOSS_TEST_RUNTIME_HOME,'node'),path.join(temp,'runtimes/node'),'dir')
}
process.env.MOSS_OPEN_DEVTOOLS = 'false'
app.setAppPath(path.join(core, 'ui'))
app.setPath('userData', path.join(temp, 'electron'))
app.on('window-all-closed', () => {})
const handlers = new Map()
const handle = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (name, fn) => { handlers.set(name, fn); return handle(name, fn) }
let selection = zip
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selection] })
dialog.showMessageBox = async () => ({ response: 1 })
let main
const ready = new Promise(resolve => app.on('browser-window-created', (_, win) => {
  win.show = win.showInactive = () => {}
  if (main) return
  main = win
  main.webContents.once('did-finish-load', resolve)
}))
const timeout = setTimeout(() => app.exit(1), 150000)
async function run() {
  await import(pathToFileURL(path.join(core,'ui/src/main.mjs')).href)
  await fs.mkdir(dir)
  for (const [file, source] of [['Movie.webm','testsrc2=size=480x270:rate=12'],['Song.wav','sine=frequency=440']]) {
    execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i',source,'-t','12',path.join(dir,file)])
  }
  await fs.writeFile(path.join(dir,'Movie.srt'),'1\n00:00:04,200 --> 00:00:06,000\n海面上的灯光\n')
  await ready
  async function invoke(name, input) {
    console.log(name)
    const response = await handlers.get(name)({ sender: main.webContents }, input)
    if (!response.ok) throw Error(JSON.stringify(response))
  }
  // The temporary profile's picker can return only this build's ZIP.
  const tick=setInterval(async()=>{
    const list=await handlers.get('host:confirmations-list')({sender:main.webContents})
    for (const req of list.requests) {
      if (req.disclosure?.type!=='app-installation' || !JSON.stringify(req).includes(id)) continue
      clearInterval(tick)
      await handlers.get('host:confirmations-respond')({sender:main.webContents},{id:req.id,revision:req.revision,allowed:true})
    }
  },400)
  try { await invoke('app:install-archive') } finally { clearInterval(tick) }
  const before = new Set(BrowserWindow.getAllWindows())
  await invoke('app:launch', { name: id })
  selection = dir
  const view = BrowserWindow.getAllWindows().find(win => !before.has(win))
  view.webContents.on('console-message', (_, msg) => { if (msg.level === 'error') console.error(msg.message) })
  const js = expression => view.webContents.executeJavaScript(expression, true)
  async function wait(expression) {
    for (let i = 0; i < 80; i++) {
      if (await js('Promise.resolve(' + expression + ').then(Boolean)')) return
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    throw Error(expression + ' timed out ' + await js('document.body.innerText.slice(0,400)'))
  }
  async function click(css) {
    console.log(css)
    const el = 'document.querySelector(' + JSON.stringify(css) + ')'
    await wait(el)
    await js(el + '.click()')
  }
  await wait("document.querySelector('.source-empty-state button')")
  const offline=await js(`(async()=>{
    const call=mode=>window.mossApp.actions.invoke('library.sync',{mode})
    const before=await call('status')
    const attempt=await call('enable')
    const after=await call('status')
    return before.ok && !before.result.enabled && !attempt.ok && after.ok && !after.result.enabled
  })()`)
  if(!offline) throw Error('Unexpected sync status without a Moss account')
  console.log('Offline sync fallback passed')
  await click('.source-empty-state button')
  await click('.local-picker button')
  await click('.media-card')
  await wait("document.querySelector('.detail')?.textContent.includes('480')")
  const result = await js(`(async () => {
    const invoke = async (action, input) => {
      const response = await window.mossApp.actions.invoke('library.' + action, input)
      if (!response.ok) throw new Error(response.error.message)
      return response.result
    }
    const { items, base } = await invoke('list', {})
    const { id } = items.find(entry => entry.kind === 'video')
    await invoke('preferences', {resume:true})
    await invoke('status', {})
    const current = await invoke('address', {id})
    return current.base === base && (await fetch(current.base+id,{headers:{Range:'bytes=0-3'}})).status === 206
  })()`)
  if (!result) throw new Error('library.address or range failed')
  console.log('Moss library.address and Range passed')
  const cue=await js(`(async()=>{
    const call=async (name,input)=>{
      const r=await window.mossApp.actions.invoke('library.'+name,input)
      if(!r.ok) throw Error(r.error.message)
      return r.result
    }
    const {id}=(await call('find',{query:'Movie'})).items[0]
    const {time}=(await call('captions',{id,query:'灯光'})).items[0]
    await call('start',{id,time})
    return time
  })()`)
  if(cue!==4.2) throw Error('Caption time mismatch')
  for(let i=0;i<80;i++){
    const state=await js("window.mossApp.actions.invoke('library.status',{}).then(r=>r.result)")
    if(state.running && state.width===480 && state.time>cue) {
      await js(`window.mossApp.actions.invoke('library.control',{session:'${state.session}',command:'stop'})`)
      break
    }
    if(i===79) throw Error('Caption playback did not start')
    await new Promise(resolve=>setTimeout(resolve,150))
  }
  console.log('Library lookup, caption and MPV playback actions passed',cue)
  const embeddedMpv = await js("window.mossApp.videoSurface?.available().then(result=>result.supported) ?? false")
  await click('.start')
  if (embeddedMpv) {
    await wait("document.querySelector('.video-region') && document.querySelector('.native .seek')?.valueAsNumber > .2")
  } else {
    await wait("document.querySelector('#artPlayer video')?.currentTime > .2")
  }
  await click('.video header [data-action="open-external"]')
  await wait("document.querySelector('.video .native input')?.valueAsNumber > .2")
  await wait("document.querySelector('.native-window-message')?.innerText.includes('独立的 MPV 窗口')")
  const controls = () => js("document.querySelector('.native').getBoundingClientRect().height")
  const controlsHeight = await controls()
  if (controlsHeight > 48) throw Error('Playback controls occupy more than one row')
  const speedColors = await js(`(() => {
    const root = document.documentElement
    const initialTheme = root.getAttribute('data-theme')
    const colors = []
    for (const theme of ['light', 'dark']) {
      root.dataset.theme = theme
      document.body.setAttribute('arco-theme', theme)
      const select = document.querySelector('.native select[aria-label=倍速]')
      for (const element of [select, select.options[0]]) {
        const { color, backgroundColor, colorScheme } = getComputedStyle(element)
        colors.push({color, backgroundColor, colorScheme})
      }
    }
    if (initialTheme === null) root.removeAttribute('data-theme')
    else root.dataset.theme = initialTheme
    return colors
  })()`)
  for (const {color, backgroundColor, colorScheme} of speedColors) {
    const luminance = css => css.match(/\d+/g).slice(0, 3).map(Number).reduce((value, byte, i) => {
      const s = byte / 255
      const linear = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      return value + linear * [0.2126, 0.7152, 0.0722][i]
    }, 0)
    if (colorScheme !== 'dark' || (luminance(color) + 0.05) / (luminance(backgroundColor) + 0.05) < 4.5) {
      throw Error('The speed menu does not have readable contrast')
    }
  }
  if (await js("document.querySelector('.native-details').getBoundingClientRect().height")) throw Error('Playback details are visible by default')
  await click('.native [title="更多播放设置"]')
  await wait("document.querySelector('.native-details').getBoundingClientRect().height")
  if (await controls() !== controlsHeight) throw Error('Playback details change the height of the control bar')
  await js("window.dispatchEvent(new KeyboardEvent('keydown', { code:'Escape' }))")
  await wait("document.activeElement?.title === '更多播放设置' && document.activeElement.getAttribute('aria-expanded') === 'false'")
  await click('.native [title="暂停"]')
  await wait("document.querySelector('.native [title=播放]')")
  await js("const speed=document.querySelector('.native select[aria-label=倍速]');speed.value='1.5';speed.dispatchEvent(new Event('change'))")
  if (!await js("window.mossApp.actions.invoke('library.status',{}).then(r=>r.result.speed===1.5)")) {
    await new Promise(resolve=>setTimeout(resolve,700))
    if (!await js("window.mossApp.actions.invoke('library.status',{}).then(r=>r.result.speed===1.5)")) throw Error('speed control failed')
  }
  await js("const bar=document.querySelector('.seek');const box=bar.getBoundingClientRect();bar.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:box.left+box.width/3}))")
  await wait("document.querySelector('.seek-preview img')?.naturalWidth>0")
  if (process.env.PLAYER_SHOTS) {
    const target=path.resolve(process.env.PLAYER_SHOTS)
    await fs.mkdir(target,{recursive:true})
    await fs.writeFile(path.join(target,'controls.png'),(await view.webContents.capturePage()).toPNG())
  }
  if (embeddedMpv) {
    await click('.video header [data-action="open-in-window"]')
    await wait("document.querySelector('.video-region') && document.querySelector('.native [title=播放]')")
  }
  await click('.native [title=播放]')
  await click('.video button')
  await click('.detail .close')
  const dav=await davFixture(await fs.readFile(path.join(dir,'Movie.webm')))
  try {
    const {url,username,password}=dav
    await js(`(async()=>{
      const call=async(name,input)=>{
        const r=await window.mossApp.actions.invoke('library.'+name,input)
        if (!r.ok) throw Error(r.error.message)
        return r.result
      }
      const root=await call('connect',${JSON.stringify({url,username,password})})
      const folder=await call('browse',{id:root.items.find(e=>e.kind==='folder').id})
      await call('native',{id:folder.items[0].id})
    })()`)
    const status=()=>js("window.mossApp.actions.invoke('library.status',{}).then(r=>r.result)")
    async function waitTime(time) {
      for(let i=0;i<50;i++) {
        const state=await status()
        if (state.running && state.width===480 && state.time>time) return state
        if (state.error) throw Error(state.error)
        await new Promise(resolve=>setTimeout(resolve,150))
      }
      throw Error('WebDAV MPV timed out')
    }
    const state=await waitTime(.2)
    await js(`window.mossApp.actions.invoke('library.control',{session:'${state.session}',command:'seek',time:7})`)
    await waitTime(6.9)
    await js("window.mossApp.actions.invoke('library.disconnect',{})")
    const resumed=await js(`(async()=>{
      const call=async(name,input)=>(await window.mossApp.actions.invoke('library.'+name,input)).result
      const root=await call('connect',${JSON.stringify({url,username,password})})
      const folder=await call('browse',{id:root.items[0].id})
      const position=await call('position',{id:folder.items[0].id})
      await call('disconnect',{})
      return position.time
    })()`)
    if (!(resumed>=6.9)) throw Error('Lost MPV WebDAV position '+resumed)
    console.log('MPV WebDAV playback, seek and reconnect passed',resumed)
  } finally { dav.close() }
  const drive=await driveFixture(path.join(temp,'drive'),await fs.readFile(path.join(dir,'Movie.webm')),await fs.readFile(path.join(dir,'Song.wav')))
  const {CloudStorageHost}=await import(pathToFileURL(path.join(core,'ui/src/apps/cloud-storage.mjs')).href)
  const original=CloudStorageHost.prototype.handle
  CloudStorageHost.prototype.handle=function(method,input,context){
    if(context.appId===id && ['files.list','streams.open','streams.close'].includes(method)){
      if(method==='files.list') return drive.request(method,input).then(page=>({
        files:page.files.map(f=>({createdAt:1,updatedAt:1,size:0,revision:'v1',parentId:input.parentId||null,...f})),
        nextCursor:page.nextCursor||null
      }))
      return drive.request(method,input)
    }
    return original.call(this,method,input,context)
  }
  try {
    await click('[title="播放设置"]')
    await js("const engine=document.querySelector('.prefs select');engine.value='mpv';engine.dispatchEvent(new Event('change'))")
    await wait("window.mossApp.actions.invoke('library.list',{}).then(r=>r.result.preferences.engine==='mpv')")
    await click('.prefs button')
    await click('[title="Moss 云盘"]')
    await click('.drive .entry')
    await wait("document.querySelector('.drive .entry')?.innerText.includes('webm')")
    await click('.drive .entry')
    await wait("document.querySelector('.native .seek')?.valueAsNumber > .2")
    await click('.native [title="更多播放设置"]')
    await wait("document.querySelector('.native-details')?.innerText.includes('缓冲')")
    await click('.native [title="返回播放控制"]')
    await js("const seek=document.querySelector('.native .seek');seek.value='6';seek.dispatchEvent(new Event('change'))")
    await wait("document.querySelector('.native .seek')?.valueAsNumber>=6")
    await click('.video button')
    await wait("document.querySelector('.drive .time')")
    // Returning to the list renders immediately. Closing the stream needs a separate host round trip.
    for (let i=0;i<40 && drive.host.streams.size;i++) await new Promise(resolve=>setTimeout(resolve,50))
    if(drive.host.streams.size) throw Error('Stream not released within 2s')
    console.log('Moss cloud stream, MPV buffer, seek and release passed')
  } finally {
    CloudStorageHost.prototype.handle=original
    await drive.host.close()
  }
  await click('.nav-children:nth-of-type(4) button:last-child')
  await click('.song-name')
  await wait("document.querySelector('audio')?.currentTime > .2")
  console.log('Moss ZIP installation, file picker, video and audio passed')
}
app.once('quit', () => {
  // Remove only the profile created for this run.
  rmSync(temp, { recursive: true, force: true, maxRetries: 2 })
})
run().then(() => app.exit(0), err => { console.error(err); app.exit(1) }).finally(() => clearTimeout(timeout))
