<script setup lang="ts">
import Artplayer from 'artplayer'
import { computed, nextTick, onMounted, onBeforeUnmount, ref } from 'vue'
import { Volume2, VolumeX, RotateCcw, RotateCw, Pause, Play, Maximize, Minimize, ChevronLeft, SkipBack, SkipForward, Captions, Ellipsis, ExternalLink, PanelTop } from 'lucide-vue-next'
import { clock, current, queue, remember, step, invoke, invokeBackground, preferences, refreshUrl } from '../library.mjs'
const { item } = defineProps(['item'])
Artplayer.RECONNECT_TIME_MAX = 0
const native = ref(false)
const openingMpv = ref(false)
const triedMpvFallback = ref(false)
const embedded = ref(false)
const canEmbed = ref(false)
const videoRegion = ref<HTMLElement>()
const showPlaybackDetails = ref(false)
const playbackDetailsToggle = ref<HTMLButtonElement>()
const isFullscreen = ref(false)
const seekDraft = ref<number | null>(null)
const baseRates = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3]
type VideoBounds = Pick<DOMRect, 'x' | 'y' | 'width' | 'height'>
const videoSurface = (window as Window & {
  mossApp?: { videoSurface?: {
    available(): Promise<{ supported: boolean, canDetach?: boolean }>
    open(bounds: VideoBounds | undefined, detached: boolean): Promise<{ handle?: number, socketPath?: string, reusable?: boolean }>
    place(bounds: VideoBounds | undefined, detached: boolean): Promise<void>
    resize(bounds: VideoBounds): Promise<void>
    fullscreen(): Promise<void>
    close(): Promise<void>
  } }
}).mossApp?.videoSurface
let videoRegionObserver: ResizeObserver | undefined
let surfaceOpen = false
let canDetach = false
let reuseSurface: boolean | undefined
const stats = ref<any>({})
const duration = computed(() => Math.max(0, stats.value.duration || 0))
const position = computed(() => Math.min(duration.value, seekDraft.value ?? (stats.value.time || 0)))
const timelineText = computed(() => clock(position.value) + ' / ' + clock(duration.value))
const speed = computed(() => stats.value.speed ?? preferences.speed)
const rates = computed(() => baseRates.includes(speed.value)
  ? baseRates
  : [...baseRates, speed.value].sort((a, b) => a - b))

function fullscreenChanged() {
  isFullscreen.value = Boolean(document.fullscreenElement?.matches('.video'))
}

async function seek(event: Event) {
  const time = (event.target as HTMLInputElement).valueAsNumber
  seekDraft.value = time
  if (await control('seek', time)) stats.value.time = time
  if (seekDraft.value === time) seekDraft.value = null
}

