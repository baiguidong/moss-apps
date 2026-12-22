<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, shallowRef, computed } from 'vue'
import { ChevronLeft, Minimize2, Maximize2, Play, Pause, SkipForward, SkipBack, X, Music } from 'lucide-vue-next'
import MusicImmersiveStage from './music/MusicImmersiveStage.vue'
import MusicBottomConsole from './music/MusicBottomConsole.vue'
import { queue, preferences, refreshUrl, metadata, invoke, current, step, favorite, clock, remember } from '../library.mjs'
const { item } = defineProps(['item'])
const audio = ref<HTMLAudioElement>()
const analyser = shallowRef<AnalyserNode>()
const time = ref(0), duration = ref(0), playing = ref(false), failure = ref('')
const panel = ref(false), muted = ref(false)
const index = computed(() => queue.value.indexOf(item))
const modes = ['list', 'loop-list', 'loop-one', 'shuffle']
const labels = ['顺序播放','列表循环','单曲循环','随机播放']
const supported = !!document.createElement('canvas').getContext('webgl2')
const fresh = ref(!supported || preferences.visual === 'fresh')
const showLyrics = ref(false)
const lines = computed(() => (item.info?.lyrics || '').split(/\r?\n/).flatMap(line => {
  const text = line.replace(/\[.*?\]/g,'').trim()
  return Array.from(line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g),m=>({ time:Number(m[1])*60+Number(m[2]), text }))
}).sort((a,b)=>a.time-b.time))
const active = computed(()=>lines.value.findLastIndex(line=>line.time<=time.value))
let recovering = false
async function recover() {
  if (disposed || recovering || !audio.value) return
  recovering = true
  try {
    const old = audio.value.src
    const next = await refreshUrl(item)
    if (next !== old) {
      const from = time.value
      audio.value.src = next
      audio.value.currentTime = from
      await audio.value.play()
    } else if (preferences.engine !== 'web') {
      await invoke('native',{id:item.id,time:time.value})
      failure.value = '正在 MPV 窗口播放'
    } else failure.value = '此音频不支持内置播放'
  } catch(e) { failure.value=e.message }
  finally { recovering=false }
}
let context: AudioContext
function toggle() {
  if (!audio.value.paused) return audio.value.pause()
  context?.resume()
  audio.value.play().catch(reason => {
    if (reason.name !== 'NotAllowedError' && reason.name !== 'AbortError') failure.value = '无法播放此音频'
  })
}
function next() {
  if (mode.value === 0 && index.value === queue.value.length - 1) return
  if (mode.value === 2 || queue.value.length === 1) { audio.value.currentTime = 0; toggle(); return }
  step(mode.value === 3 ? 1 + Math.floor(Math.random() * (queue.value.length - 1)) : 1)
}
function drag(event, change) {
  const box = event.currentTarget.getBoundingClientRect()
  const move = e => change(Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)))
  move(event)
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', () => window.removeEventListener('mousemove', move), { once: true })
}
let disposed=false
const handlers = {
  play:()=>{ if(audio.value.paused) toggle() },
  pause:()=>audio.value.pause(),
  nexttrack:()=>step(1), previoustrack:()=>step(-1),
  seekto:({seekTime})=>{ if(Number.isFinite(seekTime)) audio.value.currentTime=seekTime },
  stop:()=>{current.value=null}
}
function mediaKeys(enabled) {
  if (!navigator.mediaSession) return
  navigator.mediaSession.metadata=enabled?new MediaMetadata({title:item.title,artist:item.artist||'',album:item.album||''}):null
  for(const [name,fn] of Object.entries(handlers)) {
    try {navigator.mediaSession.setActionHandler(name as MediaSessionAction,enabled?fn:null)} catch {}
  }
}
onMounted(async () => {
  if(item.drive) {
    try { await refreshUrl(item) } catch(error) {failure.value=error.message;return}
    if(disposed) return
    audio.value.src=item.url
  }
  mediaKeys(true)
  audio.value.volume = volume.value
  context = new AudioContext()
  const node = context.createMediaElementSource(audio.value)
  analyser.value = context.createAnalyser()
  const eq = context.createBiquadFilter()
  const preset = preferences.effect
  eq.type = preset === 'voice' ? 'peaking' : preset === 'treble' ? 'highshelf' : 'lowshelf'
  eq.frequency.value = preset === 'voice' ? 1800 : preset === 'treble' ? 6000 : 150
  eq.gain.value = preset === 'flat' ? 0 : 5
  node.connect(eq).connect(analyser.value).connect(context.destination)
  metadata(item).catch(()=>{})
  toggle()
})
onBeforeUnmount(() => {
  disposed=true
  mediaKeys(false)
  if(current.value?.kind!=='audio') mini.value=false
  if(item.drive) void invoke('release',{id:item.id}).catch(()=>{})
  remember(item, audio.value)
  audio.value.pause()
  context?.close()
})
</script>
<script lang="ts">
import { ref as state } from 'vue'
const mini=state(false)
const mode = state(0), volume = state(1)
</script>
<template>
  <div class="player music" :class="{mini}">
    <audio ref="audio" crossorigin="anonymous" :src="item.drive?undefined:item.url" :muted="muted"
      @play="playing=true" @pause="playing=false" @ended="next"
      @loadedmetadata="duration=audio.duration" @timeupdate="time=audio.currentTime"
      @error="recover"/>
    <template v-if="mini">
      <img v-if="item.cover" :src="item.cover" alt=""/><Music v-else :size="20"/>
      <button class="mini-title" title="展开播放器" @click="mini=false"><strong>{{item.title}}</strong><small>{{failure || item.artist || item.album}}</small></button>
      <button title="上一首" @click="step(-1)"><SkipBack :size="17"/></button>
      <button class="mini-toggle" :title="playing?'暂停':'播放'" @click="toggle"><Pause v-if="playing" :size="18"/><Play v-else :size="18"/></button>
      <button title="下一首" @click="step(1)"><SkipForward :size="17"/></button>
      <input aria-label="音乐进度" type="range" min="0" step="0.1" :max="duration" :value="time" @input="audio.currentTime=Number($event.target.value)"/>
      <small>{{clock(time)}} / {{clock(duration)}}</small>
      <button title="展开" @click="mini=false"><Maximize2 :size="16"/></button>
      <button title="停止播放" @click="current=null"><X :size="18"/></button>
    </template>
    <template v-else>
    <button class="shrink" title="迷你播放" @click="mini=true"><Minimize2 :size="18"/></button>
    <button class="close" title="返回" @click="current=null"><ChevronLeft/></button>
    <MusicImmersiveStage :key="String(fresh)" :playing="playing" :audio-el="audio" :analyser="analyser"
      :title="item.title" :artist="item.artist||item.album" :cover-url="item.cover||''" :current-time="time"
      :show-lyrics="showLyrics" :has-lyrics="!!lines.length" :meta-load="false" :lyric-lines="lines" :active-line="active" @seek-lyric="audio.currentTime=$event"
      lyric-debug-text="" lyric-debug-title="" :visual-fx="{playerInterface:fresh?'fresh':'particleStage'}"/>
    <div v-if="panel" class="queue">
      <button v-for="track in queue" :key="track.id" :class="{selected:track===item}" @click="current=track">{{ track.title }}</button>
    </div>
    <MusicBottomConsole :title="item.title" :album="item.album" :artist="item.artist||''" :cover-url="item.cover||''" :ext="item.name.split('.').pop().toUpperCase()"
      :index="index" :total="queue.length" :playing="playing" :loading="!duration" :meta-load="false" :err-msg="failure"
      :show-lyrics="showLyrics" @toggle-lyrics="showLyrics=!showLyrics" :show-panel="panel" :show-fx-panel="fresh" :is-fav="!!item.favorite" :muted="muted" :vol="volume"
      :progress-percent="duration ? time/duration*100 : 0" :display-time="clock(time)" :duration-text="clock(duration)"
      :mode="modes[mode]" :mode-label="labels[mode]" :mode-on="mode!==0" lyric-debug-text="" lyric-debug-title=""
      @toggle-play="toggle" @prev="step(-1)" @next="step(1)" @cycle-mode="mode=(mode+1)%4"
      @toggle-fav="favorite(item)" @toggle-mute="muted=!muted" @toggle-panel="panel=!panel"
      @toggle-fx="supported ? fresh=!fresh : failure='此设备不支持 WebGL 2'"
      @progress-down="drag($event, x=>audio.currentTime=x*duration)" @volume-down="drag($event, x=>audio.volume=volume=x)"/>
    </template>
  </div>
