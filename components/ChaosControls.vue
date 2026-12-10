<script setup lang="ts">
const store = useItineraryStore()
const showPacePopover = ref(false)
const paceFeedback = ref('')
let paceTimer: ReturnType<typeof setTimeout> | null = null
let feedbackTimer: ReturnType<typeof setTimeout> | null = null

const paceLabel = computed(() => {
  if (store.pace <= 30) return '紧凑打卡'
  if (store.pace >= 65) return '松弛慢游'
  return '均衡节奏'
})

const durationScaleText = computed(() => {
  const factor = 0.75 + (Math.min(100, Math.max(0, store.pace)) / 100) * 0.6
  return `${factor.toFixed(2)}×`
})

const walkLimitKmText = computed(() => {
  const meters = Math.round(1800 - (Math.min(100, Math.max(0, store.pace)) / 100) * 1050)
  return `${(meters / 1000).toFixed(1)}km`
})

const activeDayEndText = computed(() => {
  const nodes = store.activeDayNodes
  return nodes.length > 0 ? nodes[nodes.length - 1]!.endText : '--:--'
})

async function commitPaceRecompile() {
  if (paceTimer) {
    clearTimeout(paceTimer)
    paceTimer = null
  }
  await store.compileCurrent(false)
  const dayTravel = store.currentDayPlan?.metrics.totalTravelMin ?? store.compiled?.compiledMetrics.totalTravelMin ?? 0
  paceFeedback.value = `已按「${paceLabel.value}」重编译 · 玩至 ${activeDayEndText.value} · 在途 ${dayTravel}m`
  if (feedbackTimer) clearTimeout(feedbackTimer)
  feedbackTimer = setTimeout(() => {
    paceFeedback.value = ''
  }, 3200)
}

function onPaceInput() {
  if (paceTimer) clearTimeout(paceTimer)
  paceTimer = setTimeout(() => {
    void commitPaceRecompile()
  }, 200)
}

async function selectPacePreset(val: number) {
  store.pace = val
  await commitPaceRecompile()
}

onBeforeUnmount(() => {
  if (paceTimer) clearTimeout(paceTimer)
  if (feedbackTimer) clearTimeout(feedbackTimer)
})
</script>