function decoderLabel() {
  const { decoder, width } = stats.value
  if (decoder === 'd3d11va') return 'D3D11 硬件解码'
  if (decoder === 'videotoolbox') return 'VideoToolbox 硬件解码'
  if (decoder && decoder !== 'no') return decoder
  return width ? '软件解码' : '正在打开'
}
function closeVideoRegion() {
  videoRegionObserver?.disconnect()
  videoRegionObserver = undefined
  embedded.value = false
  if (surfaceOpen) {
    surfaceOpen = false
    void videoSurface?.close().catch(()=>{})
  }
}
function regionBounds() {
  const { x, y, width, height } = videoRegion.value!.getBoundingClientRect()
  return { x, y, width, height }
}
function fullscreen() {
  if (!embedded.value && canDetach && surfaceOpen) return videoSurface!.fullscreen().catch(cause=>{failure.value=cause.message})
  if (!embedded.value) return control('fullscreen')
  const request = document.fullscreenElement
    ? document.exitFullscreen()
    : videoRegion.value?.closest('.video')?.requestFullscreen()
  void request?.catch(cause => { failure.value=cause.message })
}
function watchVideoRegion() {
  videoRegionObserver?.disconnect()
  if (!videoRegion.value) return
  videoRegionObserver = new ResizeObserver(() => {
    if (videoRegion.value) void videoSurface?.resize(regionBounds()).catch(()=>{})
  })
  videoRegionObserver.observe(videoRegion.value)
}
async function control(command, value?, session=stats.value.session) {
  if (!session) return
  const args = command === 'seek' ? { time:value } : value === undefined ? {} : { value }
  try {
    const status = await invoke('control',{session,command,...args})
    return status.running
  }
  catch (cause) { failure.value=cause.message }
}
function keydown(event) {
  if (event.code === 'Escape' && showPlaybackDetails.value && !document.fullscreenElement) {
    showPlaybackDetails.value = false
    playbackDetailsToggle.value?.focus()
    return
  }
  if (!native.value || event.altKey || event.metaKey || event.ctrlKey || event.target.closest?.('button,input,select,textarea')) return
  const command = { Space:'pause', KeyM:'mute', KeyF:'fullscreen', ArrowLeft:'relative', ArrowRight:'relative' }[event.code]
  if (!command) return
  event.preventDefault()
  if (command === 'fullscreen') return fullscreen()
  control(command,command==='relative' ? event.code==='ArrowLeft' ? -10 : 10 : undefined)
}
function tracks(type) { return stats.value.tracks?.filter(track=>track.type===type) || [] }
function trackLabel(t) { return [t.id,t.title,t.lang,t.codec,t.external?'外挂':null].filter(Boolean).join(' · ') }
const countdown=ref(0)
let nextTimer
function advance() {
  if (!item.episode) return step(1)
  clearInterval(nextTimer)
  countdown.value=5
  nextTimer=setInterval(()=>{
    if (--countdown.value===0) {
      clearInterval(nextTimer)
      step(1)
    }
  },1000)
}
let disposed = false
let switching = false
let lastTime: number | undefined
let poll
const peek = ref(null)
let timer
let previewRequest: AbortController | undefined
function hidePreview() {
  clearTimeout(timer)
  previewRequest?.abort()
  previewRequest = undefined
  peek.value = null
}
function preview(event) {
  if (item.remote) return
  if (event.buttons) return hidePreview()
  const bar = event.target.closest('.seek, .art-control-progress, .art-progress')
  const duration = native.value ? stats.value.duration : player?.duration
  if (!bar || !duration) return hidePreview()
  const rect = bar.getBoundingClientRect()
  const time = Math.min(Math.floor(duration-0.01), Math.max(0, Math.floor((event.clientX-rect.left)/rect.width*duration)))
  if (time < 0 || peek.value?.time === time) return
  hidePreview()
  const request = previewRequest = new AbortController()
  peek.value = {time, x:Math.max(94,Math.min(innerWidth-94,event.clientX)), y:rect.top<132 ? rect.bottom+10 : rect.top-126}
  timer = setTimeout(async () => {
    try {
      const {image} = await invokeBackground('preview',{id:item.id,time},request.signal)
      if (!request.signal.aborted && peek.value) peek.value.image = image
    } catch { /* The timestamp remains available when no frame can be decoded. */ }
    finally { if (previewRequest === request) previewRequest = undefined }
  },140)
}
const failure = ref('')
let player: Artplayer | null = null
let saved = 0
let subtitleUrl = ''
function subtitle(event) {
  const file = event.target.files[0]
  if (!file || !player) return
  URL.revokeObjectURL(subtitleUrl)
  subtitleUrl = URL.createObjectURL(file)
  player.subtitle.switch(subtitleUrl, { type: file.name.split('.').pop().toLowerCase(), escape: true })
}
async function launch(inWindow = false) {
  if (disposed || switching) return
  if (native.value && embedded.value === inWindow) return
  hidePreview()
  switching = true
  openingMpv.value = true
  try {
    if (native.value && canDetach && surfaceOpen && videoSurface) {
      const wasEmbedded = embedded.value
      try {
        if (inWindow) {
          embedded.value = true
          await nextTick()
          if (disposed) return
        }
        await videoSurface.place(inWindow ? regionBounds() : undefined, !inWindow)
        if (disposed) return
        embedded.value = inWindow
        watchVideoRegion()
      } catch (cause) {
        embedded.value = wasEmbedded
        failure.value = cause.message
      }
      return
    }
    let previous
    if (native.value) {
      const status = await invoke('status',{})
      if (disposed) return
      if (status.session === stats.value.session) previous = status
    }
    let windowHandle
    let socketPath
    if ((inWindow || canDetach) && videoSurface) {
      if (inWindow) {
        embedded.value = true
        await nextTick()
        if (disposed) return
      }
      surfaceOpen = true
      const surface = await videoSurface.open(inWindow ? regionBounds() : undefined, !inWindow)
      if (disposed) return
      windowHandle = surface.handle
      socketPath = surface.socketPath
      reuseSurface = surface.reusable
      if (!windowHandle && !socketPath) throw Error('无法打开 MPV 播放区域')
      if (inWindow) watchVideoRegion()
    }
    if (player && player.video.readyState >= HTMLMediaElement.HAVE_METADATA) lastTime = player.currentTime
    player?.pause()
    const time = previous?.time ?? lastTime ?? (preferences.resume ? item.time || 0 : 0)
    const opened = await invoke('native',{ id:item.id, time,
      speed:previous?.speed ?? preferences.speed,
      audio:Number.isInteger(previous?.audio) ? previous.audio : item.audioTrack,
      subtitle:previous?.subtitle === false ? 0 : Number.isInteger(previous?.subtitle) ? previous.subtitle : item.subtitleTrack,
      windowHandle, socketPath, reuseSurface, paused:previous?.paused,
      volume:previous?.volume == null ? undefined : Math.min(100,previous.volume), mute:previous?.mute })
    if (disposed) return control('stop',undefined,opened.session)
    clearInterval(poll)
    if (!inWindow && !socketPath) closeVideoRegion()
    stats.value = opened
    native.value = true
    player?.destroy(true)
    player = null
    failure.value = ''
    poll = setInterval(async () => {
      try {
        const status = await invoke('status',{})
        if (disposed || switching || stats.value.session !== opened.session) return
        if (status.session === opened.session) {
          stats.value = status
          item.time=status.time
          item.duration=status.duration
        }
        if (!status.running || status.session !== opened.session) {
          clearInterval(poll)
          native.value=false
          closeVideoRegion()
          if (status.ended && preferences.advance && queue.value.indexOf(item)<queue.value.length-1) advance()
          else if (status.error) failure.value=status.error
          else if (!disposed) current.value=null
        }
      } catch {
        if (switching || stats.value.session !== opened.session) return
        clearInterval(poll)
        native.value=false
        closeVideoRegion()
        failure.value='无法获取 MPV 播放状态'
      }
    }, 500)
  } catch(cause) {
    if (inWindow || canDetach) closeVideoRegion()
    failure.value=cause.message
  }
  finally {
    openingMpv.value = false
    switching = false
  }
}
async function recover() {
  if (!player || switching || disposed || native.value) return
  switching = true
  try {
    const old = player.video.src
    const url = await refreshUrl(item)
    if (disposed) return
    if (old !== url) {
      if (player.video.readyState >= HTMLMediaElement.HAVE_METADATA) lastTime = player.currentTime
      player.destroy(true)
      mountPlayer()
      return
    }
    const code = player.video.error?.code
    if (code === MediaError.MEDIA_ERR_NETWORK) failure.value = '无法读取视频，请检查媒体来源'
    if (triedMpvFallback.value ||
      (code !== MediaError.MEDIA_ERR_DECODE && code !== MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED)) return
    triedMpvFallback.value = true
    switching = false
    await launch()
  } catch (cause) { failure.value = cause.message }
  finally { switching=false }
}
const health = setInterval(() => {
  if (player && !native.value && !player.video.paused) recover()
}, 5000)
onMounted(async () => {
  window.addEventListener("keydown",keydown)
  document.addEventListener('fullscreenchange', fullscreenChanged)
  const available = await videoSurface?.available().catch(()=>null)
  canEmbed.value = Boolean(available?.supported)
  canDetach = Boolean(available?.canDetach)
  if (disposed) return
  if (preferences.engine === 'mpv') return launch()
  if (canEmbed.value) {
    await launch(true)
    if (disposed || native.value) return
    triedMpvFallback.value = true
    canDetach = false
    return launch()
  }
  if (item.useMpv) return launch()
  try {
    await refreshUrl(item)
    if (disposed) return
    mountPlayer()
  } catch (cause) { failure.value=cause.message }
})
function mountPlayer() {
  const art = player = new Artplayer({
  id: 'artPlayer',
  container: '#artPlayer',
  url: item.url,
  volume: 1,
  backdrop: false,
  autoSize: false,
  autoMini: false,
  loop: false,
  flip: true,
  playbackRate: true,
  aspectRatio: true,
  setting: true,
  hotkey: true,
  pip: true,
  airplay: true,
  mutex: true,
  fullscreen: true,
  fullscreenWeb: true,
  subtitleOffset: false,
  screenshot: true,
  miniProgressBar: false,
    lang: 'zh-cn', playsInline: true, autoplay: true,
    moreVideoAttr: { crossOrigin: 'anonymous' }
  })
  art.once('video:loadedmetadata', () => {
    const from = lastTime ?? (preferences.resume ? item.time : 0)
    if (from && from < art.duration) art.currentTime = from
    art.playbackRate = preferences.speed
  })
  art.on('video:timeupdate', () => {
    if (art.video.readyState >= HTMLMediaElement.HAVE_METADATA) lastTime = art.currentTime
    if (Date.now() - saved > 5000) { remember(item, art.video); saved = Date.now() }
  })
  art.on('video:pause', () => remember(item, art.video))
  art.on('video:ended', () => {
    remember(item, art.video)
    if (preferences.advance && queue.value.indexOf(item) < queue.value.length - 1) advance()
  })
  art.on('video:error', recover)
}
onBeforeUnmount(() => {
  window.removeEventListener("keydown",keydown)
  document.removeEventListener('fullscreenchange', fullscreenChanged)
  hidePreview()
  clearInterval(nextTimer)
  disposed=true
  if (native.value && !reuseSurface) void control('stop')
  closeVideoRegion()
  if (item.drive) void invoke('release',{id:item.id}).catch(()=>{})
  clearInterval(poll)
  clearInterval(health)
  if (player && !native.value) remember(item, player.video)
  player?.destroy(false)
  URL.revokeObjectURL(subtitleUrl)
})
</script>
<template>
  <div class="player video" @pointermove="preview" @pointerleave="hidePreview" @pointerdown="hidePreview">
    <div v-if="peek" class="seek-preview" :style="{left:peek.x+'px',top:peek.y+'px'}">
      <img v-if="peek.image" :src="peek.image" alt=""/><time>{{clock(peek.time)}}</time>
    </div>
    <header><button type="button" title="返回" aria-label="返回" @click="current = null"><ChevronLeft/></button>
      <strong :title="item.name">{{ item.name }}</strong>
      <button v-if="!native || embedded" class="window-action" type="button" data-action="open-external"
        title="在独立窗口打开" aria-label="在独立窗口打开" :disabled="openingMpv" @click="launch()">
        <ExternalLink/><span>独立窗口</span>
      </button>
      <button v-else-if="canEmbed" class="window-action" type="button" data-action="open-in-window"
        title="切回本窗口" aria-label="切回本窗口" :disabled="openingMpv" @click="launch(true)">
        <PanelTop/><span>切回本窗口</span>
      </button>
      <label v-if="!native" title="加载字幕"><Captions/><input hidden type="file" accept=".vtt,.srt,.ass" @change="subtitle"/></label>
      <button v-if="queue.length > 1" title="上一个" @click="step(-1)"><SkipBack/></button>
      <button v-if="queue.length > 1" title="下一个" @click="step(1)"><SkipForward/></button>
    </header>
    <section class="next-episode" v-if="countdown" role="status">
      <strong>{{queue[queue.indexOf(item)+1]?.name}}</strong>
      <button @click="step(1)"><SkipForward :size="16"/>下一集（{{countdown}}）</button>
      <button @click="current=null">取消</button>
    </section>
    <div v-if="embedded" ref="videoRegion" class="video-region"/>
    <div v-if="failure" class="playback-error" role="alert">{{ failure }}</div>
    <template v-if="native">
      <p v-if="!embedded" class="native-window-message" role="status">
        {{ triedMpvFallback ? '本窗口无法播放此视频，画面已切换到独立的 MPV 窗口。' : '请切换到独立的 MPV 窗口观看视频。' }}
      </p>
      <footer class="native" aria-label="播放控制">
        <div v-show="!showPlaybackDetails" class="native-primary">
          <button type="button" :title="stats.paused ? '播放' : '暂停'" @click="control('pause')"><Play v-if="stats.paused"/><Pause v-else/></button>
          <input class="seek" aria-label="播放进度" type="range" min="0" :max="duration || 1" step="0.1"
            :value="position" :aria-valuetext="timelineText" :disabled="!duration"
            :style="{ '--played': duration ? position / duration * 100 + '%' : '0%' }"
            @input="seekDraft = $event.target.valueAsNumber" @change="seek" @pointercancel="seekDraft = null"/>
          <span class="playback-time">
            <span v-if="stats.buffering" role="status">缓冲中</span>
            <template v-else>{{ clock(position) }}<span class="duration"> / {{ clock(duration) }}</span></template>
          </span>
          <button type="button" :title="stats.mute ? '取消静音' : '静音'" @click="control('mute')"><VolumeX v-if="stats.mute"/><Volume2 v-else/></button>
          <select class="playback-speed" aria-label="倍速" title="倍速" :value="speed" @change="control('speed',Number($event.target.value))">
            <option v-for="rate in rates" :key="rate" :value="rate">{{ rate }}×</option>
          </select>
          <button type="button" :title="isFullscreen ? '退出全屏' : '全屏'" @click="fullscreen">
            <Minimize v-if="isFullscreen"/><Maximize v-else/>
          </button>
        </div>
        <div v-show="showPlaybackDetails" id="native-playback-details" class="native-details">
          <button title="后退 10 秒" @click="control('relative',-10)"><RotateCcw :size="18"/></button>
          <button title="前进 10 秒" @click="control('relative',10)"><RotateCw :size="18"/></button>
          <label>音量<input aria-label="音量" type="range" min="0" max="100" :value="stats.volume" @change="control('volume',Number($event.target.value))"/></label>
          <label v-if="tracks('audio').length">音轨<select aria-label="音轨" :value="stats.audio" @change="control('audio',Number($event.target.value))">
            <option v-for="track in tracks('audio')" :key="track.id" :value="track.id">{{trackLabel(track)}}</option>
          </select></label>
          <label v-if="tracks('sub').length">字幕<select aria-label="字幕" :value="stats.subtitle || 0" @change="control('subtitle',Number($event.target.value))">
            <option :value="0">关闭</option><option v-for="track in tracks('sub')" :key="track.id" :value="track.id">{{trackLabel(track)}}</option>
          </select></label>
          <template v-if="stats.subtitle">
            <label>字幕延迟（秒）<input aria-label="字幕延迟" type="number" min="-600" max="600" step="0.1" :value="stats.delay" @change="control('delay',Number($event.target.value))"/></label>
            <label>字幕大小<select aria-label="字幕大小" :value="stats.scale" @change="control('scale',Number($event.target.value))">
              <option v-for="rate in [0.5,0.75,1,1.2,1.5,2]" :key="rate" :value="rate">{{Math.round(rate*100)}}%</option>
            </select></label>
          </template>
          <span>{{ decoderLabel() }}</span>
          <span v-if="stats.width">{{ stats.width }} × {{ stats.height }} · {{ stats.format }} · {{ Math.round(stats.fps*100)/100 || '–' }} fps</span>
          <span v-if="item.remote && stats.cached!=null">{{stats.buffering?'正在缓冲':'已缓冲'}} {{Math.max(0,stats.cached).toFixed(1)}} 秒</span>
          <span>解码丢帧 {{ stats.decodeDropped ?? '–' }} · 显示丢帧 {{ stats.dropped ?? '–' }}</span>
        </div>
        <button ref="playbackDetailsToggle" type="button" :title="showPlaybackDetails ? '返回播放控制' : '更多播放设置'"
          :aria-expanded="showPlaybackDetails" aria-controls="native-playback-details" @click="showPlaybackDetails = !showPlaybackDetails">
          <ChevronLeft v-if="showPlaybackDetails"/><Ellipsis v-else/>
        </button>
      </footer>
    </template>
    <div v-show="!native && !embedded" id="artPlayer"/>
  </div>
