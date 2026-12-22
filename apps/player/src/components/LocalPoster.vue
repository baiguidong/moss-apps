<script setup>
import { onMounted, onBeforeUnmount, ref } from 'vue'
import { invoke } from '../library.mjs'
const props = defineProps({ id: String })
const target = ref()
const image = ref('')
let observer
onMounted(() => {
  observer = new IntersectionObserver(async ([entry]) => {
    if (!entry.isIntersecting) return
    observer.disconnect()
    try {
      const result = await invoke('preview',{id:props.id})
      image.value = result.image
    } catch { /* Keep the existing film placeholder when a file is unavailable. */ }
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
