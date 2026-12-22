<script setup>
import { computed, ref, onMounted, watch } from 'vue'
import { Server, Trash2, ChevronDown, History, RotateCcw, ArrowUp, Folder, Film, Music, Plug, Unplug, RefreshCw, Search } from 'lucide-vue-next'
import { cloud, sync, invoke, play, current, clock, preferences } from '../library.mjs'

const props=defineProps({drive:Boolean})
const trail=ref([{name:'根目录'}])
async function browseDrive(next=trail.value,more=false) {
  if(busy.value) return
  busy.value=true
  message.value=''
  const folder=next.at(-1)
  try {
    const page=await invoke('drive',{...(folder.id && {parentId:folder.id}),...(more && {cursor:directory.value.nextCursor})})
    if(more) page.items=[...directory.value.items,...page.items]
    else {query.value='';resumeOnly.value=false}
    trail.value=next
    directory.value={...page,name:folder.name,parent:next.length>1}
  } catch(error) {message.value=error.message}
  finally {busy.value=false}
}
const servers=ref([])
const remember=ref(false)
async function saved(remove) {
  try { servers.value=(await invoke('servers',remove?{remove}:{})).servers }
  catch(error) {message.value=error.message}
}
function selectServer(server) {
  path.value=server.url
  user.value=server.username
  password.value=''
  remember.value=false
}
const path = ref('')
const user = ref('')
const password = ref('')
const busy = ref(false)
const message = ref('')
const directory = ref()
const query = ref('')
const resumeOnly = ref(false)
const visible = computed(()=>{
  const rows=(directory.value?.items || []).filter(row=>row.name.toLowerCase().includes(query.value.toLowerCase()))
  return resumeOnly.value ? rows.filter(row=>row.time>0).sort((a,b)=>b.updated-a.updated) : rows
})
async function position(entry,clear=false) {
  try {
    const result=await invoke('position',{id:entry.id,clear})
    Object.assign(entry,result)
    if(clear && !props.drive) void sync()
  } catch(error) {message.value=error.message}
}
watch(current,(_,previous)=>{
  if(previous?.remote && previous.kind==='video') void position(previous).then(()=>!props.drive && sync())
},{flush:'post'})
async function request(action, input = {}) {
  if (busy.value) return
  busy.value = true
  message.value = ''
  try {
    const result = await invoke(action,input)
    directory.value = result.items ? result : null
    query.value = ''
    if(action!=='browse' || !input.id || input.id!==result.id) resumeOnly.value=false
    if (action==='disconnect') { user.value='';path.value='';remember.value=false;await saved() }
  } catch (error) { message.value = error.message }
  finally { password.value = '';busy.value=false }
}
async function open(entry) {
  if(entry.kind==='folder') return props.drive?browseDrive([...trail.value,{id:entry.id,name:entry.name}]):request('browse',{id:entry.id})
  try {
    const base=props.drive?'':(await invoke('address',{id:entry.id})).base
    const queue=visible.value.filter(e=>e.kind===entry.kind).map(e=>Object.assign(e,{
      title:e.name.replace(/\.[^.]+$/,''),album:directory.value.name,url:props.drive?undefined:base+e.id,remote:true,drive:props.drive
    }))
    play(queue.find(e=>e.id===entry.id),queue)
  } catch(error) {message.value=error.message}
}
watch(()=>cloud.revision,async()=>{
  if(props.drive || !directory.value || busy.value || current.value) return
  const rows=directory.value.items
  const videos=rows.filter(row=>row.kind==='video')
  if(!videos.length) return
  try {
    const {items}=await invoke('positions',{ids:videos.map(row=>row.id)})
    for(const row of videos) Object.assign(row,items[row.id])
  } catch(error) {message.value=error.message}
})
onMounted(async()=>{
  if(props.drive) return browseDrive()
  await request('browse')
  if(!directory.value) await saved()
})
</script>
<template>
  <section class="dav" :class="{drive}">
    <div v-if="message" role="alert">{{message}}
      <button v-if="drive && !directory" @click="browseDrive()"><RefreshCw :size="16"/>重试</button>
      <button v-if="!drive && !directory" title="断开连接" :disabled="busy" @click="request('disconnect')"><Unplug :size="16"/>断开连接</button>
    </div>
    <p v-if="drive && !directory && busy">正在加载…</p>
    <form v-if="!drive && !directory" @submit.prevent="request('connect',{url:path,username:user,password,remember})">
      <div class="bookmark" v-for="server in servers" :key="server.id">
        <button type="button" @click="selectServer(server)"><Server :size="17"/><span>{{server.url}} <small>{{server.username}}</small></span></button>
        <button type="button" title="移除已保存的地址" @click="saved(server.id)"><Trash2 :size="16"/></button>
      </div>
      <label>目录地址<input v-model.trim="path" type="url" placeholder="https://nas.example.com/dav/" required maxlength="2048"/></label>
      <label>用户名<input v-model="user" autocomplete="off" placeholder="匿名访问可留空" maxlength="128"/></label>
      <label>密码<input v-model="password" type="password" autocomplete="off" maxlength="1024" placeholder="仅本次连接使用"/></label>
      <label class="save-address"><input type="checkbox" v-model="remember"/>保存地址和用户名</label>
      <button :disabled="busy"><Plug :size="17"/>{{busy?'连接中…':'连接'}}</button>
    </form>
    <template v-else-if="directory">
      <header>
        <button title="上级目录" :disabled="!directory.parent || busy" @click="drive?browseDrive(trail.slice(0,-1)):request('browse',{id:directory.parent})"><ArrowUp/></button>
        <strong>{{directory.name}}</strong>
        <label class="filter"><Search :size="16"/><input type="search" placeholder="搜索当前目录" v-model="query"/></label>
        <button title="继续观看" :aria-pressed="resumeOnly" @click="resumeOnly=!resumeOnly"><History :size="20"/>继续观看</button>
        <button title="刷新目录" :disabled="busy" @click="drive?browseDrive():request('browse',{id:directory.id})"><RefreshCw/></button>
        <button v-if="!drive" title="断开连接" :disabled="busy" @click="request('disconnect')"><Unplug/></button>
      </header>
      <p v-if="busy">正在加载…</p>
      <p v-else-if="!visible.length">{{resumeOnly?'当前目录没有可续播的视频':'没有匹配的文件或目录'}}</p>
      <div v-for="entry in visible" :key="entry.id" class="file-row">
      <button class="entry" :disabled="busy" @click="open(entry)">
        <component :is="entry.kind==='folder'?Folder:entry.kind==='audio'?Music:Film" :size="19"/>
        <span class="name">{{entry.name}}
          <span class="time" v-if="entry.time>0">
            <progress :value="entry.time" :max="entry.duration"/>
            {{preferences.resume?'续播':'已看'}} {{clock(entry.time)}} / {{clock(entry.duration)}}
          </span>
        </span>
        <small v-if="entry.size">{{(entry.size/1048576).toFixed(1)}} MB</small>
      </button>
      <button class="clear" :title="!drive && cloud.enabled?'清除同步进度':'清除本机进度'" v-if="entry.time>0" :disabled="busy" @click="position(entry,true)"><RotateCcw :size="16"/></button>
      </div>
      <button v-if="directory.nextCursor" :disabled="busy" @click="browseDrive(trail,true)"><ChevronDown :size="16"/>加载更多</button>
    </template>
  </section>