</template>
<style scoped>
.next-episode{position:absolute;bottom:12%;right:5%;z-index:100;max-width:90%;display:flex;align-items:center;gap:12px;border-radius:8px;padding:14px;background:var(--color-bg-1);color:var(--color-text-1)}
.next-episode strong{overflow-wrap:anywhere}
.next-episode button{display:flex;align-items:center;white-space:nowrap;gap:6px;padding:8px;border-radius:6px}
.next-episode button:first-of-type{background:var(--player-fill);color:white}
.seek-preview{position:fixed;z-index:20000;transform:translateX(-50%);pointer-events:none;display:grid;justify-items:center;background:#121514;color:white;box-shadow:0 3px 16px #0005;border-radius:7px;overflow:hidden;font-variant-numeric:tabular-nums}
.seek-preview img{width:174px;height:92px;object-fit:contain}
.seek-preview time{padding:3px 10px;font-size:12px}
.native-window-message {
  flex: 1;
  display: grid;
  place-items: center;
  margin: 0;
  padding: 12px;
  color: #ccc;
  text-align: center;
}
.video-region { min-height: 0; flex: 1; background: #000; }
.playback-error {
  flex: none;
  padding: 8px 12px;
  background: #34201c;
  color: #ffd1c3;
  font-size: 13px;
  overflow-wrap: anywhere;
}
.native, .native-primary, .native-details {
  display: flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}
.native {
  flex: none;
  box-sizing: border-box;
  height: 46px;
  padding: 0 8px;
  background: var(--video-controls-bg);
  color: var(--video-controls-text);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.native-primary, .native-details { flex: 1; min-width: 0; height: 100%; }
.native-details {
  overflow: auto hidden;
  scrollbar-width: thin;
  padding-inline: 3px;
  overscroll-behavior-x: contain;
}
.native-details > * { flex-shrink: 0; }
.native-details label { display: flex; align-items: center; gap: 5px; }
.native-details > span { color: var(--video-controls-muted); }
.native button, header button, header label {
  display: grid;
  flex: 0 0 30px;
  height: 32px;
  place-items: center;
  padding: 0;
  border-radius: 6px;
}
.native button:hover, header button:hover, header label:hover {
  background: var(--video-controls-hover);
}
#app .video :is(button, select, input):focus-visible {
  outline-color: var(--video-controls-accent);
  outline-offset: -1px;
}
.native svg, header svg { width: 18px; height: 18px; }
.native input[type=range] { width: 78px; accent-color: var(--video-controls-accent); }
.native .seek {
  appearance: none;
  flex: 1;
  min-width: 32px;
  height: 30px;
  margin: 0;
  background: transparent;
  cursor: pointer;
}
.native .seek:disabled { opacity: .5; cursor: default; }
.seek::-webkit-slider-runnable-track {
  height: 5px;
  border-radius: 999px;
  background: linear-gradient(to right,
    var(--video-controls-accent) var(--played), #65656b var(--played));
}
.seek::-webkit-slider-thumb {
  appearance: none;
  width: 12px;
  height: 12px;
  margin-top: -3.5px;
  border-radius: 50%;
  background: var(--video-controls-accent);
}
.playback-time .duration { color: var(--video-controls-muted); }
.native select, .native input[type=number] {
  max-width: 12em;
  min-height: 28px;
  border-radius: 6px;
  border: 1px solid #626267;
  background: #2a2a2e;
  color: var(--video-controls-text);
  font: inherit;
  padding: 2px 4px;
}
.native select { cursor: pointer; }
.native select option { background: #2a2a2e; color: var(--video-controls-text); }
.native input[type=number] { width: 5em; }
.video {
  --video-controls-bg: #18181a;
  --video-controls-text: #f4f4f5;
  --video-controls-muted: #b5b5b9;
  --video-controls-hover: #343438;
  --video-controls-accent: #63dfad;
  display: flex;
  flex-direction: column;
  background: #000;
  color: var(--video-controls-text);
  color-scheme: dark;
}
header {
  display: flex;
  gap: 6px;
  align-items: center;
  height: 42px;
  background: var(--video-controls-bg);
  padding: 0 8px;
  flex: none;
}
header strong { min-width: 0; }
header .window-action {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
  padding-inline: 7px;
  font-size: 13px;
  white-space: nowrap;
}
@media (max-width: 380px) {
  .native, .native-primary, .native-details { gap: 4px; }
  .native { font-size: 12px; }
}
@media (max-width: 320px) {
  header .window-action span, .playback-time .duration { display: none; }
}
strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}
label{cursor:pointer}
#artPlayer{flex:1;min-height:0;width:100%}
</style>
<style scoped lang="less">
.disable {
  cursor: not-allowed;
  pointer-events: none;
  background-color: transparent;
  color: #ACA899;
}

.mpv-embedded-page-error {
  display: flex;
  width: 100%;
  height: 100%;
  align-items: center;
  justify-content: center;
  background: #000;
  color: rgba(255, 255, 255, .72);
  font-size: 14px;
  font-weight: 600;
}

.mpv-video-titlebar {
  position: relative;
  display: flex;
  height: 40px;
  align-items: center;
  border-bottom: 1px solid rgba(255, 255, 255, .08);
  background: rgba(23, 24, 26, .96);
  color: rgba(255, 255, 255, .72);
  z-index: 4;
}

.mpv-window-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-left: 14px;
}

.mpv-window-dot {
  width: 12px;
  height: 12px;
  border: 0;
  border-radius: 50%;
  cursor: pointer;
  opacity: .92;
}

.mpv-window-dot:hover {
  opacity: 1;
  box-shadow: 0 0 0 3px rgba(255, 255, 255, .1);
}

.mpv-window-dot.close { background: #ff5f57; }
.mpv-window-dot.min { background: #febc2e; }
.mpv-window-dot.max { background: #28c840; }

.mpv-window-title {
  position: absolute;
  left: 50%;
  max-width: 55%;
  overflow: hidden;
  color: rgba(255, 255, 255, .48);
  font-size: 12px;
  font-weight: 650;
  text-overflow: ellipsis;
  transform: translateX(-50%);
  white-space: nowrap;
  pointer-events: none;
}

.art-list-icon {
  display: flex;
  align-items: center;
  justify-content: center;
}

.art-list-icon:before {
  content: '\2713';
  font-size: 20px;
  font-weight: bold;
  color: white;
}

:deep(.art-notice) {
  height: 8% !important;
  justify-content: center;
  align-items: center;

  .art-notice-inner {
    background-color: rgba(33, 33, 33, .9);
    color: #fff;
    border-radius: 4px;
    font-size: 16px;
    font-weight: bold;
  }
}

:deep(#artPlayer .JASSUB) {
  position: absolute !important;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 20;
}

:deep(#artPlayer .JASSUB canvas) {
  pointer-events: none;
  transform: translateY(-5%);
}

.danmaku-modal {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  background: var(--app-overlay-bg);
  color: #f1f1f1;
}

.danmaku-full-header {
  position: relative;
  display: flex;
  height: 72px;
  align-items: center;
  justify-content: center;
  border-bottom: 1px solid rgba(255, 255, 255, .12);
}

.danmaku-close-button {
  position: absolute;
  left: 32px;
  top: 18px;
  display: flex;
  width: 34px;
  height: 34px;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 50%;
  background: rgba(255, 255, 255, .7);
  color: #242424;
  cursor: pointer;
  font-size: 34px;
  font-weight: 700;
  line-height: 1;
}

.danmaku-close-button:hover {
  background: rgba(255, 255, 255, .9);
}

.danmaku-full-title {
  color: #f2f2f2;
  font-size: 34px;
  font-weight: 800;
  letter-spacing: 0;
}

.danmaku-full-content {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 28px;
  padding: 36px;
}

.danmaku-full-content-episodes {
  padding-top: 34px;
}

.danmaku-searchbar {
  display: grid;
  grid-template-columns: 132px minmax(0, 1fr) 210px;
  gap: 24px;
  align-items: center;
  padding: 28px;
  border: 1px solid rgba(255, 255, 255, .08);
  border-radius: 22px;
  background: rgba(255, 255, 255, .045);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .04);
}

.danmaku-search-input,
.danmaku-api-select,
.danmaku-search-button {
  min-width: 0;
}

.danmaku-api-select :deep(.arco-select-view-single) {
  height: 48px;
  border: 0;
  border-radius: 9px;
  background: rgba(255, 255, 255, .08);
  color: #f1f1f1;
  font-size: 18px;
  font-weight: 800;
}

.danmaku-input-wrap {
  position: relative;
  display: flex;
  height: 80px;
  align-items: center;
  border-radius: 12px;
  background: rgba(0, 0, 0, .28);
}

.danmaku-search-button-icon {
  position: relative;
  display: inline-block;
  width: 24px;
  height: 24px;
  border: 4px solid currentColor;
  border-radius: 50%;
}

.danmaku-search-icon {
  margin-left: 34px;
  color: rgba(255, 255, 255, .7);
}

.danmaku-search-icon::after,
.danmaku-search-button-icon::after {
  content: '';
  position: absolute;
  width: 12px;
  height: 4px;
  border-radius: 999px;
  background: currentColor;
  transform: translate(15px, 18px) rotate(45deg);
}

.danmaku-search-input {
  flex: 1;
}

.danmaku-search-input :deep(.arco-input-wrapper) {
  height: 80px;
  border: 0;
  background: transparent;
  box-shadow: none;
}

.danmaku-search-input :deep(.arco-input) {
  color: #f1f1f1;
  font-size: 24px;
  font-weight: 800;
}

.danmaku-search-input :deep(.arco-input::placeholder) {
  color: rgba(255, 255, 255, .36);
}

.danmaku-search-button {
  height: 104px;
  border: 0;
  border-radius: 999px;
  background: #f7f7f7;
  color: #060606;
  font-size: 24px;
  font-weight: 900;
}

.danmaku-search-button :deep(.arco-btn-content) {
  display: flex;
  align-items: center;
  gap: 18px;
}

.danmaku-search-button-icon {
  width: 20px;
  height: 20px;
  border-width: 4px;
}

.danmaku-search-tip {
  margin: 4px 8px 8px;
  color: rgba(255, 255, 255, .58);
  font-size: 18px;
  font-weight: 700;
}

.danmaku-result-shell,
.danmaku-episode-shell {
  flex: 1;
  min-height: 0;
  border: 1px solid rgba(255, 255, 255, .07);
  border-radius: 28px;
  background: rgba(0, 0, 0, .08);
  padding: 42px 40px;
}

.danmaku-modal-list {
  display: flex;
  flex-direction: column;
  gap: 20px;
  height: 100%;
  overflow: auto;
}

.danmaku-result-row {
  display: grid;
  grid-template-columns: 80px minmax(0, 1fr) 36px;
  width: 100%;
  min-height: 128px;
  align-items: center;
  gap: 28px;
  border: 1px solid rgba(255, 255, 255, .08);
  border-radius: 22px;
  padding: 24px 36px 24px 28px;
  background: rgba(255, 255, 255, .045);
  color: #f0f0f0;
  text-align: left;
  cursor: pointer;
  transition: background-color .16s ease, border-color .16s ease, transform .16s ease;
}

.danmaku-result-row:hover {
  background: rgba(255, 255, 255, .07);
  border-color: rgba(255, 255, 255, .14);
  transform: translateY(-1px);
}

.danmaku-result-row.is-active {
  border-color: rgba(64, 128, 255, .8);
}

.danmaku-result-icon {
  display: flex;
  width: 80px;
  height: 80px;
  align-items: center;
  justify-content: center;
  border-radius: 20px;
  background: rgba(255, 255, 255, .06);
  color: rgba(255, 255, 255, .68);
}

.danmaku-video-glyph {
  position: relative;
  display: block;
  width: 42px;
  height: 30px;
  border: 4px solid currentColor;
  border-radius: 4px;
}

.danmaku-video-glyph::before {
  content: '';
  position: absolute;
  left: 14px;
  top: 6px;
  width: 0;
  height: 0;
  border-top: 7px solid transparent;
  border-bottom: 7px solid transparent;
  border-left: 11px solid currentColor;
}

.danmaku-video-glyph::after {
  content: '';
  position: absolute;
  left: 10px;
  bottom: -14px;
  width: 20px;
  height: 4px;
  border-radius: 999px;
  background: currentColor;
}

.danmaku-result-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 10px;
}

.danmaku-result-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 24px;
  font-weight: 900;
  line-height: 1.2;
}

.danmaku-result-meta {
  overflow: hidden;
  color: rgba(255, 255, 255, .58);
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 20px;
  font-weight: 800;
  line-height: 1.25;
}

.danmaku-result-arrow {
  color: #3f83ff;
  font-size: 56px;
  font-weight: 300;
  line-height: 1;
}

.danmaku-back-button {
  align-self: flex-start;
  min-width: 190px;
  height: 56px;
  border: 0;
  border-radius: 999px;
  padding: 0 24px;
  background: rgba(255, 255, 255, .07);
  color: #f1f1f1;
  cursor: pointer;
  font-size: 22px;
  font-weight: 900;
}

.danmaku-back-button:hover {
  background: rgba(255, 255, 255, .12);
}

.danmaku-episode-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  align-content: flex-start;
  gap: 16px;
  height: 100%;
  overflow: auto;
  padding: 52px 24px;
}

.danmaku-episode-card {
  display: flex;
  min-height: 180px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 20px;
  border: 1px solid rgba(255, 255, 255, .08);
  border-radius: 20px;
  padding: 24px;
  background: rgba(255, 255, 255, .035);
  color: #f1f1f1;
  cursor: pointer;
  text-align: center;
}

.danmaku-episode-card:hover {
  background: rgba(255, 255, 255, .065);
  border-color: rgba(255, 255, 255, .16);
}

.danmaku-episode-number {
  font-size: 25px;
  font-weight: 900;
}

.danmaku-episode-title {
  max-width: 100%;
  color: rgba(255, 255, 255, .62);
  font-size: 20px;
  font-weight: 800;
  line-height: 1.35;
}

.danmaku-empty {
  display: flex;
  min-height: 260px;
  align-items: center;
  justify-content: center;
  color: rgba(255, 255, 255, .5);
  font-size: 20px;
  font-weight: 800;
}

:global(.danmaku-search-modal) {
  background: transparent;
}

:global(.danmaku-search-modal .arco-modal-header) {
  display: none;
}

:global(.danmaku-search-modal-body) {
  height: 100vh;
  padding: 0 !important;
  background: transparent;
}

:global(.danmaku-search-modal .arco-modal-close-btn) {
  display: none;
}

:global(.danmaku-search-modal .arco-modal-footer) {
  display: none;
}

@media (max-width: 900px) {
  .danmaku-searchbar {
    grid-template-columns: 1fr;
  }

  .danmaku-search-button {
    height: 72px;
  }

  .danmaku-result-row {
    grid-template-columns: 56px minmax(0, 1fr) 24px;
    min-height: 100px;
    gap: 16px;
    padding: 18px;
  }

  .danmaku-result-icon {
    width: 56px;
    height: 56px;
    border-radius: 14px;
  }

  .danmaku-result-title {
    font-size: 18px;
  }

  .danmaku-result-meta {
    font-size: 15px;
  }
}
</style>

<style lang="less">
.danmaku-search-modal {
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, .1);
  border-radius: 18px;
  background:
    radial-gradient(circle at 12% 0%, rgba(63, 131, 255, .12), transparent 34%),
    #15171b;
  box-shadow: 0 28px 90px rgba(0, 0, 0, .56);

  .arco-modal-header,
  .arco-modal-close-btn,
  .arco-modal-footer {
    display: none;
  }
}

