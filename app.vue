<script setup lang="ts">
const store = useItineraryStore()
const isNarrowViewport = ref(false)

function updateViewport() {
  if (!import.meta.client) return
  isNarrowViewport.value = window.innerWidth < 768
}

onMounted(async () => {
  updateViewport()
  window.addEventListener('resize', updateViewport)
  await store.fetchPresets()
  if (store.presets.length > 0 && !store.compiled) {
    await store.loadPreset(store.presets[0]!.id)
  }
})

onBeforeUnmount(() => {
  if (import.meta.client) {
    window.removeEventListener('resize', updateViewport)
  }
})
</script>

<template>
  <MobileCopilot v-if="isNarrowViewport" />
  <StudioDesktop v-else />
</template>