<template>
  <div class="relative flex flex-col items-end gap-2">
    <!-- 紧凑单行浮岛胶囊条：释放右侧整片地图视野 -->
    <div class="glass-pill rounded-full p-1 flex items-center gap-1">
      <button
        type="button"
        class="px-2.5 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1 cursor-pointer transition-all"
        :class="store.activeChaosType === 'rain'
          ? 'bg-blue-600 text-white shadow-sm'
          : 'text-stone-700 hover:bg-stone-100'"
        :disabled="store.loading"
        title="模拟突然下大雨，自动将后续室外点替换为顺路室内 Plan B"
        @click="store.triggerChaos({ type: 'rain' })"
      >
        <span>🌧️</span>
        <span>下雨</span>
      </button>

      <button
        type="button"
        class="px-2.5 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1 cursor-pointer transition-all"
        :class="store.activeChaosType === 'delay'
          ? 'bg-amber-600 text-white shadow-sm'
          : 'text-stone-700 hover:bg-stone-100'"
        :disabled="store.loading"
        title="模拟当前站多逛 1 小时，自动重算后续闭馆冲突"
        @click="store.triggerChaos({ type: 'delay', delayMin: 60 })"
      >
        <span>⏳</span>
        <span>延误</span>
      </button>

      <button
        type="button"
        class="px-2.5 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1 cursor-pointer transition-all"
        :class="store.activeChaosType === 'crowded'
          ? 'bg-rose-600 text-white shadow-sm'
          : 'text-stone-700 hover:bg-stone-100'"
        :disabled="store.loading"
        title="模拟下一站实时爆满，自动切换顺路错峰替代点"
        @click="store.triggerChaos({ type: 'crowded' })"
      >
        <span>🔥</span>
        <span>爆满</span>
      </button>

      <span class="w-px h-4 bg-stone-200 mx-0.5" />

      <button
        type="button"
        class="px-2.5 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1 cursor-pointer transition-all"
        :class="showPacePopover
          ? 'bg-stone-900 text-white'
          : 'text-stone-700 hover:bg-stone-100'"
        @click="showPacePopover = !showPacePopover"
      >
        <span class="i-lucide-sliders-horizontal text-xs" />
        <span>{{ paceLabel }}</span>
      </button>
    </div>

    <!-- 轻盈节奏调节浮卡（支持拖动实时重编译 + 三档快捷直达 + 物理变化反馈） -->
    <div
      v-if="showPacePopover"
      class="glass-panel rounded-2xl p-3.5 w-76 space-y-2.5"
    >
      <div class="flex items-center justify-between text-xs">
        <span class="font-semibold text-stone-800">出行节奏偏好</span>
        <span class="font-mono text-[11px] text-stone-500">{{ paceLabel }} · {{ store.pace }}</span>
      </div>

      <!-- 三档一键切换按钮 -->
      <div class="grid grid-cols-3 gap-1 bg-stone-100 p-0.5 rounded-xl">
        <button
          v-for="preset in [
            { label: '⚡ 紧凑打卡', val: 15 },
            { label: '⚖ 均衡', val: 50 },
            { label: '☕ 松弛慢游', val: 85 },
          ]"
          :key="preset.val"
          type="button"
          class="py-1.5 rounded-[10px] text-[11px] font-medium cursor-pointer transition-all"
          :class="Math.abs(store.pace - preset.val) <= 18
            ? 'bg-stone-900 text-white shadow-sm'
            : 'text-stone-600 hover:text-stone-900'"
          @click="selectPacePreset(preset.val)"
        >
          {{ preset.label }}
        </button>
      </div>

      <input
        v-model.number="store.pace"
        type="range"
        min="0"
        max="100"
        step="5"
        class="w-full accent-stone-900 cursor-pointer h-1.5 bg-stone-200 rounded-lg"
        @input="onPaceInput"
        @change="commitPaceRecompile"
      >

      <!-- 实时物理约束影响预览 -->
      <div class="grid grid-cols-3 gap-1.5 pt-0.5 text-center">
        <div class="rounded-xl bg-stone-50 border border-stone-200/70 py-1.5 px-1">
          <div class="text-[9px] text-stone-400">单站停留</div>
          <div class="text-[11px] font-mono font-semibold text-stone-800">{{ durationScaleText }}</div>
        </div>
        <div class="rounded-xl bg-stone-50 border border-stone-200/70 py-1.5 px-1">
          <div class="text-[9px] text-stone-400">步行上限</div>
          <div class="text-[11px] font-mono font-semibold text-stone-800">{{ walkLimitKmText }}</div>
        </div>
        <div class="rounded-xl bg-stone-50 border border-stone-200/70 py-1.5 px-1">
          <div class="text-[9px] text-stone-400">预计结束</div>
          <div class="text-[11px] font-mono font-semibold text-stone-800">{{ activeDayEndText }}</div>
        </div>
      </div>

      <p
        v-if="paceFeedback"
        class="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-2.5 py-1.5 flex items-center gap-1.5"
      >
        <span class="i-lucide-check-circle-2 text-emerald-600 shrink-0 text-xs" />
        <span class="truncate">{{ paceFeedback }}</span>
      </p>
    </div>

    <!-- 热重编译结果轻回执卡 -->
    <div
      v-if="store.lastChaosSummary"
      class="glass-panel rounded-2xl p-3.5 w-80 space-y-2 border-purple-200"
    >
      <p class="text-xs text-stone-800 leading-relaxed font-medium">
        {{ store.lastChaosSummary }}
      </p>
      <ul v-if="store.affectedNodes.length > 0" class="space-y-1 max-h-24 overflow-y-auto pt-0.5">
        <li
          v-for="item in store.affectedNodes"
          :key="item.poi.id"
          class="text-[11px] text-stone-600 flex items-center gap-1.5"
        >
          <span class="line-through text-stone-400 truncate max-w-28">{{ item.poi.name }}</span>
          <span class="text-purple-500">→</span>
          <span class="text-purple-700 font-medium truncate">
            {{ item.replacedByName || '已跳过' }}
          </span>
        </li>
      </ul>
      <button
        type="button"
        class="btn-ghost w-full py-1.5 rounded-xl text-[11px] font-medium"
        @click="store.compileCurrent(false)"
      >
        撤销本次突发，恢复原路线
      </button>
    </div>
  </div>
</template>