.danmaku-search-modal-body {
  height: min(650px, calc(100vh - 80px));
  overflow: hidden;
  padding: 0 !important;
  background: transparent;
}

.danmaku-modal {
  display: flex;
  height: min(650px, calc(100vh - 80px));
  overflow: hidden;
  flex-direction: column;
  background: var(--app-overlay-bg);
  color: #f1f1f1;
}

.danmaku-full-header {
  position: relative;
  display: flex;
  height: 72px;
  flex: 0 0 72px;
  align-items: center;
  justify-content: flex-start;
  padding: 0 64px;
  border-bottom: 1px solid rgba(255, 255, 255, .12);
}

.danmaku-close-button {
  position: absolute;
  right: 22px;
  left: auto;
  top: 20px;
  display: flex;
  width: 28px;
  height: 28px;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, .12);
  background: rgba(255, 255, 255, .06);
  color: rgba(255, 255, 255, .78);
  cursor: pointer;
  font-size: 22px;
  font-weight: 700;
  line-height: 1;
}

.danmaku-header-copy {
  display: grid;
  gap: 3px;
}

.danmaku-full-title {
  color: #f2f2f2;
  font-size: 19px;
  font-weight: 800;
  letter-spacing: 0;
}

.danmaku-full-subtitle {
  color: rgba(255, 255, 255, .46);
  font-size: 12px;
  font-weight: 600;
}