</template>
<style scoped>
.shrink{position:absolute;top:12px;left:66px;padding:10px;border-radius:50%;background:#161b18aa;color:white;z-index:10;display:flex}
.player.music.mini{position:fixed;inset:auto 0 0;height:68px;display:flex;align-items:center;flex-direction:row;background:var(--color-bg-1);color:var(--color-text-1);border-top:1px solid var(--color-border-2);padding:0 18px;gap:10px;z-index:35}
.mini img{width:42px;height:42px;border-radius:5px}
.mini button{display:flex;align-items:center;padding:7px;border-radius:50%}
.mini button:hover{background:var(--player-tint)}
.mini button.mini-title{display:grid;min-width:0;flex:1;text-align:left;border-radius:4px;gap:3px}
.mini-title>*{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mini .mini-toggle{background:var(--player-fill);color:#fff;padding:10px}
.mini small{color:var(--color-text-3);font-variant-numeric:tabular-nums}
.mini input{width:28%;accent-color:var(--player-green)}
@media(max-width:640px){.player.music.mini{padding:0 6px;gap:2px}.mini>small,.mini>img,.mini>svg{display:none}.mini input{position:absolute;inset:-9px 0 auto;width:100%;margin:0}}
.queue{position:absolute;right:16px;bottom:110px;width:min(330px,90%);max-height:60%;overflow:auto;background:#222e;z-index:10;border-radius:10px;padding:8px}
.queue button{display:block;text-align:left;width:100%;padding:10px;overflow-wrap:anywhere}
.queue button:hover{background:#ffffff10}
.queue .selected{color:#ff8700}
</style>
