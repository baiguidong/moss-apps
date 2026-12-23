<script setup>
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { current, invokeBackground } from '../library.mjs'
const props = defineProps({ id: String })
const target = ref()
const image = ref('')
let observer
let visible = false
let loading = false
async function loadPoster() {
  if (!visible || loading || image.value || current.value?.kind === 'video') return
  loading = true
  try {
    const result = await invokeBackground('preview',{id:props.id})
    image.value = result.image
  } catch { /* Keep the existing film placeholder when a file is unavailable. */ }
  finally { loading = false }
}
watch(current, () => { if (!current.value) void loadPoster() })
onMounted(() => {
  observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return
    observer.disconnect()
    visible = true
    void loadPoster()
  })
  observer.observe(target.value)
})
onBeforeUnmount(() => observer.disconnect())
</script>
<template><span ref="target" class="poster"><img v-if="image" :src="image" alt=""/></span></template>
<style scoped>
.poster{position:absolute;inset:0}
.poster img{width:100%;height:100%;object-fit:cover}
</style>