.danmaku-full-content {
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  gap: 12px;
  padding: 18px 20px 20px;
}

.danmaku-searchbar {
  display: grid;
  grid-template-columns: 150px minmax(0, 1fr) 116px;
  gap: 12px;
  align-items: center;
  padding: 12px;
  border: 1px solid rgba(255, 255, 255, .08);
  border-radius: 12px;
  background: rgba(255, 255, 255, .045);
}

.subtitle-searchbar {
  grid-template-columns: 150px 116px minmax(0, 1fr) 116px;
}

.subtitle-format-select .arco-select-view-single {
  min-width: 116px;
}

.danmaku-api-select .arco-select-view-single {
  height: 44px;
  border: 1px solid rgba(255, 255, 255, .22);
  border-radius: 6px;
  background: rgba(255, 255, 255, .04);
  color: #f1f1f1;
  font-size: 16px;
  font-weight: 600;
}

.danmaku-input-wrap {
  position: relative;
  display: flex;
  height: 44px;
  align-items: center;
  border: 1px solid rgba(255, 255, 255, .12);
  border-radius: 6px;
  background: rgba(0, 0, 0, .28);
}

.danmaku-search-icon,
.danmaku-search-button-icon {
  position: relative;
  display: inline-block;
  width: 16px;
  height: 16px;
  border: 2px solid currentColor;
  border-radius: 50%;
}

