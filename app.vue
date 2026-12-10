<script setup lang="ts">
const config = useRuntimeConfig()
const hasAmapJsKey = computed(() => Boolean(config.public.amapJsKey))
</script>

<template>
  <main class="h-screen w-screen bg-night-950 text-slate-100 flex items-center justify-center p-6">
    <section class="glass-panel rounded-2xl p-8 max-w-lg w-full space-y-4">
      <div class="flex items-center gap-3">
        <div class="w-10 h-10 rounded-xl bg-amap-cyan/15 border border-amap-cyan/40 flex items-center justify-center text-amap-cyan">
          <span class="i-lucide-compass text-xl" />
        </div>
        <div>
          <h1 class="text-lg font-semibold tracking-tight">物理时空编译器</h1>
          <p class="text-xs text-slate-400">Space-Time Compiler · M1 工程已就绪</p>
        </div>
      </div>

      <p class="text-sm text-slate-300 leading-relaxed">
        Nuxt 3 + Vue 3 + Pinia + UnoCSS (Iconify) + Reka UI 基础脚手架已初始化完成。
      </p>

      <div class="flex items-center justify-between text-xs px-3 py-2 rounded-lg bg-night-800/80 border border-white/8">
        <span class="text-slate-400">高德 JS API 状态</span>
        <span :class="hasAmapJsKey ? 'text-amap-emerald' : 'text-amap-amber'">
          {{ hasAmapJsKey ? '已配置真实 Key' : '未配置 Key（将启用降级演示模式）' }}
        </span>
      </div>
    </section>
  </main>
</template>
