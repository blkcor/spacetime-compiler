<script setup lang="ts">
const store = useItineraryStore()

const paceLabel = computed(() => {
  if (store.pace <= 30) return '特种兵打卡'
  if (store.pace >= 65) return '松弛感慢游'
  return '均衡节奏'
})

function onPaceCommit() {
  store.compileCurrent(false)
}
</script>

<template>
  <section class="glass-panel rounded-2xl p-3.5 w-80 space-y-3">
    <div class="flex items-center justify-between">
      <div class="flex items-center gap-2">
        <span class="i-lucide-zap text-amap-amber text-base" />
        <h3 class="text-xs font-semibold text-slate-100">物理世界突发旋钮</h3>
      </div>
      <span class="text-[10px] px-2 py-0.5 rounded-full bg-white/6 text-slate-300">
        当前第 {{ store.activeNodeIndex + 1 }} 站
      </span>
    </div>

    <!-- 节奏连续滑块 -->
    <div class="space-y-1.5">
      <div class="flex items-center justify-between text-[11px]">
        <span class="text-slate-400">行程节奏</span>
        <span class="font-medium text-amap-cyan">{{ paceLabel }} ({{ store.pace }})</span>
      </div>
      <input
        v-model.number="store.pace"
        type="range"
        min="0"
        max="100"
        step="5"
        class="w-full accent-cyan-400 cursor-pointer h-1.5 bg-night-700 rounded-lg"
        @change="onPaceCommit"
      >
      <div class="flex justify-between text-[10px] text-slate-500">
        <span>⚡ 特种兵</span>
        <span>⚖ 均衡</span>
        <span>☕ 松弛感</span>
      </div>
    </div>

    <!-- 一键突发事件模拟 -->
    <div class="space-y-1.5">
      <div class="text-[11px] text-slate-400">一键模拟突发状况（热重编译）</div>
      <div class="grid grid-cols-3 gap-1.5">
        <button
          type="button"
          class="px-2 py-2 rounded-xl border text-[11px] font-medium flex flex-col items-center gap-1 transition-all cursor-pointer"
          :class="store.activeChaosType === 'rain'
            ? 'bg-cyan-500/20 border-cyan-400/70 text-cyan-200'
            : 'bg-night-800/90 border-white/10 hover:border-cyan-400/50 text-slate-200'"
          :disabled="store.loading"
          @click="store.triggerChaos({ type: 'rain' })"
        >
          <span class="text-sm">🌧️</span>
          <span>突然大雨</span>
        </button>

        <button
          type="button"
          class="px-2 py-2 rounded-xl border text-[11px] font-medium flex flex-col items-center gap-1 transition-all cursor-pointer"
          :class="store.activeChaosType === 'delay'
            ? 'bg-amber-500/20 border-amber-400/70 text-amber-200'
            : 'bg-night-800/90 border-white/10 hover:border-amber-400/50 text-slate-200'"
          :disabled="store.loading"
          @click="store.triggerChaos({ type: 'delay', delayMin: 60 })"
        >
          <span class="text-sm">⏳</span>
          <span>多逛1小时</span>
        </button>

        <button
          type="button"
          class="px-2 py-2 rounded-xl border text-[11px] font-medium flex flex-col items-center gap-1 transition-all cursor-pointer"
          :class="store.activeChaosType === 'crowded'
            ? 'bg-rose-500/20 border-rose-400/70 text-rose-200'
            : 'bg-night-800/90 border-white/10 hover:border-rose-400/50 text-slate-200'"
          :disabled="store.loading"
          @click="store.triggerChaos({ type: 'crowded' })"
        >
          <span class="text-sm">🔥</span>
          <span>下站爆满</span>
        </button>
      </div>
    </div>

    <!-- 热重编译结果回执 -->
    <div
      v-if="store.lastChaosSummary"
      class="rounded-xl bg-purple-500/12 border border-purple-400/35 p-2.5 space-y-2"
    >
      <p class="text-[11px] text-purple-100 leading-relaxed">
        {{ store.lastChaosSummary }}
      </p>
      <ul v-if="store.affectedNodes.length > 0" class="space-y-1 max-h-24 overflow-y-auto">
        <li
          v-for="item in store.affectedNodes"
          :key="item.poi.id"
          class="text-[10px] text-slate-300 flex items-center gap-1"
        >
          <span class="line-through text-slate-400 truncate max-w-28">{{ item.poi.name }}</span>
          <span class="text-purple-300">→</span>
          <span class="text-purple-200 font-medium truncate">
            {{ item.replacedByName || '已跳过' }}
          </span>
        </li>
      </ul>
      <button
        type="button"
        class="w-full py-1 rounded-lg bg-white/8 hover:bg-white/15 text-[11px] text-slate-200 cursor-pointer transition-colors"
        @click="store.compileCurrent(false)"
      >
        撤销突发，恢复原编译方案
      </button>
    </div>
  </section>
</template>
