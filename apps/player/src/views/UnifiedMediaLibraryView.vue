<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, reactive, ref, defineAsyncComponent } from 'vue'
import DavBrowser from '../components/DavBrowser.vue'
import LocalPoster from '../components/LocalPoster.vue'
import ArticleMatch from '../components/ArticleMatch.vue'
import { Cloud, Network, Settings, Search, X, Play, ChevronDown, ChevronLeft, Folder, Library, Ellipsis, Plus, Heart,
  History, Film, Music, Grid2X2, List, RefreshCw, Trash2, FolderPlus, FilePlay, Tv } from 'lucide-vue-next'
import { seriesQueue } from '../episodes.mjs'
import { t } from '../i18n'
import { cloud, sync, checkSources, revision, metadata, preferences, configure, load, items, roots, error, busy, current, videos, songs, play, favorite, clock } from '../library.mjs'
import SourceEmptyState from '../components/SourceEmptyState.vue'
import UnifiedMediaRow from '../components/UnifiedMediaRow.vue'
import MusicLibraryBrowser from '../layout/music/MusicLibraryBrowser.vue'
const loadVideoPage = () => import('../layout/PageVideo.vue')
const PageVideo = defineAsyncComponent(loadVideoPage)
const PageMusic = defineAsyncComponent(() => import('../layout/PageMusic.vue'))

const sidebarCollapsed = ref(innerWidth < 700)
const expanded = reactive({ home: true, library: true, files: true })
const query = ref('')
const page = ref('home')
const section = computed(() => query.value ? 'search' : page.value)
const isSearchPage = computed(() => section.value === 'search')
const collectionMode = ref('grid')
const dialog = ref<HTMLDialogElement>()
const detail = ref(null)
const settings = ref<HTMLDialogElement>()
function showDetail(item) {
  detail.value = item
  season.value = item.episode?.season ?? 1
  metadata(item).catch(cause=>{ if (cause.code !== 'APP_ACTION_CANCELED') item.failed = true })
}
const episodes = computed(() => seriesQueue(detail.value,videos.value))
const seasons = computed(() => [...new Set(episodes.value.map(v=>v.episode.season))])
const season = ref(1)
const seasonEpisodes = computed(() => episodes.value.filter(v=>v.episode.season===season.value))
const groups = [
  { id: 'resume', title: '继续观看', icon: History },
  { id: 'favorites', title: '收藏夹', icon: Heart },
  { id: 'movies', title: '电影', icon: Film },
  { id: 'tv', title: '电视剧', icon: Tv },
  { id: 'music', title: '音乐', icon: Music }
]
const title = computed(() => groups.find(g => g.id === section.value)?.title ||
  ({ drive:'Moss 云盘', dav:'WebDAV', home: '主屏幕', files: '文件', search: '搜索', library: '媒体库' })[section.value] ||
  roots.value.find(root => root.id === section.value)?.title)
function navigate(id) {
  query.value = ''
  page.value = id
  filters.genre='';filters.year=''
  if (innerWidth < 700) sidebarCollapsed.value = true
}
const showHome = () => navigate('home')
const episode = item => item.episode
function selection(id) {
  switch (id) {
    case 'resume': return videos.value.filter(v => v.time > 0).sort((a,b) => b.updated - a.updated)
    case 'favorites': return items.value.filter(v => v.favorite)
    case 'movies': return videos.value.filter(v => !episode(v))
    case 'tv': {
      const grouped = new Map()
      for (const video of videos.value.filter(episode)) {
        const key=video.sources[0]+video.episode.key
        const prev=grouped.get(key)
        if (!prev || (video.updated||0)>(prev.updated||0) || (!prev.updated && !video.updated &&
            (video.episode.season-prev.episode.season || video.episode.number-prev.episode.number)<0)) grouped.set(key,video)
      }
      return [...grouped.values()]
    }
    case 'music': return songs.value
    case 'search': return items.value.filter(v => [v.name,v.article?.title,v.nfo?.title,...(v.nfo?.genres||[])].join(' ').toLowerCase().includes(query.value.trim().toLowerCase()))
    case 'library': return items.value
    default: return items.value.filter(v => v.sources.includes(id))
  }
}
function titleFor(item,id) {
  return item.article?.title || item.nfo?.title || (id==='tv'?item.episode.title:item.title)
}
function row(id,list=selection(id)) {
  return { key: id, title: groups.find(g => g.id === id)?.title, landscape: id === 'resume',
    more: () => navigate(id), cards: list.map(item => ({
      key: item.id, title: titleFor(item,id), image:item.cover, video: item.kind === 'video' ? item.id : undefined, revision:revision.value, subtitle: item.time ? clock(item.time) + ' / ' + clock(item.duration) : item.episode ? '第 '+item.episode.season+' 季 · 第 '+item.episode.number+' 集' : item.nfo ? [item.nfo.year,item.nfo.genres[0],item.nfo.rating && item.nfo.rating+' 分'].filter(Boolean).join(' · ') || item.album : item.album,
      progress: item.duration ? item.time / item.duration * 100 : 0,
      action: () => id === 'resume' || item.kind === 'audio' ? play(item) : showDetail(item),
      contextMenu: e => { e.preventDefault(); favorite(item) }
    })) }
}
const rows = computed(() => groups.map(g => row(g.id)).filter(r => r.cards.length))
const filters=reactive({genre:'',year:'',order:'default'})
const filmPage=computed(()=>['movies','tv'].includes(section.value))
const choices=computed(()=>selection(section.value))
const years=computed(()=>[...new Set(choices.value.map(v=>v.nfo?.year).filter(Boolean))].sort().reverse())
const genres=computed(()=>[...new Set(choices.value.flatMap(v=>v.nfo?.genres||[]))].sort())
const activeRow = computed(() => {
  if(!filmPage.value) return row(section.value)
  const list=choices.value.filter(v=>(!filters.genre || v.nfo?.genres.includes(filters.genre)) && (!filters.year || v.nfo?.year===filters.year))
  if(filters.order==='rating') list.sort((a,b)=>(b.nfo?.rating||0)-(a.nfo?.rating||0))
  if(filters.order==='title') list.sort((a,b)=>titleFor(a,section.value).localeCompare(titleFor(b,section.value),'zh'))
  if(filters.order==='recent') list.sort((a,b)=>(b.updated||0)-(a.updated||0))
  return row(section.value,list)
})
async function add(kind) {
  dialog.value.close()
  if (await load('pick', { kind })) showHome()
}
const compact = matchMedia('(max-width: 700px)')
function resize() { sidebarCollapsed.value = compact.matches }
let watcher, syncTimer
let preparePlayback: number | undefined
let disposed = false
const syncWhenOnline=()=>void sync()
onMounted(async () => {
  compact.addEventListener('change', resize)
  watcher=setInterval(()=>{ if(!detail.value && roots.value.length) checkSources() },3000)
  await load()
  if (disposed) return
  preparePlayback = window.requestIdleCallback(() => {
    void loadVideoPage().catch(()=>{})
    void window.mossApp.videoSurface?.prepare?.().catch(()=>{})
  }, { timeout:750 })
  await sync('status')
  if (disposed) return
  void sync()
  syncTimer=setInterval(syncWhenOnline,60000)
  window.addEventListener('online',syncWhenOnline)
})
onBeforeUnmount(() => {
  disposed = true
  clearInterval(watcher)
  clearInterval(syncTimer)
  if (preparePlayback !== undefined) window.cancelIdleCallback(preparePlayback)
  window.removeEventListener('online',syncWhenOnline)
  compact.removeEventListener('change', resize)
})
</script>