</template>
<style scoped>
.dav{overflow:auto;flex:1;padding:16px 22px}
form{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;max-width:460px;margin:24px auto}
.bookmark,.save-address{display:flex;align-items:center;gap:10px}
.bookmark button{padding:8px;text-align:left;border-radius:6px}
.bookmark button:first-child{flex:1;min-width:0;overflow-wrap:anywhere}
.bookmark button:hover{background:var(--player-tint)}
.bookmark svg{color:var(--player-green);flex:none}
.save-address input{width:auto}
label{display:grid;gap:7px}
input{box-sizing:border-box;min-width:0;width:100%;padding:10px;background:var(--color-bg-2);color:inherit;border:1px solid var(--color-border-2);border-radius:6px}
header,button,.filter{display:flex;align-items:center;gap:10px}
header{flex-wrap:wrap;padding-bottom:12px}
strong{overflow-wrap:anywhere}
.filter{margin-left:auto;max-width:100%}
header button{padding:6px}
form button:not([type=button]){justify-content:center;background:var(--player-fill);color:white;padding:10px;border-radius:6px}
.file-row{display:flex;align-items:center;border-bottom:1px solid var(--color-border-2)}
.entry{flex:1;min-width:0;text-align:left;padding:13px 6px}
.name{min-width:0}
.time{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:6px;font-size:12px;color:var(--color-text-3)}
progress{max-width:100%;width:110px;height:6px;accent-color:var(--player-green)}
.clear{padding:10px;color:var(--color-text-3)}
.clear:hover,header button[aria-pressed=true]{background:var(--player-tint);color:var(--player-green);border-radius:6px}
.entry:hover,header button:hover{background:var(--color-fill-1)}
.entry svg{color:var(--player-green);flex:none}
.entry span{overflow-wrap:anywhere}
small{margin-left:auto;white-space:nowrap;color:var(--color-text-3)}
[role=alert]{color:var(--destructive,#cd473b)}
</style>
