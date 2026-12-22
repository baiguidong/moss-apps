<script setup lang="ts">
import { ref, computed } from 'vue'
import { Plus, ArrowLeft, Trash2, ListPlus, Heart, Music, Play, Search } from 'lucide-vue-next'
import { configure, preferences, songs, play as start, favorite as toggleFavorite, clock } from '../../library.mjs'
import { t as tt } from '../../i18n'
const tabs = [{key:'artists',label:'歌手'},{key:'albums',label:'专辑'},{key:'playlists',label:'歌单'},{key:'songs',label:'歌曲'}, {key:'favorites',label:'我喜欢的'}]
const tab = ref('songs')
const query = ref('')
const selected = ref('')
const dialog = ref()
const pending = ref(null)
const name = ref('')
const groupMode = computed(()=>['artists','albums','playlists'].includes(tab.value))
function key(song) { return tab.value==='artists' ? song.artist || '未知歌手' : song.album || '未知专辑' }
const groups = computed(()=>tab.value==='playlists' ? preferences.playlists.map(p=>p.name) : [...new Set(songs.value.map(key))])
const displayed = computed(() => songs.value.filter(song => {
  if(tab.value==='favorites' && !song.favorite) return false
  if(tab.value==='playlists' && !preferences.playlists.find(p=>p.name===selected.value)?.ids.includes(song.id)) return false
  if(['artists','albums'].includes(tab.value) && key(song)!==selected.value) return false
  return [song.title,song.artist,song.album].join(' ').toLowerCase().includes(query.value.toLowerCase())
}))
function edit(song) {
  pending.value=song
  name.value=''
  dialog.value.showModal()
}
async function addTo(list) {
  const value=list.trim()
  if(!value) return
  const lists=structuredClone(JSON.parse(JSON.stringify(preferences.playlists)))
  let target=lists.find(p=>p.name===value)
  if(!target) { target={name:value,ids:[]}; lists.push(target) }
  if(pending.value && !target.ids.includes(pending.value.id)) target.ids.push(pending.value.id)
  await configure('playlists',lists)
  dialog.value.close()
}
function removeFrom(song) {
  configure('playlists',preferences.playlists.map(p=>p.name===selected.value ? {...p,ids:p.ids.filter(id=>id!==song.id)} : p))
}
function play(track = displayed.value[0]) { start(track, displayed.value) }
</script>
<template>
  <section class="music-browser" aria-label="音乐资料库">
    <header class="music-browser-toolbar">
      <nav aria-label="音乐分类">
        <button v-for="item in tabs" :key="item.key" :class="{ active: tab === item.key }" :aria-current="tab === item.key ? 'page' : undefined" @click="tab = item.key;selected='';query=''">{{ item.label }}</button>
      </nav>
      <label class="music-search"><Search :size="16"/><input v-model="query" placeholder="搜索音乐"></label>
    </header>
    <div class="music-browser-body"><main class="music-results">
      <dialog ref="dialog" class="local-picker">
        <h2>{{ pending?'添加到歌单':'新建歌单' }}</h2>
        <template v-if="pending"><button v-for="p in preferences.playlists" @click="addTo(p.name)">{{p.name}}</button></template>
        <form @submit.prevent="addTo(name)"><input v-model="name" maxlength="80" required placeholder="歌单名称"><button><Plus :size="18"/>新建歌单</button></form>
        <button @click="dialog.close()">取消</button>
      </dialog>
      <div v-if="groupMode && !selected" class="music-collection-grid">
        <button v-if="tab==='playlists'" @click="edit(null)"><Plus/>新建歌单</button>
        <button v-for="g in groups.filter(x=>x.toLowerCase().includes(query.toLowerCase()))" class="music-collection-card" @click="selected=g;query=''">
          <div class="music-art" :class="{round:tab==='artists'}"><Music/></div><strong>{{g}}</strong>
        </button>
      </div>
      <template v-else>
          <div class="music-list-actions">
          <button v-if="selected" @click="selected=''"><ArrowLeft :size="16"/>{{selected}}</button>
          <button v-if="tab==='playlists'" title="删除歌单" @click="configure('playlists',preferences.playlists.filter(p=>p.name!==selected));selected=''"><Trash2 :size="16"/></button><span v-if="tab === 'songs'">{{ displayed.length }} 首歌曲</span><button class="primary" :disabled="!displayed.length" @click="play()"><Play :size="16" />播放全部</button></div>
          <div class="music-table-head"><span>#</span><span>歌曲</span><span class="artist-column">歌手</span><span class="album-column">专辑</span><span>时长</span><span></span></div>
          <div v-for="(track, index) in displayed" :key="track.id" class="music-song">
            <span class="song-index">{{ index + 1 }}</span>
            <button class="song-name" @click="play(track)"><span class="song-cover"><img v-if="track.cover" :src="track.cover"><Music v-else :size="20" /></span><span>{{ track.title }}<small class="compact-artist">{{ track.artist || '未知歌手' }}</small></span></button>
            <span class="artist-column">{{ track.artist || '未知歌手' }}</span><span class="album-column">{{ track.album || '—' }}</span><span class="song-duration">{{ clock(track.duration) }}</span>
            <div class="song-actions"><button v-if="tab==='playlists'" title="从歌单移除" @click="removeFrom(track)"><Trash2 :size="16"/></button><button v-else title="添加到歌单" @click="edit(track)"><ListPlus :size="16"/></button><button class="icon" :class="{ liked: track.favorite }" :aria-label="track.favorite ? '取消喜欢' : '喜欢'" :aria-pressed="track.favorite" @click="toggleFavorite(track)"><Heart :size="18" :fill="track.favorite ? 'currentColor' : 'none'" /></button></div>
          </div>
        <p v-if="!displayed.length" class="music-empty">暂无歌曲</p>
      </template>
    </main></div>
  </section>