<template>
  <div class="unified-library" data-testid="unified-media-library">
    <aside class="unified-sidebar" :class="{ collapsed: sidebarCollapsed }">
      <div class="sidebar-navigation">
      <label class="sidebar-search" @click="sidebarCollapsed = false"><Search :size="16" /><input v-model="query" :placeholder="t('unified.searchHome')" :aria-label="t('unified.searchHome')" /><button v-if="query" class="search-clear" :aria-label="t('common.close')" @click.stop="query = ''"><X :size="14" /></button></label>
      <div class="group-header"><button class="group-heading" :class="{ selected: section === 'home' }" @click="showHome"><Play :size="20" /><span>{{ t('unified.home') }}</span></button><button class="group-toggle" :aria-expanded="expanded.home" :aria-label="t('unified.expandGroup', { name: t('unified.home') })" @click="expanded.home = !expanded.home"><ChevronDown :size="14" /></button></div>
      <div v-show="expanded.home" class="nav-children">
        <button v-for="item in groups.slice(0,2)" :key="item.id" :class="{ selected: section === item.id }" @click="navigate(item.id)"><component :is="item.icon" :size="18" /><span>{{ item.title }}</span></button>
      </div>
      <div class="group-header"><button class="group-heading" :class="{ selected: section === 'library' }" @click="navigate('library')"><Library :size="20" /><span>{{ t('media.library') }}</span></button><button class="group-toggle" :aria-expanded="expanded.library" :aria-label="t('unified.expandGroup', { name: t('media.library') })" @click="expanded.library = !expanded.library"><ChevronDown :size="14" /></button></div>
      <div v-show="expanded.library" class="nav-children">
        <button v-for="item in groups.slice(2)" :key="item.id" :class="{ selected: section === item.id }" @click="navigate(item.id)"><component :is="item.icon" :size="18" /><span>{{ item.title }}</span></button>
      </div>
      <div class="group-header"><button class="group-heading" :class="{ selected: section === 'files' }" @click="navigate('files')"><Folder :size="20" /><span>{{ t('unified.files') }}</span></button><button class="group-toggle" :aria-expanded="expanded.files" :aria-label="t('unified.expandGroup', { name: t('unified.files') })" @click="expanded.files = !expanded.files"><ChevronDown :size="14" /></button></div>
      <div v-show="expanded.files" class="nav-children">
        <button v-for="root in roots" :key="root.id" :class="{selected: section === root.id}" @click="navigate(root.id)"><Folder :size="18"/><span>{{ root.title }}</span></button>
        <button title="Moss 云盘" :class="{selected:section==='drive'}" @click="navigate('drive')"><Cloud :size="18"/><span>Moss 云盘</span></button>
        <button title="WebDAV" :class="{selected: section === 'dav'}" @click="navigate('dav')"><Network :size="18"/><span>WebDAV</span></button>
      </div>
      </div>
      <div class="sidebar-footer">
        <button class="sidebar-footer-toggle" :aria-label="t(sidebarCollapsed ? 'book.expandSidebar' : 'book.collapseSidebar')" @click="sidebarCollapsed = !sidebarCollapsed"><Ellipsis :size="20" /></button>
      </div>
    </aside>
    <main class="unified-pane" :class="{ 'search-pane': isSearchPage, 'music-pane': section === 'music' }">
      <header class="unified-toolbar">
        <button v-if="section !== 'home'" class="round-button back-button" title="返回" @click="showHome"><ChevronLeft :size="20"/></button>
        <h1>{{ title }}</h1>
        <span style="flex:1"></span>
        <button v-if="!['home','music','dav','drive'].includes(section)" class="round-button" title="切换视图" @click="collectionMode = collectionMode === 'grid' ? 'list' : 'grid'"><Grid2X2 v-if="collectionMode === 'grid'" :size="18"/><List v-else :size="18"/></button>
        <button v-if="roots.length && !['dav','drive'].includes(section)" class="round-button" title="刷新媒体库" :disabled="busy" @click="load('refresh')"><RefreshCw :size="18"/></button>
        <button class="round-button" title="播放设置" @click="settings.showModal()"><Settings :size="18"/></button>
        <button class="round-button" title="添加来源" :disabled="busy" @click="dialog.showModal()"><Plus :size="20"/></button>
      </header>
      <div v-if="busy" class="library-scan-status" role="status">正在读取媒体库…</div>
      <div v-if="error" class="notice" role="alert">{{ error }} <button @click="error = ''">关闭</button></div>
      <div v-if="section === 'home'" class="unified-home" :class="{ 'source-screen-empty': !items.length }">
        <UnifiedMediaRow v-for="shelf in rows" :key="shelf.key" :row="shelf"/>
        <SourceEmptyState v-if="!items.length && !busy" home @add="dialog.showModal()"/>
      </div>
      <div v-else-if="section === 'files'" class="file-source-browser" :class="{ 'file-source-list': collectionMode === 'list', 'file-sources-empty': !roots.length }">
        <SourceEmptyState v-if="!roots.length" @add="dialog.showModal()"/>
        <div v-for="root in roots" :key="root.id" class="local-source">
          <button class="file-source-card" @click="navigate(root.id)"><div class="file-source-art"><Folder :size="52"/></div><strong>{{ root.title }}</strong></button>
          <button class="remove" title="移除来源" @click="load('forget', { id:root.id })"><Trash2 :size="16"/></button>
        </div>
      </div>
      <DavBrowser v-else-if="section === 'dav' || section==='drive'" :key="section" :drive="section==='drive'"/>
      <MusicLibraryBrowser v-else-if="section === 'music'"/>
      <div v-else class="unified-home category-collection">
        <div v-if="filmPage" class="film-filters">
          <select v-if="genres.length" aria-label="类型" v-model="filters.genre"><option value="">全部类型</option><option v-for="g in genres" :key="g">{{g}}</option></select>
          <select v-if="years.length" aria-label="年份" v-model="filters.year"><option value="">全部年份</option><option v-for="y in years" :key="y">{{y}}</option></select>
          <select aria-label="排序" v-model="filters.order"><option value="default">默认排序</option><option value="title">片名</option><option value="rating">评分优先</option><option value="recent">最近播放</option></select>
          <small>{{activeRow.cards.length}} 部</small>
        </div>
        <p v-if="!activeRow.cards.length" class="film-empty">没有匹配的媒体</p>
        <UnifiedMediaRow :key="section" :row="activeRow" :show-more="false" :mode="collectionMode"/>
      </div>
    </main>
    <dialog ref="dialog" class="local-picker" @click.self="dialog.close()">
      <h2>添加来源</h2>
      <button @click="add('directory')"><FolderPlus/>本地文件夹</button>
      <button @click="add('file')"><FilePlay/>本地文件</button>
      <button @click="add('directory')"><Network/>已挂载的 SMB 共享</button>
      <button @click="dialog.close(); navigate('drive')"><Cloud/>Moss 云盘</button>
      <button @click="dialog.close(); navigate('dav')"><Network/>WebDAV</button>
      <button @click="dialog.close()">取消</button>
    </dialog>
    <dialog ref="settings" class="local-picker prefs">
      <h2>播放设置</h2>
      <label>视频播放方式<select :value="preferences.engine === 'mpv' ? 'mpv' : 'web'" @change="configure('engine',$event.target.value)">
        <option value="web">优先本窗口（不兼容时打开 MPV）</option>
        <option value="mpv">独立 MPV 窗口</option>
      </select></label>
      <label>播放速度<select :value="preferences.speed" @change="configure('speed',Number($event.target.value))">
        <option v-for="x in [0.5,0.75,1,1.25,1.5,2]" :value="x">{{x}}×</option>
      </select></label>
      <label>记住播放位置<input type="checkbox" :checked="preferences.resume" @change="configure('resume',$event.target.checked)"></label>
      <label>同步 WebDAV 观看进度<input type="checkbox" :checked="cloud.enabled" :disabled="cloud.busy" @change="sync($event.target.checked?'enable':'disable')"></label>
      <div v-if="cloud.enabled" class="sync-row">
        <small>{{cloud.busy?'同步中…':'上次同步 '+new Date(cloud.last).toLocaleTimeString()}}</small>
        <button title="立即同步" :disabled="cloud.busy" @click="sync('now')"><RefreshCw :size="15"/>立即同步</button>
      </div>
      <small v-if="cloud.message" role="alert">{{cloud.message}}</small>
      <label>自动播放下一个<input type="checkbox" :checked="preferences.advance" @change="configure('advance',$event.target.checked)"></label>
      <label>音乐音效<select :value="preferences.effect" @change="configure('effect',$event.target.value)">
        <option value="flat">原声</option><option value="bass">低音增强</option><option value="voice">人声</option><option value="treble">明亮</option>
      </select></label>
      <label>音乐界面<select :value="preferences.visual" @change="configure('visual',$event.target.value)">
        <option value="particleStage">粒子舞台</option><option value="fresh">清爽界面</option>
      </select></label>
      <button @click="settings.close()">完成</button>
    </dialog>
    <section v-if="detail" class="detail">
      <LocalPoster :id="detail.id" :key="detail.id"/>
      <button class="close" title="返回" @click="detail = null"><ChevronLeft/></button>
      <div class="detail-body">
        <p class="source-line">{{ detail.article ? detail.name : detail.album }} · {{ (detail.size/1048576).toFixed(1) }} MB</p>
        <h1>{{ detail.article?.title || detail.nfo?.title || detail.title }}</h1>
        <p v-if="detail.nfo" class="nfo-meta">{{[detail.nfo.year,...detail.nfo.genres,detail.nfo.rating && detail.nfo.rating+' 分'].filter(Boolean).join(' · ')}}</p>
        <p v-if="detail.nfo?.plot && !detail.article" class="nfo-plot">{{detail.nfo.plot}}</p>
        <ArticleMatch :key="detail.id" :item="detail" @update="detail.article=$event"/>
        <p v-if="detail.failed">暂时无法读取音视频信息</p>
        <template v-if="detail.info">
          <p class="specs" v-if="detail.info.video.length">{{ detail.info.year }} {{ detail.info.video[0].width }} × {{ detail.info.video[0].height }} · {{ detail.info.video[0].codec.toUpperCase() }} · {{ clock(detail.info.duration) }}</p>
          <label v-if="detail.info.audio.length">音轨
            <select v-model="detail.audioTrack" @change="detail.useMpv=true">
              <option :value="undefined">自动</option>
              <option v-for="(a,i) in detail.info.audio" :value="i+1">{{ i+1 }} · {{a.title || a.language}} {{a.codec}} {{a.channels}} 声道</option>
            </select>
          </label>
          <label v-if="detail.info.subtitles.length">字幕
            <select v-model="detail.subtitleTrack" @change="detail.useMpv=true">
              <option :value="undefined">自动</option><option :value="0">关闭</option>
              <option v-for="(a,i) in detail.info.subtitles" :value="i+1">{{i+1}} · {{a.title || a.language}} {{a.codec}}</option>
            </select>
          </label>
        </template>
        <p class="episodes" v-if="seasons.length>1"><button v-for="n in seasons" :key="n" :class="{chosen:n===season}" @click="season=n">第 {{n}} 季</button></p>
        <p v-if="episodes.length>1" class="episodes"><button v-for="ep in seasonEpisodes" :key="ep.id" :title="ep.name" :class="{chosen:ep===detail}" @click="showDetail(ep)">{{ep.episode.number}}</button></p>
        <p></p>
        <button class="start" @click="play(detail)"><Play :size="18" fill="currentColor"/>{{ preferences.resume && detail.time ? '继续观看 ' + clock(detail.time) : '播放' }}<template v-if="preferences.engine === 'mpv'">（独立 MPV 窗口）</template><template v-else-if="detail.useMpv">（MPV）</template></button>
        <button :title="detail.favorite ? '取消收藏' : '收藏'" @click="favorite(detail)"><Heart :fill="detail.favorite ? 'var(--player-green)' : 'none'"/></button>
      </div>
    </section>
    <component v-if="current" :is="current.kind === 'video' ? PageVideo : PageMusic" :key="current.id" :item="current"/>
  </div>
