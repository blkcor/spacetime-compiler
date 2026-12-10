<script setup lang="ts">
const store = useItineraryStore()

onMounted(async () => {
  await store.fetchPresets()
  if (store.presets.length > 0 && !store.compiled) {
    await store.loadPreset(store.presets[0]!.id)
  }
})
</script>

<template>
  <StudioDesktop />
</template>