.danmaku-search-button-icon::after {
  content: '';
  position: absolute;
  width: 8px;
  height: 2px;
  border-radius: 999px;
  background: currentColor;
  transform: translate(11px, 12px) rotate(45deg);
}

.danmaku-search-input {
  min-width: 0;
  flex: 1;
  width: 100%;
}

.danmaku-search-input .arco-input-wrapper {
  height: 42px;
  padding-left: 16px;
  border: 0;
  background: transparent;
  box-shadow: none;
}

.danmaku-search-input .arco-input {
  color: #f1f1f1;
  font-size: 16px;
  font-weight: 600;
}

.danmaku-search-input .arco-input::placeholder {
  color: rgba(255, 255, 255, .36);
}

.danmaku-search-button {
  min-width: 0;
  height: 44px;
  border: 1px solid rgba(255, 255, 255, .22);
  border-radius: 999px;
  background: rgba(255, 255, 255, .92);
  color: #111;
  font-size: 16px;
  font-weight: 700;
}

.danmaku-search-button .arco-btn-content {
  display: flex;
  align-items: center;
  gap: 10px;
}

.danmaku-search-button-icon {
  width: 16px;
  height: 16px;
  border-width: 3px;
}

.danmaku-search-tip {
  margin: 0 4px;
  color: rgba(255, 255, 255, .58);
  font-size: 12px;
  font-weight: 600;
}

