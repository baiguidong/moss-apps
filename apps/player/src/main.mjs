import { createApp } from 'vue'
import { Spin } from '@arco-design/web-vue'
import '@arco-design/web-vue/dist/arco.css'
import './styles/mediaPosters.css'
import { setLocale } from './i18n'
import Library from './views/UnifiedMediaLibraryView.vue'

import './styles/moss.css'

const system = matchMedia('(prefers-color-scheme: dark)')
function syncTheme() {
  const mode = document.documentElement.dataset.theme || (system.matches ? 'dark' : 'light')
  document.body.setAttribute('arco-theme', mode)
}
new MutationObserver(syncTheme).observe(document.documentElement,{ attributes:true,attributeFilter:['data-theme'] })
system.addEventListener('change',syncTheme)
syncTheme()
setLocale('zh-CN')
createApp(Library).use(Spin).mount('#app')
