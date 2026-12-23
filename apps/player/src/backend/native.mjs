import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, rename, rm, stat, mkdtemp } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { platformBinaries } from './binaries.mjs'
import { connect } from 'node:net'
import { addAbortListener, once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
const windows = process.platform === 'win32'
async function openPipe(path,child) {
  for(let n=0;n<150 && (!child || child.exitCode===null);n++){
    const socket=connect(path)
    try { await once(socket,'connect'); return socket }
    catch { socket.destroy(); await delay(80) }
  }
  child?.kill()
  throw Error('无法连接 MPV 播放窗口')
}

const runFile = promisify(execFile)
const exec = (file,args,opts) => runFile(file,args,{windowsHide:true,...opts})
const archives = new URL(import.meta.url.endsWith('native.mjs') ? '../../dist/backend/' : './', import.meta.url)
const installs = new Map()
export async function executable(dir, tool, signal) {
  const name = tool === 'mpv' ? tool : 'ffmpeg'
  const { sha } = platformBinaries(process.platform + '-' + process.arch)[name]
  const key = join(dir, name + '-' + sha.slice(0,12))
  signal?.throwIfAborted()
  if (!installs.has(key)) installs.set(key, unpack(key, name, sha).catch(e => { installs.delete(key); throw e }))
  const ready = installs.get(key)
  if (signal) {
    let listener
    const cancelled = new Promise((_, reject) => {
      listener = addAbortListener(signal, () => reject(signal.reason))
    })
    try { await Promise.race([ready, cancelled]) }
    finally { listener[Symbol.dispose]() }
  } else await ready
  return join(key, windows ? (tool==='mpv' ? 'mpv.exe' : 'ffmpeg-9.1-essentials_build/bin/'+tool+'.exe') : tool === 'mpv' ? 'mpv.app/Contents/MacOS/mpv' : 'ffmpeg/' + tool)
}
async function unpack(target, name, sha) {
  if (await stat(target).then(s => s.isDirectory(), () => false)) return
  const archive = fileURLToPath(new URL(name + '.zip', archives))
  if (createHash('sha256').update(await readFile(archive)).digest('hex') !== sha) throw Error('播放组件校验失败')
  await mkdir(dirname(target), { recursive:true })
  const tmp = await mkdtemp(target + '-')
  try {
    if (windows) {
      const tar=join(process.env.SystemRoot,'System32','tar.exe')
      await exec(tar,['-xf',archive,'-C',tmp],{windowsHide:true})
    } else {
    const files = name === 'mpv' ? ['mpv.tar.gz'] : ['ffmpeg/ffprobe','ffmpeg/ffmpeg']
    await exec('/usr/bin/unzip', ['-q',archive,...files,'-d',tmp])
    if (name === 'mpv') {
      await exec('/usr/bin/tar',['-xzf',join(tmp,'mpv.tar.gz'),'-C',tmp])
      await rm(join(tmp,'mpv.tar.gz'))
    } else for (const file of files) await chmod(join(tmp,file),0o755)
    }
    await rename(tmp,target)
  } finally { await rm(tmp,{recursive:true,force:true}) }
}
export async function inspect(dir, item, signal) {
  const args = ['-v','error','-protocol_whitelist','file','-show_format','-show_streams','-of','json',item.path]
  const { stdout } = await exec(await executable(dir,'ffprobe',signal),args,{signal,timeout:12000,maxBuffer:2**21})
  const { streams, format } = JSON.parse(stdout)
  const tracks = type => streams.filter(s => s.codec_type === type && !s.disposition?.attached_pic).map(s=>({
    codec:s.codec_name, language:s.tags?.language, title:s.tags?.title, channels:s.channels,
    width:s.width, height:s.height, transfer:s.color_transfer
  }))
  const tags = Object.fromEntries(Object.entries(format.tags || {}).map(([k,v])=>[k.toLowerCase(),String(v).slice(0,500)]))
  const result = { duration:Number(format.duration)||0, title:tags.title, artist:tags.artist||tags.album_artist,
    album:tags.album, year:tags.date?.slice(0,4), video:tracks('video'), audio:tracks('audio'), subtitles:tracks('subtitle') }
  if (item.mime.startsWith('audio/') && streams.some(s=>s.disposition?.attached_pic)) {
    const cover = await exec(await executable(dir,'ffmpeg',signal),['-v','error','-protocol_whitelist','file,pipe','-i',item.path,
      '-frames:v','1','-vf','scale=320:-2','-c:v','mjpeg','-f','image2pipe','pipe:1'],{signal,encoding:'buffer',timeout:6000,maxBuffer:220000}).catch(()=>null)
    signal?.throwIfAborted()
    if (cover?.stdout.length) result.cover = 'data:image/jpeg;base64,' + cover.stdout.toString('base64')
  }
  if (item.mime.startsWith('audio/')) {
    const lrc = item.path.replace(/\.[^.]+$/,'.lrc')
    const { lstat } = await import('node:fs/promises')
    const s = await lstat(lrc).catch(()=>null)
    if (s?.isFile() && s.size < 120000) result.lyrics = await readFile(lrc,'utf8')
    else if (tags.lyrics) result.lyrics = tags.lyrics
  }
  return result
}
const settings = {
  speed: ['speed',0.25,4],
  volume: ['volume',0,100],
  delay: ['sub-delay',-600,600],
  scale: ['sub-scale',0.25,4],
  audio: ['aid',1,9999],
  subtitle: ['sid',0,9999]
}
export function playbackCommand({command, time, value}) {
  switch (command) {
    case 'stop': return ['quit']
    case 'pause': return ['cycle','pause']
    case 'fullscreen': return ['cycle','fullscreen']
    case 'mute': return ['cycle','mute']
    case 'seek': if (Number.isFinite(time) && time>=0) return ['seek',time,'absolute']; break
    case 'relative': if (Number.isFinite(value) && Math.abs(value)<=600) return ['seek',value,'relative']; break
    default: {
      if (!Object.hasOwn(settings,command)) break
      const [property,min,max] = settings[command]
      if (!Number.isFinite(value) || value<min || value>max) break
      if ((command==='subtitle' || command==='audio') && !Number.isInteger(value)) break
      return ['set_property',property,command==='subtitle' && !value ? 'no' : value]
    }
  }
  throw Error('播放参数无效')
}
export function nativePlayer(dir, save) {
  let session
  return {
    stop() {
      if (!session?.state.running) return
      session.checkpoint()
      session.stopping=true
      session.terminate()
    },
    control({session: token, ...input}) {
      if (session?.state.session !== token || !session.state.running) return {running:false}
      if (input.command==='stop') {
        session.checkpoint()
        session.stopping=true
        if (session.reusable) {
          session.terminate()
          return session.state
        }
      }
      session.channel?.write(JSON.stringify({command:playbackCommand(input)})+'\n')
      return session.state
    },
    status() { return session?.state || { running:false } },
    async play(item, input) {
      const hosted = !windows && input.socketPath
      const reusable = hosted && input.reuseSurface
      const hostedChannel = hosted ? await openPipe(input.socketPath) : null
      const binary = hosted ? null : await executable(dir,'mpv')
      const pipe = '\\\\.\\pipe\\moss-player-' + randomUUID()
      const args = ['--no-config','--profile=fast',windows ? '--hwdec=d3d11va' : '--hwdec=videotoolbox','--video-sync=audio','--load-scripts=no','--no-ytdl','--no-resume-playback','--no-terminal',
        '--no-input-terminal',windows ? '--input-ipc-server='+pipe : '--input-ipc-client=fd://3','--sub-auto=fuzzy','--audio-file-auto=no']
      const options = {start:String(input.time || 0),speed:String(input.speed || 1)}
      if (windows && input.windowHandle) {
        args.push('--wid=' + input.windowHandle)
      } else if (windows) args.push('--force-window=immediate','--ontop=yes')
      if (reusable || input.paused) options.pause=input.paused ? 'yes' : 'no'
      if (input.volume != null) options.volume=String(input.volume)
      if (input.mute) options.mute='yes'
      if (item.remote) Object.assign(options,{cache:'yes','cache-secs':'20','demuxer-max-bytes':'128MiB',
        'demuxer-max-back-bytes':'32MiB','cache-pause':'yes','cache-pause-wait':'2'})
      if (input.audio) options.aid=String(input.audio)
      if (input.subtitle != null) options.sid=String(input.subtitle || 'no')
      const child = binary ? spawn(binary,[...args,...Object.entries(options).map(([name,value])=>'--'+name+'='+value),'--',item.path],
        {stdio:['ignore','ignore','pipe',windows?'ignore':'pipe']}) : null
      if (session?.state.running) {
        session.checkpoint()
        if (hosted && session.socketPath === input.socketPath) session.channel.destroy()
        else session.terminate()
      }
      const state = {session:randomUUID(),running:true,id:item.id,time:input.time || 0,duration:0}
      const terminate = () => child ? child.kill() :
        hostedChannel.end(JSON.stringify({command:[reusable ? 'stop' : 'quit']})+'\n')
      session = {terminate,state,socketPath:input.socketPath,reusable,checkpoint() {
        if (!this.stopping && session?.state === state && state.duration && (state.time>0 || state.ended))
          save(item.id,state.ended ? 0 : state.time,state.duration)
      }}
      const active = session
      child?.stderr.resume()
      let tail = ''
      let unpinWindow
      let fileStarted = !reusable
      const read = chunk=>{

        const lines = (tail+chunk).split('\n')
        tail = lines.pop()
        for (const line of lines) {
          let msg
          try { msg = JSON.parse(line) } catch { continue }
          if (msg.event === 'start-file') fileStarted = true
          if (msg.event === 'property-change' && msg.data != null) {
            if (windows && !input.windowHandle && msg.name === 'vo-configured' && msg.data === true && !unpinWindow) {
              // Put the window above Moss while it opens, then restore normal stacking.
              unpinWindow = setTimeout(() => {
                if (!active.channel.destroyed) {
                  active.channel.write(JSON.stringify({command:['set_property','ontop',false]})+'\n')
                }
              }, 1200)
            }
            if (msg.name === 'track-list') state.tracks = msg.data
              .filter(t => t.type==='audio' || t.type==='sub')
              .map(({id,type,title,lang,codec,external})=>({id,type,title:title?.slice(0,100),lang,codec,external}))
            if (msg.name === 'demuxer-cache-duration') state.cached = msg.data
            if (msg.name === 'paused-for-cache') state.buffering = msg.data
            if (msg.name === 'volume') state.volume = msg.data
            if (msg.name === 'mute') state.mute = msg.data
            if (msg.name === 'speed') state.speed = msg.data
            if (msg.name === 'sub-delay') state.delay = msg.data
            if (msg.name === 'sub-scale') state.scale = msg.data
            if (msg.name === 'pause') {
              state.paused = msg.data
              if (state.paused) active.checkpoint()
            }
            if (msg.name === 'hwdec-current') state.decoder = msg.data
            if (msg.name === 'frame-drop-count') state.dropped = msg.data
            if (msg.name === 'decoder-frame-drop-count') state.decodeDropped = msg.data
            if (msg.name === 'container-fps') state.fps = msg.data
            if (msg.name === 'video-format') state.format = msg.data
            if (msg.name === 'width') state.width = msg.data
            if (msg.name === 'height') state.height = msg.data
            if (msg.name === 'aid') state.audio = msg.data
            if (msg.name === 'sid') state.subtitle = msg.data
            if (msg.name === 'time-pos') state.time = msg.data
            if (msg.name === 'duration') state.duration = msg.data
          }
          if (msg.event === 'end-file' && !fileStarted) continue
          if (msg.event === 'end-file' && msg.reason === 'eof') { state.time = 0; state.ended = true; active.checkpoint() }
          if (msg.event === 'end-file' && msg.reason === 'error') state.error = 'MPV 无法解码或读取文件'
          if (hosted && msg.event === 'end-file' && (reusable || msg.reason !== 'stop')) {
            active.checkpoint()
            state.running = false
            clearInterval(checkpoint)
            if (reusable) active.channel.end()
          }
          if (hosted && msg.request_id === 'load' && msg.error !== 'success') {
            state.error = 'MPV 无法打开文件'
            state.running = false
            clearInterval(checkpoint)
          }
        }
      }
      const checkpoint = setInterval(() => {
        if (!state.paused) active.checkpoint()
      },15000)
      child?.once('error',()=>{clearInterval(checkpoint);state.running=false})
      child?.once('close',()=>clearTimeout(unpinWindow))
      child?.on('exit', code=>{
        clearInterval(checkpoint)
        state.running=false
        if (code) state.error='MPV 播放失败，请检查文件和编码'
        active.checkpoint()
      })
      if (child) await new Promise((resolve,reject)=>{ child.once('spawn',resolve); child.once('error',reject) })
      const channel = hostedChannel || (windows ? await openPipe(pipe,child) : child.stdio[3])
      active.channel=channel
      channel.on('error',()=>{})
      channel.setEncoding('utf8')
      channel.on('data',read)
      const properties = ['time-pos','duration','aid','sid','pause','hwdec-current','frame-drop-count','decoder-frame-drop-count','container-fps','video-format','width','height','track-list','volume','mute','speed','sub-delay','sub-scale','demuxer-cache-duration','paused-for-cache']
      if (windows && !input.windowHandle) properties.push('vo-configured')
      for (const [index,name] of properties.entries()) channel.write(JSON.stringify({command:['observe_property',index,name]})+'\n')
      if (hosted) {
        channel.once('close',()=>{
          clearInterval(checkpoint)
          state.running=false
          active.checkpoint()
        })
        channel.write(JSON.stringify({request_id:'load',command:['loadfile',item.path,'replace',0,options]})+'\n')
      }
      return state
    }
  }
}