.danmaku-result-shell,
.danmaku-episode-shell {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, .07);
  border-radius: 14px;
  background: rgba(0, 0, 0, .08);
  padding: 0;
}

.danmaku-result-toolbar {
  display: flex;
  height: 42px;
  align-items: center;
  justify-content: space-between;
  padding: 0 16px;
  border-bottom: 1px solid rgba(255, 255, 255, .07);
  color: rgba(255, 255, 255, .48);
  font-size: 12px;
  font-weight: 700;
}

.danmaku-modal-list {
  display: flex;
  height: 100%;
  min-height: 0;
  flex-direction: column;
  gap: 8px;
  overflow: auto;
  padding: 10px;
}

.danmaku-result-row {
  display: grid;
  width: 100%;
  min-height: 72px;
  grid-template-columns: 46px minmax(0, 1fr) 54px;
  align-items: center;
  gap: 14px;
  border: 1px solid rgba(255, 255, 255, .08);
  border-radius: 10px;
  padding: 10px 14px 10px 12px;
  background: rgba(255, 255, 255, .045);
  color: #f0f0f0;
  text-align: left;
  cursor: pointer;
}

.danmaku-result-icon {
  display: flex;
  width: 46px;
  height: 46px;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 9px;
  background: rgba(255, 255, 255, .06);
  color: rgba(255, 255, 255, .68);
}