</template>
<style scoped>
.music-browser-toolbar nav{overflow:auto}
.music-collection-card{display:grid;gap:10px;min-width:0}
.music-collection-card strong{overflow-wrap:anywhere}
.local-picker input{padding:12px;border-radius:8px;width:100%;background:#181818;color:white;border:none}

/* Apple Music style album / playlist detail. */
.collection-detail { padding-top:0; }
.detail-navigation { display:flex; align-items:center; gap:12px; position:sticky; top:0; z-index:2; padding:16px 0 10px; background:var(--color-bg-1); }
.detail-navigation > span { flex:1; }
.detail-capsule { display:flex; align-items:center; gap:4px; height:44px; padding:0 6px; box-sizing:border-box; border-radius:22px; color:var(--color-text-1); background:var(--color-fill-1); }
.detail-capsule button { width:36px; height:36px; padding:0; border-radius:50%; color:inherit; }
.detail-capsule button:hover:not(:disabled) { background:var(--color-fill-2); }
.detail-round { width:44px; height:44px; padding:0; border-radius:50%; background:var(--color-fill-1); color:rgb(var(--primary-6)); flex-shrink:0; }
.detail-navigation .detail-round { color:var(--color-text-1); }
/* Home toolbar: neutral round Search / More buttons, matching the detail back button. */
.toolbar-actions { display:flex; align-items:center; gap:10px; margin-left:auto; }
.toolbar-round { width:40px; height:40px; padding:0; border-radius:50%; color:var(--color-text-1); background:var(--color-fill-1); flex-shrink:0; }
.toolbar-round:hover { background:var(--color-fill-2); }
.detail-round:hover { background:var(--color-fill-2); }
.detail-hero { display:flex; align-items:flex-end; gap:32px; margin:8px 0 28px; }
.detail-cover { width:clamp(180px, 24vw, 270px); aspect-ratio:1; flex-shrink:0; border-radius:10px; overflow:hidden; display:grid; place-items:center; color:var(--color-text-3); background:var(--color-fill-2); box-shadow:0 10px 30px rgba(0, 0, 0, .16); }
.detail-cover img { width:100%; height:100%; object-fit:cover; }
.detail-copy { min-width:0; flex:1; display:flex; flex-direction:column; }
.detail-copy h1 { margin:0; font-size:26px; line-height:1.2; font-weight:700; overflow:hidden; text-overflow:ellipsis; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; }
.detail-artist { margin:4px 0 0; font-size:22px; line-height:1.25; color:rgb(var(--primary-6)); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.detail-meta { margin:6px 0 0; font-size:12px; font-weight:600; letter-spacing:.02em; text-transform:uppercase; color:var(--color-text-3); }
.detail-actions { display:flex; align-items:center; gap:14px; margin-top:20px; }
.detail-play { min-width:150px; height:44px; padding:0 26px; border-radius:22px; color:var(--color-white); background:rgb(var(--primary-6)); font-size:15px; font-weight:600; }
.detail-play:hover { background:rgb(var(--primary-5)); }
.detail-tracks { list-style:none; margin:0; padding:0; border-top:.5px solid var(--color-border-1); }
.detail-track { display:grid; grid-template-columns:36px minmax(0,1fr) auto 52px 40px; align-items:center; gap:10px; min-height:48px; border-radius:8px; }
.detail-track:hover { background:var(--color-fill-1); }
.detail-track + .detail-track { box-shadow:inset 0 .5px 0 var(--color-border-1); }
.detail-index { text-align:right; color:var(--color-text-3); font-size:14px; font-variant-numeric:tabular-nums; }
.detail-track-main { min-width:0; justify-content:flex-start; gap:12px; padding:8px 4px; font-size:15px; text-align:left; }
.detail-track-main:hover { background:transparent; }
.detail-track-text { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.detail-track-text small { margin-top:2px; font-size:12px; }
.detail-track.current .detail-track-text, .detail-track.current .detail-index { color:rgb(var(--primary-6)); }
.detail-fav { color:rgb(var(--primary-6)); }
.detail-duration { color:var(--color-text-3); font-size:13px; font-variant-numeric:tabular-nums; text-align:right; }
.detail-more { width:36px; height:36px; padding:0; border-radius:50%; color:rgb(var(--primary-6)); }
.detail-footer { margin:16px 0 0 46px; font-size:13px; color:var(--color-text-3); }
.music-credits { display:grid; grid-template-columns:max-content minmax(0,1fr); gap:10px 18px; margin:0; width:min(420px, calc(100vw - 80px)); color:var(--color-text-1); }
.music-credits dt { color:var(--color-text-3); }
.music-credits dd { margin:0; overflow-wrap:anywhere; }
@media(max-width:760px) {
  .detail-hero { flex-direction:column; align-items:center; text-align:center; }
  .detail-copy { align-items:center; }
  .detail-actions { width:100%; justify-content:center; }
  .detail-play { flex:1; max-width:260px; }
}


.music-browser { height:100%; min-height:0; display:flex; flex-direction:column; color:var(--color-text-1); background:var(--color-bg-1); font-size:14px; }
.music-browser nav button { box-shadow:none; filter:none; }
.playlist-art { display:grid; place-items:center; width:88px; height:88px; flex-shrink:0; border-radius:12px; background:var(--color-fill-2); color:rgb(var(--primary-6)); overflow:hidden; }
.music-form { width:min(380px, calc(100vw - 80px)); }
button { color:inherit; font:inherit; border:0; background:transparent; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; gap:8px; padding:9px 14px; border-radius:8px; }
button:hover { background:var(--color-fill-2); } button:focus-visible, input:focus-visible { outline:2px solid rgb(var(--primary-6)); outline-offset:2px; } button:disabled { opacity:.45; cursor:default; }
.primary { color:var(--color-white); background:rgb(var(--primary-6)); } .primary:hover { background:rgb(var(--primary-5)); }
.icon { width:36px; height:36px; padding:0; flex-shrink:0; }
.music-browser-toolbar { display:flex; align-items:center; gap:12px; padding:20px 28px 16px; flex-wrap:wrap; }
nav { display:flex; gap:8px; margin-right:auto; } nav button { border:1px solid var(--color-border-1); border-radius:999px; padding:9px 16px; white-space:nowrap; color:var(--color-text-2); background:var(--color-fill-1); } nav .active { color:rgb(var(--primary-6)); border-color:rgba(var(--primary-6),.45); background:rgba(var(--primary-6),.14); font-weight:600; }
.music-search { display:flex; gap:8px; align-items:center; padding:8px 12px; border:1px solid var(--color-border-2); border-radius:20px; color:var(--color-text-3); } input { color:var(--color-text-1); background:transparent; border:0; outline:none; font:inherit; min-width:0; } .music-search input { width:190px; }
.music-browser-body { display:flex; flex:1; min-height:0; overflow:hidden; } .music-results { padding:0 28px 28px; flex:1; min-width:0; overflow:auto; }
.music-playlists { width:218px; flex-shrink:0; overflow:auto; padding:12px; border-right:1px solid var(--color-border-1); } .music-playlists button { display:flex; justify-content:flex-start; width:100%; gap:14px; text-align:left; margin-bottom:6px; } .music-playlists span { overflow:hidden; text-overflow:ellipsis; } .music-playlists .selected { color:rgb(var(--primary-6)); background:var(--color-fill-2); }
small { display:block; color:var(--color-text-3); font-size:12px; font-weight:400; margin-top:4px; }
.music-collection-head { display:flex; align-items:center; gap:12px; margin:20px 0; flex-wrap:wrap; } .music-collection-head h2 { font-size:24px; margin:0; } .music-collection-head p { color:var(--color-text-3); margin:6px 0; } .music-collection-head>div { margin-right:auto; }
.music-list-actions { display:flex; align-items:center; justify-content:flex-end; gap:16px; margin:8px 0 16px; color:var(--color-text-3); }
.music-song, .music-table-head { display:grid; grid-template-columns:32px minmax(150px,2.4fr) minmax(100px,1fr) minmax(100px,1fr) 52px 76px; align-items:center; gap:12px; border-bottom:1px solid var(--color-border-1); min-height:68px; } .music-table-head { min-height:34px; font-size:12px; color:var(--color-text-3); }
.music-song:hover { background:var(--color-fill-1); } .song-name { min-width:0; text-align:left; padding:8px 0; justify-content:flex-start; gap:14px; } .song-name>span:last-child { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; } .song-cover { width:44px; height:44px; display:grid; place-items:center; background:var(--color-fill-2); border-radius:6px; flex-shrink:0; } img { width:100%; height:100%; object-fit:cover; border-radius:inherit; } .artist-column, .album-column { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--color-text-2); } .song-duration, .song-index { color:var(--color-text-3); font-variant-numeric:tabular-nums; } .song-actions { display:flex; } .liked { color:rgb(var(--primary-6)); } .compact-artist { display:none; }
.music-collection-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(150px,1fr)); gap:24px; padding-top:16px; } .music-collection { display:block; padding:0; text-align:left; min-width:0; } .music-art { width:100%; aspect-ratio:1; border-radius:8px; background:var(--color-fill-2); color:var(--color-text-3); display:grid; place-items:center; margin-bottom:12px; } .music-art.round { border-radius:50%; } .music-collection strong { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.music-empty { text-align:center; color:var(--color-text-3); padding:56px 12px; } .load-more { display:flex; margin:20px auto; }
.music-now-playing { display:flex; align-items:center; gap:16px; padding:12px 24px; border-top:1px solid var(--color-border-1); } .now-track { width:240px; justify-content:flex-start; min-width:0; text-align:left; padding:0; } .now-track img { width:44px; height:44px; border-radius:6px; } .now-track span { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; } .now-controls { display:flex; gap:10px; } progress { flex:1; min-width:40px; height:4px; accent-color:rgb(var(--primary-6)); }
.music-form { display:flex; flex-direction:column; gap:16px; color:var(--color-text-1); } .music-form input:not([type=checkbox]) { border:1px solid var(--color-border-2); border-radius:8px; padding:10px; display:block; width:100%; box-sizing:border-box; margin-top:8px; } .music-form button { border:1px solid var(--color-border-2); } .music-picker { max-height:320px; overflow:auto; } .music-picker label { display:flex; align-items:center; padding:10px 0; gap:10px; }
.playback-seek { flex:1; min-width:50px; accent-color:rgb(var(--primary-6)); } .playback-volume { display:flex; align-items:center; gap:8px; } .playback-volume input { width:70px; accent-color:rgb(var(--primary-6)); }
@media(max-width:1100px) { .playback-volume { display:none; } }
@media(max-width:700px) { .playback-seek,.playback-mode { display:none; } }
@media(max-width:1000px) { .artist-column { display:none; } .compact-artist { display:block; } .music-song,.music-table-head { grid-template-columns:24px minmax(130px,2fr) minmax(80px,1fr) 44px 72px; } .music-playlists { width:180px; } .now-track { width:160px; } }
@media(max-width:700px) { .music-browser-toolbar { padding:12px; gap:8px; } nav { width:100%; gap:20px; } .music-search { flex:1; } .music-search input { width:100%; } .music-results { padding:0 12px 20px; } .music-playlists { width:130px; padding:6px; } .music-playlists button { padding:10px 6px; } .music-playlists svg { display:none; } .album-column { display:none; } .music-song,.music-table-head { grid-template-columns:20px minmax(100px,1fr) 42px 72px; gap:6px; } .music-now-playing { padding:10px; gap:8px; } .music-now-playing>span,.music-now-playing progress { display:none; } .now-track { flex:1; } }
</style>

<style scoped>

/* Local music tokens keep both themes neutral and match the library's orange accent. */
.music-browser {
  --primary-6: 244, 102, 34;
  --primary-5: 230, 86, 20;
  --color-bg-1: #fafbfc;
  --color-text-1: #20242c;
  --color-text-2: #626978;
  --color-text-3: #858c98;
  --color-border-1: #e9ecf0;
  --color-border-2: #e1e5ea;
  --color-fill-1: #f0f2f5;
  --color-fill-2: #e9edf1;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
}
:global(body[arco-theme='dark'] .music-browser) {
  --color-bg-1: #181c1f;
  --color-text-1: #edf0f2;
  --color-text-2: #b0b7c2;
  --color-text-3: #858e99;
  --color-border-1: #292e33;
  --color-border-2: #363d44;
  --color-fill-1: #22282d;
  --color-fill-2: #2b3239;
}
.music-browser-toolbar { width:100%; max-width:1280px; box-sizing:border-box; margin:0 auto; padding:24px 36px 16px; gap:20px; }
nav { gap:28px; } nav button { font-size:15px; padding:10px 8px; }
.music-search { background:var(--color-fill-1); padding:9px 14px; }
.primary { border-radius:11px; padding:10px 18px; font-weight:500; box-shadow:none; }
.music-browser-body { width:100%; max-width:1280px; margin:0 auto; }
.music-results { padding:0 36px 24px; }
.music-list-actions { margin:0 0 18px; min-height:38px; font-size:12px; }
.music-song,.music-table-head { grid-template-columns:32px minmax(190px,2.1fr) minmax(120px,1fr) minmax(120px,1fr) 58px 86px; gap:14px; min-height:59px; }
.music-table-head { min-height:32px; }
.song-name { border-radius:0; padding:5px 0; gap:16px; font-weight:600; }
.song-name:hover { background:transparent; }
.song-cover { width:44px; height:44px; border-radius:6px; }
.song-index { padding-left:8px; font-size:13px; }
.music-song { transition:background .15s; }
.song-actions { gap:6px; }
.music-collection-grid { grid-template-columns:repeat(auto-fill,minmax(145px,1fr)); gap:22px; padding:12px 0 24px; }
.music-art { border-radius:7px; margin-bottom:10px; }
.music-collection:hover { background:transparent; }
.music-collection:hover .music-art { outline:2px solid rgb(var(--primary-6)); outline-offset:3px; }
.music-collection strong { font-size:15px; font-weight:600; }
.music-playlists { width:220px; padding:12px 16px; }
.music-playlists .selected { border-left:3px solid rgb(var(--primary-6)); border-radius:6px; }
.music-collection-head { margin:12px 0 20px; gap:18px; }
.playlist-art { width:112px; height:112px; border-radius:8px; }
.music-now-playing { min-height:70px; box-sizing:border-box; padding:12px max(28px,calc((100% - 1208px) / 2)); gap:20px; background:var(--color-bg-1); flex-shrink:0; }
.now-track { width:230px; gap:12px; font-size:13px; }
.now-controls { gap:14px; }
.now-controls .primary { border-radius:50%; width:40px; height:40px; padding:0; }
.music-now-playing>span { font-size:11px; color:var(--color-text-2); font-variant-numeric:tabular-nums; }
.music-idle-player .now-track { display:flex; align-items:center; }
.music-idle-player .playback-seek { opacity:.4; }
@media(max-width:1100px) {
  .music-browser-toolbar { padding:18px 24px; gap:12px; } nav { gap:18px; }
  .music-results { padding:0 24px 20px; }
  .music-song,.music-table-head { grid-template-columns:24px minmax(140px,2fr) minmax(90px,1fr) 48px 78px; }
  .artist-column { display:none; } .compact-artist { display:block; }
  .music-now-playing { padding:12px 24px; gap:12px; } .now-track { width:180px; }
}
@media(max-width:700px) {
  .music-browser-toolbar { padding:12px; } nav { gap:18px; }
  .music-results { padding:0 12px 18px; }
  .music-song,.music-table-head { grid-template-columns:20px minmax(100px,1fr) 42px 72px; gap:6px; }
  .music-playlists { width:130px; padding:6px; } .playlist-art { width:64px;height:64px; }
  .music-now-playing { padding:10px 12px; } .now-track { flex:1; }
}
/* Apple Music library home: bold 22px section titles, square cards with 10px radius. */
.music-home { padding-top:4px; }
.music-home-section { margin:6px 0 30px; }
.music-section-title { gap:2px; padding:6px 0 12px; font-size:22px; font-weight:700; letter-spacing:-.01em; border-radius:6px; }
.music-section-title:hover { background:transparent; }
.music-section-title svg { color:var(--color-text-3); }
.music-section-title.static { margin:0; padding:6px 0 12px; }
.music-home-rail { display:flex; overflow-x:auto; gap:20px; padding:2px 2px 10px; scroll-snap-type:x proximity; scrollbar-width:none; }
.music-home-rail::-webkit-scrollbar { display:none; }
.music-home-card { display:block; flex:0 0 clamp(150px, 15vw, 196px); min-width:0; text-align:left; padding:0; border-radius:10px; scroll-snap-align:start; }
.music-home-card:hover { background:transparent; }
.music-home-card .music-art { position:relative; aspect-ratio:1; width:100%; margin-bottom:8px; border-radius:10px; overflow:hidden; display:grid; place-items:center; background:var(--color-fill-2); box-shadow:0 0 0 .5px var(--color-border-1); transition:filter .15s; }
.music-home-card:hover .music-art { filter:brightness(.92); }
.music-home-card img { width:100%; height:100%; object-fit:cover; }
.music-home-card strong { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:14px; font-weight:400; line-height:1.3; }
.music-home-card small { margin-top:2px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:13px; line-height:1.3; color:var(--color-text-3); }
.pin-badge { position:absolute; top:8px; right:8px; padding:4px; box-sizing:content-box; border-radius:50%; color:#fff; background:rgba(0, 0, 0, .45); }

/* Mini player: Apple Music style capsule with artwork, title/artist and play/next. */
.now-capsule { display:flex; align-items:center; gap:12px; width:360px; max-width:42%; min-width:0; flex-shrink:0; padding:6px 10px 6px 6px; border-radius:28px; background:var(--color-fill-1); box-shadow:0 0 0 .5px var(--color-border-1), 0 4px 16px rgba(0, 0, 0, .06); box-sizing:border-box; }
.now-capsule .now-track { flex:1; width:auto; min-width:0; display:flex; align-items:center; gap:10px; padding:0; border-radius:22px; }
.now-capsule .now-track:hover { background:transparent; }
.now-art { width:40px; height:40px; flex-shrink:0; border-radius:8px; overflow:hidden; display:grid; place-items:center; color:var(--color-text-3); background:var(--color-fill-2); }
.now-art img { width:100%; height:100%; border-radius:inherit; }
.now-text { min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; font-size:14px; font-weight:600; }
.now-text small { margin-top:1px; font-size:13px; font-weight:400; overflow:hidden; text-overflow:ellipsis; }
.now-capsule .now-controls { gap:2px; }
.now-capsule .now-controls .icon { width:38px; height:38px; border-radius:50%; color:var(--color-text-1); background:transparent; }
.now-capsule .now-controls .icon:hover:not(:disabled) { background:var(--color-fill-2); }
@media(max-width:1100px) { .now-capsule { width:300px; } .now-secondary { display:none; } }
@media(max-width:700px) { .now-capsule { width:auto; max-width:none; flex:1; } }
</style>
