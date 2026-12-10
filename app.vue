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
  store.loadHistoryFromStorage()
  await store.fetchPresets()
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