.danmaku-result-poster {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.danmaku-video-glyph {
  position: relative;
  display: block;
  width: 28px;
  height: 20px;
  border: 3px solid currentColor;
  border-radius: 4px;
}

.danmaku-video-glyph::before {
  content: '';
  position: absolute;
  left: 9px;
  top: 4px;
  border-top: 5px solid transparent;
  border-bottom: 5px solid transparent;
  border-left: 8px solid currentColor;
}

.danmaku-video-glyph::after {
  content: '';
  position: absolute;
  left: 7px;
  bottom: -10px;
  width: 14px;
  height: 3px;
  border-radius: 999px;
  background: currentColor;
}

.subtitle-doc-glyph {
  position: relative;
  display: block;
  width: 28px;
  height: 34px;
  border: 3px solid currentColor;
  border-radius: 4px;
}

.subtitle-doc-glyph::before,
.subtitle-doc-glyph::after {
  content: '';
  position: absolute;
  left: 6px;
  right: 6px;
  height: 3px;
  border-radius: 999px;
  background: currentColor;
}

.subtitle-doc-glyph::before {
  top: 10px;
}

.subtitle-doc-glyph::after {
  top: 19px;
}

.danmaku-result-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 6px;
}

.subtitle-result-title-row {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}

.subtitle-result-title-row .danmaku-result-title {
  flex: 1 1 auto;
  min-width: 0;
}

.subtitle-format-badge {
  flex: 0 0 auto;
  border: 1px solid rgba(113, 165, 255, .42);
  border-radius: 4px;
  padding: 2px 5px;
  color: #9dc0ff;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10px;
  font-weight: 800;
  line-height: 1;
}

.danmaku-result-title {
  overflow: hidden;
  color: #f0f0f0;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
  font-weight: 800;
}

.danmaku-result-meta {
  overflow: hidden;
  color: rgba(255, 255, 255, .58);
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 600;
}

.danmaku-result-arrow {
  color: #3f83ff;
  font-size: 38px;
  font-weight: 300;
  line-height: 1;
}

.subtitle-download-arrow {
  color: #71a5ff;
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
  text-align: center;
}

.subtitle-download-arrow.is-loading {
  color: rgba(255, 255, 255, .46);
}

.danmaku-back-button {
  align-self: flex-start;
  min-width: 132px;
  height: 36px;
  border: 0;
  border-radius: 999px;
  padding: 0 24px;
  background: rgba(255, 255, 255, .07);
  color: #f1f1f1;
  cursor: pointer;
  font-size: 13px;
  font-weight: 700;
}

.danmaku-episode-heading {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 0 4px;
}

.danmaku-episode-heading strong {
  overflow: hidden;
  color: #f2f2f2;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 18px;
}

.danmaku-episode-heading span {
  color: rgba(255, 255, 255, .46);
  font-size: 12px;
}

.danmaku-episode-grid {
  display: grid;
  height: 100%;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  align-content: flex-start;
  gap: 16px;
  overflow: auto;
  padding: 14px;
}

.danmaku-episode-card {
  display: flex;
  min-height: 94px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  border: 1px solid rgba(255, 255, 255, .08);
  border-radius: 10px;
  padding: 16px;
  background: rgba(255, 255, 255, .035);
  color: #f1f1f1;
  cursor: pointer;
  text-align: center;
}

.danmaku-episode-number {
  font-size: 15px;
  font-weight: 900;
}

.danmaku-episode-title {
  color: rgba(255, 255, 255, .62);
  font-size: 12px;
  font-weight: 600;
}

.danmaku-empty {
  display: flex;
  min-height: 180px;
  align-items: center;
  justify-content: center;
  color: rgba(255, 255, 255, .5);
  font-size: 15px;
  font-weight: 800;
}

@media (max-width: 900px) {
  .danmaku-searchbar {
    grid-template-columns: 1fr;
  }

  .danmaku-search-button {
    height: 72px;
  }
}
</style>
