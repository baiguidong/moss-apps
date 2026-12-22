<script setup>
import { ref } from 'vue'
import { BookOpen, Search, X, Unlink, Check } from 'lucide-vue-next'
import { invoke } from '../library.mjs'

const props = defineProps({item:Object})
const emit = defineEmits(['update'])
const panel = ref()
const query = ref((props.item.article?.title || props.item.episode?.title || props.item.title).slice(0,128))
const results = ref(null)
const busy = ref(false)
const message = ref('')
async function request(action,input) {
  if (busy.value) return
  busy.value = true
  message.value = ''
  try {
    const result = await invoke(action,input)
    if (action==='search') results.value=result.items
    else {
      emit('update',result.article)
      panel.value.close()
      results.value=null
    }
  } catch(error) {message.value=error.message}
  finally {busy.value=false}
}
</script>
<template>
  <div class="article">
    <template v-if="item.article">
      <p class="article-summary">{{item.article.summary}}</p>
      <a :href="item.article.url" target="_blank" rel="noreferrer noopener">中文维基百科 · CC BY-SA 4.0</a>
    </template>
    <button class="match" @click="panel.showModal()"><BookOpen :size="16"/>{{item.article?'更换资料':'匹配资料'}}</button>
    <dialog ref="panel" aria-label="匹配资料">
      <header><strong>中文维基百科</strong><button title="关闭" @click="panel.close()"><X :size="18"/></button></header>
      <form @submit.prevent="request('search',{query})">
        <input v-model.trim="query" :disabled="busy" required maxlength="128" aria-label="搜索片名" @input="results=null"/>
        <button :disabled="busy || !query"><Search :size="16"/>搜索</button>
      </form>
      <p role="alert" v-if="message">{{message}}</p>
      <p v-if="busy">正在处理…</p>
      <p v-else-if="results?.length===0">没有找到相关条目</p>
      <article v-for="entry in results" :key="entry.token">
        <header><a :href="entry.url" target="_blank" rel="noreferrer noopener">{{entry.title}}</a>
          <button :disabled="busy" @click="request('match',{id:item.id,token:entry.token})"><Check :size="16"/>使用</button>
        </header>
        <p>{{entry.summary}}</p>
      </article>
      <button v-if="item.article" :disabled="busy" @click="request('match',{id:item.id})"><Unlink :size="16"/>移除匹配</button>
    </dialog>
  </div>
</template>
<style scoped>
.article{width:100%;line-height:1.65;max-width:760px}
.article .article-summary{margin-bottom:6px;max-height:9.9em;overflow:auto}
button,header,form{display:flex;align-items:center;gap:8px}
button{color:var(--player-green);padding:6px;white-space:nowrap;border-radius:6px}
button:hover{background:var(--player-tint)}
.match{display:inline-flex;vertical-align:middle}
a{color:inherit;text-underline-offset:3px;overflow-wrap:anywhere}
.article>a{font-size:12px;margin-right:14px}
dialog{background:var(--color-bg-1);color:var(--color-text-1);width:min(520px,88%);max-height:78%;border:1px solid var(--color-border-2);border-radius:8px;padding:18px}
dialog::backdrop{background:#0007}
header{justify-content:space-between}
form{margin:12px 0}
input{flex:1;min-width:0;color:inherit;background:var(--color-bg-2);padding:10px;border:1px solid var(--color-border-2);border-radius:6px}
form button{background:var(--player-fill);color:white;padding:8px 14px}
form button:hover{background:var(--player-fill);opacity:.9}
article{border-top:1px solid var(--color-border-2);padding:10px 0}
article p{color:var(--color-text-3)}
</style>