</template>
<style scoped>
.source-reorder-hint{grid-column:1/-1;display:flex;justify-content:space-between;align-items:center;gap:16px;color:var(--color-text-3);font-size:13px}
.source-reorder-hint button{background:transparent;border:0;color:var(--player-green);font:inherit;cursor:pointer;padding:8px 12px}
.file-source-handle{display:flex;align-items:center;justify-content:center;min-width:40px;min-height:40px;cursor:grab;touch-action:none}
.file-source-handle:active,.is-reordering .file-source-card:active{cursor:grabbing}
.is-reordering:not(.file-source-list) .file-source-card{cursor:grab;animation:source-card-wiggle .24s ease-in-out infinite alternate;transform-origin:50% 55%}
.is-reordering:not(.file-source-list) .file-source-card:nth-child(even){animation-delay:-.12s}
.favorite-page-wrap.is-reordering .favorite-shortcut{cursor:grab;animation:source-card-wiggle .24s ease-in-out infinite alternate;transform-origin:50% 55%;-webkit-user-drag:element;user-select:none}
.favorite-page-wrap.is-reordering .favorite-shortcut:nth-child(even){animation-delay:-.12s}
.favorite-page-wrap.is-reordering .favorite-shortcut:active{cursor:grabbing}
.file-source-card.source-dragging{position:relative;z-index:10;opacity:1;animation:none!important;transition:none!important;pointer-events:none;cursor:grabbing;background:var(--color-bg-1);box-shadow:0 12px 32px #0006;border-radius:10px}
.file-source-list .file-source-card{transition:transform .16s ease;user-select:none}
.file-source-card.source-drop-target .file-source-art{outline:2px solid var(--player-green);outline-offset:3px}
@keyframes source-card-wiggle{from{transform:rotate(-.7deg)}to{transform:rotate(.7deg)}}
@media(prefers-reduced-motion:reduce){.is-reordering:not(.file-source-list) .file-source-card,.favorite-page-wrap.is-reordering .favorite-shortcut{animation:none;outline:1px dashed var(--player-green);outline-offset:4px}}
.favorite-page-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(172px,220px));gap:30px 24px}
.favorite-page-grid .favorite-shortcut{width:100%}
.source-shortcuts .row-heading{display:flex;align-items:center;justify-content:space-between;margin-bottom:14px}
.source-shortcuts .row-heading h2{margin:0}
.source-shortcuts .row-heading button{border:0;background:transparent;color:var(--player-green);cursor:pointer}
.unified-loading-state{display:flex;align-items:center;justify-content:center;min-height:56vh}
.unified-toolbar .round-button{padding:0;box-sizing:border-box;overflow:hidden;place-items:center}
.unified-library{display:flex;height:100%;min-height:0;background:var(--color-bg-1);color:var(--color-text-1)}
:global(#xbybody .unified-library .music-pane), :global(#xbybody .unified-library .music-pane .unified-toolbar){background:#000!important}
.unified-sidebar{display:flex;flex-direction:column;min-height:0;overflow:hidden!important}
.sidebar-navigation{flex:1;min-height:0;overflow-y:auto}
.sidebar-footer{flex-shrink:0;padding-top:12px}
.sidebar-footer-toggle{margin-bottom:24px;transform:rotate(90deg);color:var(--color-text-3)!important}
.unified-sidebar.collapsed{width:76px!important;padding:16px 10px}
.collapsed .nav-children,.collapsed .group-toggle,.collapsed .group-heading span,.collapsed .sidebar-search input{display:none!important}
.collapsed .group-header{justify-content:center;margin-top:20px}
.collapsed .group-heading{justify-content:center!important;padding:10px!important}
.collapsed .sidebar-search{justify-content:center;padding:10px;cursor:text}
.unified-sidebar{width:258px;flex-shrink:0;padding:18px 12px;overflow-y:auto;border-right:1px solid var(--color-border-2);background:var(--color-bg-2)}
.sidebar-search{display:flex;align-items:center;gap:8px;padding:10px 12px;border:1px solid var(--color-border-2);border-radius:20px;margin-bottom:18px;color:var(--color-text-3)}
.sidebar-search input{width:100%;min-width:0;border:0;outline:none;background:transparent;color:var(--color-text-1)}
button{font:inherit;color:inherit;cursor:pointer}
.group-heading,.nav-children button{display:flex;align-items:center;gap:12px;border:0;background:transparent;width:100%;border-radius:9px;text-align:left;min-height:39px;padding:8px 12px}
.group-heading{font-weight:600;margin:12px 0 4px}.group-heading span{flex:1}.group-header{display:flex;align-items:center}.group-header .group-heading{flex:1}.group-toggle{background:transparent;border:0;border-radius:50%;padding:8px}.unified-sidebar svg{color:var(--player-green);flex-shrink:0}.nav-children{padding-left:14px}.nav-children span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.unified-sidebar button:hover,.unified-sidebar .selected{background:var(--color-fill-3)}
.library-scan-status{display:flex;align-items:center;gap:10px;flex-shrink:0;padding:10px 20px;border-bottom:1px solid var(--color-border-2);background:var(--color-bg-2);color:var(--color-text-1);font-size:13px}.library-scan-status>svg{color:#ff8800}.library-scan-count{color:var(--color-text-3)}
.unified-pane{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden}.unified-toolbar{height:56px;flex-shrink:0;display:flex;align-items:center;justify-content:space-between;padding:0 20px;border-bottom:1px solid var(--color-border-2)}
.unified-toolbar h1{font-size:15px;font-weight:600;margin:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.unified-toolbar{gap:12px}.round-button{display:grid;place-items:center;border:1px solid var(--color-border-2);background:var(--color-fill-1);border-radius:50%;width:36px;height:36px;flex-shrink:0}.round-button:disabled{cursor:wait;opacity:.6}.add-source{display:inline-flex;align-items:center;gap:6px;border:0;border-radius:20px;padding:10px 16px;background:var(--player-green);color:#fff}button:focus-visible{outline:2px solid var(--player-green);outline-offset:2px}
.unified-home{flex:1;overflow-y:auto;padding:24px 28px}.home-row{margin-bottom:26px}.unified-home:not(.category-collection) :deep(.home-row){padding-bottom:24px;border-bottom:1px solid var(--color-border-2)}h2{font-size:19px;font-weight:600;margin:0 0 14px}
:global(body #xbybody .unified-library .music-pane > .unified-toolbar) { background:#fafbfc!important; color:#20242c; border-bottom-color:#e9ecf0; }
:global(body[arco-theme='dark'] #xbybody .unified-library .music-pane > .unified-toolbar) { background:#181c1f!important; color:#edf0f2; border-bottom-color:#292e33; }
:global(body[arco-theme='dark'] #xbybody .unified-library .unified-home:not(.category-collection)){background:#1e1e1e!important}
:global(body[arco-theme='dark'] .search-pane){background:#1e1e1e}.search-pane .unified-toolbar{border-bottom:0}.search-pane .sidebar-search-results{padding-top:0}
.sidebar-search-results{height:100%;min-height:0}.search-result-group{margin:0 12px 32px}.search-result-group>h2{font-size:22px;margin:0 0 14px}.search-scopes{max-width:60%;overflow-x:auto;white-space:nowrap}.search-clear{padding:0!important;min-width:20px}.search-result-group :deep(.mode-grid .horizontal-row){grid-template-columns:repeat(8,minmax(0,1fr));gap:22px 20px}@media(max-width:1400px){.search-result-group :deep(.mode-grid .horizontal-row){grid-template-columns:repeat(6,minmax(0,1fr))}}@media(max-width:1050px){.search-result-group :deep(.mode-grid .horizontal-row){grid-template-columns:repeat(4,minmax(0,1fr))}}
.collection-empty-folder{border:1px solid var(--color-border-1);border-radius:24px;background:#000;min-height:100%}
.sort-option{display:block;width:100%;text-align:left;padding:10px;border:0;background:transparent;color:var(--color-text-1)}.sort-option:hover{background:var(--color-fill-3)}
.unified-toolbar{position:relative}.source-scope{position:absolute;left:50%;transform:translateX(-50%);display:flex;padding:3px;border:1px solid var(--color-border-2);border-radius:22px;background:var(--color-fill-1)}.source-scope button{border:0;background:transparent;border-radius:18px;padding:5px 18px;font-size:13px;color:var(--color-text-3)}.source-scope button.active{background:var(--color-fill-4);color:var(--color-text-1)}.category-collection{padding:16px}.ranking-empty{padding:80px 24px;text-align:center;color:var(--color-text-3)}.more-button{display:flex;align-items:center;justify-content:center;gap:2px;width:48px;border-radius:22px}
.horizontal-row{display:flex;align-items:flex-start;gap:24px;overflow-x:auto;padding:3px 0 10px;scrollbar-width:none}
.horizontal-row::-webkit-scrollbar{display:none}
.favorite-shortcut{padding:0;border:0;background:transparent;color:var(--color-text-1);width:172px;flex-shrink:0;text-align:left;cursor:pointer}
.favorite-shortcut-art{aspect-ratio:1.8;height:auto;border-radius:10% / 18%;display:flex;align-items:center;justify-content:center;color:#ffffffb8;background:linear-gradient(90deg,#ff5b00,#ff9600)}
.favorite-shortcut-art :deep(svg),.favorite-shortcut-art :deep(.media-server-provider-icon){width:48px!important;height:48px!important}
.favorite-shortcut-art{position:relative;overflow:hidden}.favorite-shortcut-cover{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.favorite-movies .favorite-shortcut-art{background:linear-gradient(90deg,#0075ff,#17c9e8)}
.favorite-tv .favorite-shortcut-art{background:linear-gradient(90deg,#ff1c61,#e434f1)}
.favorite-other .favorite-shortcut-art{background:linear-gradient(90deg,#20c866,#08dfc2)}
.favorite-music .favorite-shortcut-art{background:linear-gradient(90deg,#3288c8,#25c1df)}
.favorite-book .favorite-shortcut-art{background:linear-gradient(110deg,#777036,#b6a644)}
.favorite-server .favorite-shortcut-art{background:linear-gradient(90deg,#7229a7,#a32bf1)}
.favorite-folder .favorite-shortcut-art{background:linear-gradient(90deg,#ff8500,#ffc326)}
.favorite-shortcut strong{display:block;margin-top:8px;font-size:14px;line-height:20px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.source-shortcuts .horizontal-row{gap:24px}
:global(#xbybody .unified-home.library-settings-page){background:#1e1e1e!important;}
.library-settings-page{background:#1e1e1e;min-height:calc(100% - 60px)}.library-settings-page .library-settings-option,.library-settings-page .library-statistics>div{background:#2c2c2c;color:#ddd}.library-settings{width:min(660px,calc(100% - 48px));margin:18px auto 60px;padding:0;color:var(--color-text-1)}.library-statistics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin-bottom:26px}.library-statistics>div{display:flex;flex-direction:column;gap:5px;border-radius:10px;background:var(--color-fill-2);padding:13px}.library-statistics strong{color:var(--player-green);font-size:18px}.library-statistics span,.library-source-group h2{color:var(--color-text-3);font-size:13px}.library-source-group{margin-bottom:26px}.library-source-group h2{font-weight:500;margin:0 0 9px}.library-settings-option{display:flex;align-items:center;gap:16px;background:var(--color-fill-2);padding:17px 18px;border-radius:10px;font-size:14px;margin-top:8px;cursor:pointer}.library-settings-option input{accent-color:#0099ff;width:13px;height:13px}.library-visibility{margin-top:46px}.library-refresh-actions{display:flex;gap:28px;margin-top:18px}.library-refresh-actions button{display:flex;align-items:center;gap:8px;color:var(--color-text-2);border:0;background:transparent;font-size:13px;cursor:pointer}.library-refresh-actions button:disabled{opacity:.4}:global(body[arco-theme="dark"]) .library-settings{color:#ddd}:global(body[arco-theme="dark"]) .library-settings-option,:global(body[arco-theme="dark"]) .library-statistics>div{background:#2c2c2c}
.library-index{display:grid;grid-template-columns:repeat(8,minmax(0,1fr));gap:24px 22px;padding:8px 16px}
.library-index-card{min-width:0;padding:0;border:0;background:transparent;color:var(--color-text-1);text-align:left}
.library-index-art{aspect-ratio:2/3;border-radius:14px;background:var(--color-fill-2);display:flex;align-items:center;justify-content:center;color:var(--player-green)}
:global(body[arco-theme="dark"]) .library-index-art{background:#202424}
.library-index-card strong{display:block;margin-top:10px;font-size:13px;font-weight:600}
.library-index-list{grid-template-columns:1fr}
.library-index-list .library-index-card{display:flex;align-items:center;gap:22px;padding:12px 0;border-bottom:1px solid var(--color-border-2)}
.library-index-list .library-index-art{width:98px;height:147px;flex-shrink:0}
@media(max-width:1100px){.library-index{grid-template-columns:repeat(5,minmax(0,1fr))}.library-index-list{grid-template-columns:1fr}}
@media(max-width:800px){.library-index{grid-template-columns:repeat(3,minmax(0,1fr))}.library-index-list{grid-template-columns:1fr}.favorite-page-grid{grid-template-columns:repeat(auto-fill,minmax(150px,1fr))}}
.source-card{width:180px;height:112px;flex-shrink:0;background:#a85332;border:0;border-radius:16px;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px}.source-card span{max-width:calc(100% - 20px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.music-source{background:#345d8b}.book-source{background:#777036}.server-source{background:#704c89}.folder-source{background:#927123}
.source-list{overflow:auto;flex:1;padding:0 18px}.source-list>button{display:flex;align-items:center;gap:18px;padding:16px;width:100%;border:0;border-bottom:1px solid var(--color-border-2);background:transparent;text-align:left}.source-list strong{flex:1}.source-list span{color:var(--color-text-3)}.source-art{width:86px;height:125px;display:grid;place-items:center;border-radius:9px;background:var(--color-fill-2);color:var(--player-green)}.source-chevron{transform:rotate(180deg)}
.source-item{display:flex;align-items:center;border-bottom:1px solid var(--color-border-2);padding-right:16px}.source-open{display:flex;align-items:center;gap:18px;padding:16px;flex:1;min-width:0;border:0;background:transparent;text-align:left}.source-open strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.source-art{flex-shrink:0}
.embedded-workspace{flex:1;min-height:0;overflow:hidden}.home-empty{display:flex;align-items:center;flex-direction:column;padding:40px;color:var(--color-text-3);gap:12px}.load-error{padding:12px;background:var(--color-fill-2);border-radius:8px;margin-bottom:14px}.load-error button{background:transparent;border:0;color:var(--player-green)}.spinning{animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.spinning{animation:none}}@media(max-width:1050px){.unified-sidebar{width:220px}.unified-home{padding:20px}}
.server-category-subtitle{margin-left:14px}.unified-toolbar .server-sort-button{display:flex;width:auto;min-width:72px;max-width:240px;gap:7px;padding:0 12px;border-radius:20px;background:var(--color-fill-3);color:var(--player-green);white-space:nowrap}.server-sort-button span{overflow:hidden;text-overflow:ellipsis}.sort-menu-spacer{width:13px;flex-shrink:0}.server-sort-menu{min-width:132px;padding:4px;color:var(--color-text-1);max-height:calc(100vh - 90px);overflow-y:auto}.server-sort-menu button{display:flex;align-items:center;gap:7px;width:100%;min-height:25px;padding:3px 7px;border:0;border-radius:4px;background:transparent;color:inherit;font-size:13px;text-align:left;white-space:nowrap;cursor:pointer}.server-sort-menu button:hover,.server-sort-menu button:focus-visible{background:var(--color-fill-3)}.server-sort-menu .invisible{visibility:hidden}.server-sort-divider{height:1px;margin:5px 3px;background:var(--color-border-2)}
:global(.arco-dropdown-option.unified-action-option){box-sizing:border-box;min-width:190px;width:max-content!important;max-width:calc(100vw - 48px);padding:0 12px!important;line-height:28px!important;margin:2px 4px!important;font-size:13px}:global(.unified-action-option .arco-dropdown-option-icon){display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;width:16px;margin-right:9px}:global(.unified-action-option .arco-dropdown-option-content){white-space:nowrap;line-height:28px}:global(.unified-action-option svg){display:block;flex-shrink:0}
:global(.arco-dropdown-option.server-root-option){min-width:132px;padding:0 8px!important;margin:1px 3px!important;line-height:25px!important}:global(.server-root-option .arco-dropdown-option-icon){color:var(--player-green)!important}
:global(.arco-dropdown-option.browse-sort-option){color:#fff!important}:global(.browse-sort-option .arco-dropdown-option-icon){color:#ff8800!important}
.source-screen-empty{display:flex;flex-direction:column}.source-screen-empty>.source-empty-state{flex:1;min-height:0}
.file-source-browser.file-sources-empty{display:flex;align-items:stretch}.file-sources-empty>.source-empty-state{flex:1;min-height:0}
.file-source-browser{flex:1;overflow:auto;display:grid;grid-template-columns:repeat(auto-fill,174px);align-content:start;gap:22px;padding:22px 36px}.file-source-card{padding:0;border:0;background:transparent;color:var(--color-text-1);text-align:left}.file-source-art{position:relative;aspect-ratio:2/3;border-radius:16px;background:var(--color-fill-2);display:grid;place-items:center;color:var(--player-green)}.file-source-art img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:inherit}.file-source-art input{position:absolute;top:8px;right:8px}.file-source-card strong{display:block;font-size:13px;margin-top:10px}.file-source-list{display:flex;flex-direction:column;padding:0 16px;gap:0}.file-source-list .file-source-card{display:flex;align-items:center;gap:16px;padding:16px;border-bottom:1px solid var(--color-border-2)}.file-source-list .file-source-art{width:86px;height:129px;flex-shrink:0;border-radius:8px}.file-source-list strong{margin:0;font-size:14px}.file-source-subtitle{display:block;margin-top:4px;font-size:12px;font-weight:400;color:var(--color-text-3)}.file-source-handle{margin-left:auto;color:var(--color-text-3)}.file-source-add{background:var(--player-green)!important;color:white!important;border-radius:22px}
.file-source-art :deep(img.media-server-provider-icon) { position: static; inset: auto; object-fit: contain; border-radius: 0 }
.file-source-art img.file-source-provider-icon{position:static;width:56px;height:56px;object-fit:contain;border-radius:0}
.file-source-list .file-source-art img.file-source-provider-icon{width:28px;height:28px}
.file-sidebar-provider-icon{width:18px;height:18px;flex-shrink:0;object-fit:contain}
:global(.arco-dropdown:has([data-folder-option])){border-radius:12px!important;border:1px solid var(--color-border-3)!important;padding:4px!important;box-shadow:0 12px 24px rgba(0,0,0,.2)}
</style>

<style>
.file-source-selection-bar{position:fixed;right:20px;bottom:36px;z-index:100;display:flex;align-items:center;gap:16px;max-width:calc(100vw - 300px);padding:10px 14px;border:1px solid var(--color-border-2);border-radius:24px;background:var(--color-bg-popup);color:var(--color-text-1);box-shadow:0 6px 20px #0003;overflow-x:auto;white-space:nowrap;font-size:12px}
.file-source-selection-bar button{display:flex;align-items:center;gap:6px;padding:0;border:0;background:transparent;color:inherit;cursor:pointer;font-size:12px;white-space:nowrap}.file-source-selection-bar button svg{color:#ff8800}.file-source-selection-bar button:disabled{opacity:.4;cursor:not-allowed}.file-source-selection-bar .danger svg{color:#ff375f}.file-source-card.source-selected .file-source-art{background:#684220!important;outline:1px solid #ff8800}.file-source-card.source-selected input{accent-color:#ff8800}.file-source-browser:has(+ .file-source-selection-bar){padding-bottom:90px}
.source-context-dismiss{position:fixed;inset:0;z-index:2000}
.source-context-menu{position:absolute;min-width:145px;padding:5px;border:1px solid var(--color-border-3);border-radius:12px;background: var(--app-overlay-bg);box-shadow:0 10px 26px #0004;color:var(--color-text-1)}
.source-context-menu button{display:flex;align-items:center;gap:7px;width:100%;min-height:25px;padding:3px 8px;border:0;border-radius:5px;background:transparent;color:inherit;font-size:13px;cursor:pointer;text-align:left}
.source-context-menu button svg{color:var(--player-green);flex-shrink:0}.source-context-menu button:hover,.source-context-menu button:focus-visible{background:var(--color-fill-3)}
body[arco-theme='dark'] .source-context-menu{background: var(--app-overlay-bg);color:#e5e5e5;border-color:#484848}
.source-reorder>div{display:flex;gap:8px;align-items:center;padding:8px}.source-reorder span{flex:1}.source-reorder button{border:0;background:var(--color-fill-2);color:var(--color-text-1);padding:6px;border-radius:5px}
</style>

<style scoped>
.favorite-playlist .favorite-shortcut-art { background:linear-gradient(90deg,#ff452c,#ff9f57); }
</style>

<style>
html,body,#app{height:100%;margin:0;overflow:hidden}

button{cursor:pointer;font:inherit;color:inherit;border:0;background:none}
button:disabled{opacity:.5;cursor:default}
.local-source{position:relative;min-width:0}
.local-source .file-source-card{width:100%}
.remove,.close{position:absolute;top:12px;right:12px;color:white;background:#222c;padding:8px;border-radius:50%;display:flex}
.notice{padding:8px 22px;color:#ffbc80;overflow-wrap:anywhere}
.local-picker{border:1px solid #ffffff20;color:white;background:#292929;border-radius:16px;padding:20px;width:min(320px,80%)}
.local-picker::backdrop{background:#0008}
.local-picker h2{margin:0 12px 12px}
.local-picker button{width:100%;display:flex;align-items:center;padding:14px;gap:14px;border-radius:8px}
.local-picker button:hover{background:#ffffff15}
.local-picker svg{color:var(--player-green)}
.detail,.player{position:fixed;inset:0;background:#101010;color:white;z-index:30}
.sync-row{display:flex;gap:8px;align-items:center;justify-content:space-between;padding:0 12px}
#app .sync-row button{width:auto;gap:5px;padding:6px;color:var(--player-green);background:var(--player-tint)}
.prefs small{color:var(--color-text-3)}
.film-filters{display:flex;align-items:center;flex-wrap:wrap;gap:10px;margin:6px 0 16px}
.film-filters select{background:var(--color-bg-2);color:inherit;max-width:180px;border:1px solid var(--color-border-2);border-radius:6px;padding:6px 9px}
.film-filters small,.film-empty{color:var(--color-text-3)}
.detail .nfo-plot{max-height:7em;overflow:auto;line-height:1.7;max-width:720px}
.detail .detail-body:has(.nfo-plot){background:linear-gradient(0deg,var(--color-bg-1) 52%,transparent)}
.prefs label{display:flex;justify-content:space-between;align-items:center;padding:12px;gap:12px}
.prefs input{accent-color:var(--player-green)}
.prefs button{justify-content:center;color:#ff9700}
.prefs select,.detail select{background:#353535;color:white;border:1px solid #fff2;border-radius:6px;padding:7px;max-width:180px}
.detail .episodes{display:flex;gap:8px;overflow:auto}
.episodes button{flex:none;border-radius:6px;padding:10px;background:#333}
.episodes button.chosen{background:var(--player-green)}
.detail{background:var(--color-bg-1);color:var(--color-text-1);isolation:isolate}
.detail>.poster{opacity:.8;bottom:18%;mask-image:linear-gradient(black 18%,transparent 92%)}
.detail .detail-body{position:absolute;inset:0;display:flex;flex-wrap:wrap;align-content:safe end;align-items:center;gap:14px;padding:84px 6% 5%;overflow:auto;background:linear-gradient(0deg,var(--color-bg-1) 30%,transparent 85%)}
.detail .detail-body:has(.article-summary){background:linear-gradient(0deg,var(--color-bg-1) 48%,transparent)}
.detail .source-line{font-weight:500}
.detail .specs,.detail label{color:var(--color-text-3)}
.detail label{display:flex;gap:8px;align-items:center}
.detail .detail-body select,.detail .episodes button:not(.chosen){color:inherit;background:var(--color-fill-2);border-color:var(--color-border-2)}
.detail .episodes button.chosen{background:var(--player-fill);color:white}
@media(max-height:600px),(max-width:600px){.detail>.poster{opacity:.18}.detail .detail-body{padding-bottom:26px}}
.detail h1,.detail p{width:100%;margin:0;overflow-wrap:anywhere}
.detail h1{font-size:32px}
.detail .start{display:flex;align-items:center;padding:12px 24px;border-radius:9px;background:var(--player-green);gap:8px}
.close{left:16px;right:auto;z-index:4}
@media(max-width:650px){.unified-library .unified-toolbar{padding:0 8px;gap:4px}.unified-toolbar h1{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.unified-sidebar:not(.collapsed){position:absolute;z-index:5;height:100%}}
</style>
