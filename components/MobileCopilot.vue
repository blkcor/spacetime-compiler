<script setup lang="ts">
import type { SeverityLevel, TimelineNode, TransportMode } from '~/shared/types/itinerary'

const props = withDefaults(defineProps<{
  embeddedPreview?: boolean
}>(), {
  embeddedPreview: false,
})

const store = useItineraryStore()
const miniMapRef = ref<HTMLElement | null>(null)
const showIslandsSheet = ref(false)

const { mapReady, initMap, renderMap, focusOnPoi, destroyMap } = useAmapMap(
  miniMapRef,
  (idx, dayIdx) => {
    if (typeof dayIdx === 'number' && store.days > 1) {
      store.activeDayIndex = dayIdx
    }
    store.activeNodeIndex = idx
  },
  {
    compact: true,
    onHydrateTaxiCosts: costs => store.applyAmapTaxiCosts(costs),
  },
)

function syncMiniMap() {
  renderMap({
    compiled: store.compiled,
    rawPois: store.rawPois,
    compareMode: store.compareMode,
    activeDayIndex: store.activeDayIndex,
    activeNodeIndex: store.activeNodeIndex,
    affectedNodes: store.affectedNodes,
    streamingPois: store.streamingPois,
  })
}

watch(
  [
    mapReady,
    () => store.compiled,
    () => store.rawPois,
    () => store.compareMode,
    () => store.activeDayIndex,
    () => store.activeNodeIndex,
    () => store.affectedNodes,
    () => store.streamingPois,
  ],
  () => syncMiniMap(),
  { deep: true },
)

onMounted(async () => {
  await initMap()
  syncMiniMap()
})

onBeforeUnmount(() => {
  destroyMap()
})

const nodes = computed(() => store.activeDayNodes)
const diagnosticCount = computed(() => store.retainedOutliers.length + store.parkedIslands.length)

function buildAmapNavUrl(node: TimelineNode, incomingMode?: TransportMode): string {
  const { lng, lat } = node.poi.location
  const navMode = incomingMode === 'walk'
    ? 'walk'
    : incomingMode === 'transit'
      ? 'bus'
      : 'car'
  return `https://uri.amap.com/navigation?to=${lng},${lat},${encodeURIComponent(node.poi.name)}&mode=${navMode}&coordinate=gaode&callnative=1`
}

function selectStop(idx: number) {
  store.activeNodeIndex = idx
  const node = nodes.value[idx]
  if (node) {
    focusOnPoi(node.poi)
  }
}

function legColorClass(severity: SeverityLevel): string {
  if (severity === 'congested') return 'text-rose-700 border-rose-200 bg-rose-50'
  if (severity === 'moderate') return 'text-amber-800 border-amber-200 bg-amber-50'
  return 'text-emerald-800 border-emerald-200 bg-emerald-50'
}

function modeText(mode: TransportMode): string {
  if (mode === 'walk') return '步行'
  if (mode === 'transit') return '地铁/公交'
  return '打车'
}

function modeIcon(mode: TransportMode): string {
  if (mode === 'walk') return 'i-lucide-footprints'
  if (mode === 'transit') return 'i-lucide-tram-front'
  return 'i-lucide-car'
}
</script>

<template>
  <div
    :class="props.embeddedPreview
      ? 'fixed inset-0 z-40 bg-stone-900/45 backdrop-blur-md flex flex-col items-center justify-center p-4 gap-3'
      : 'h-screen w-screen bg-[#F5F5F3] text-stone-900 flex flex-col overflow-hidden'"
  >
    <!-- 桌面端预览顶栏 -->
    <div
      v-if="props.embeddedPreview"
      class="w-full max-w-[400px] flex items-center justify-between text-xs"
    >
      <div class="flex items-center gap-2 text-white/90 font-medium">
        <span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
        <span>与桌面端实时同步</span>
      </div>
      <button
        type="button"
        class="px-3.5 py-1.5 rounded-full bg-white text-stone-900 text-xs font-medium inline-flex items-center gap-1.5 shadow-md cursor-pointer hover:bg-stone-100"
        @click="store.deviceView = 'desktop'"
      >
        <span class="i-lucide-monitor text-stone-700" />
        返回地图工作台
      </button>
    </div>

    <!-- 手机真机画布容器 -->
    <div
      class="flex flex-col bg-[#F5F5F3] text-stone-900 overflow-hidden"
      :class="props.embeddedPreview
        ? 'w-full max-w-[400px] h-[min(830px,calc(100vh-88px))] rounded-[36px] border-[4px] border-white shadow-2xl'
        : 'h-full w-full'"
    >
      <!-- 1. 顶部伴游状态栏 -->
      <header class="px-4 pt-3.5 pb-2.5 bg-white border-b border-stone-200/80 flex items-center justify-between gap-2 shrink-0">
        <div class="flex items-center gap-2 min-w-0">
          <div class="w-7 h-7 rounded-full bg-stone-900 text-white flex items-center justify-center shrink-0">
            <span class="i-lucide-navigation text-xs" />
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <h2 class="text-xs font-bold text-stone-900 truncate">随行伴游</h2>
              <span v-if="store.city" class="text-[10px] px-1.5 py-0.2 rounded-full bg-stone-100 text-stone-700 font-medium">
                {{ store.city }} · {{ store.days }}天
              </span>
              <span v-else class="text-[10px] px-1.5 py-0.2 rounded-full bg-stone-100 text-stone-500">
                待选城市
              </span>
            </div>
            <p v-if="store.compiled" class="text-[10px] text-stone-500 truncate">
              共 {{ store.compiled.nodes.length }} 站 · 少走 {{ store.compiled.savedTravelMin }}m 弯路
            </p>
            <p v-else class="text-[10px] text-stone-400 truncate">
              挑选下方城市示范，或返回桌面自由规划
            </p>
          </div>
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          <button
            v-if="store.compiled"
            type="button"
            class="px-2.5 py-1 rounded-full text-[10px] font-medium border cursor-pointer transition-colors"
            :class="store.compareMode === 'spiderweb'
              ? 'bg-rose-50 border-rose-300 text-rose-700'
              : 'bg-stone-100 border-stone-200 text-stone-700'"
            @click="store.compareMode = store.compareMode === 'compiled' ? 'spiderweb' : 'compiled'"
          >
            {{ store.compareMode === 'compiled' ? '优化前' : '优化后' }}
          </button>
          <button
            v-if="diagnosticCount > 0"
            type="button"
            class="px-2.5 py-1 rounded-full text-[10px] font-medium bg-amber-50 border border-amber-300 text-amber-800 cursor-pointer"
            @click="showIslandsSheet = !showIslandsSheet"
          >
            远郊 {{ diagnosticCount }}
          </button>
        </div>
      </header>

      <!-- 2. 顶部迷你浅色地图 -->
      <div class="relative h-48 w-full shrink-0 border-b border-stone-200/80 bg-[#F4F3EF]">
        <div ref="miniMapRef" class="h-full w-full" />

        <div class="absolute top-2.5 left-2.5 right-2.5 z-10 flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <button
            v-for="preset in store.presets"
            :key="preset.id"
            type="button"
            class="px-2.5 py-1 rounded-full text-[10px] font-medium whitespace-nowrap shadow-sm border cursor-pointer transition-all"
            :class="store.activePresetId === preset.id
              ? 'bg-stone-900 border-stone-900 text-white'
              : 'bg-white/92 border-stone-200 text-stone-700'"
            @click="store.loadPreset(preset.id)"
          >
            {{ preset.city }} · {{ preset.days }}天
          </button>
        </div>

        <div
          v-if="showIslandsSheet && store.compiled?.islands.length"
          class="absolute inset-x-2.5 bottom-2.5 z-20 glass-panel rounded-2xl p-2.5 space-y-1.5 max-h-36 overflow-y-auto"
        >
          <div class="flex items-center justify-between text-[10px] text-amber-900 font-semibold">
            <span>远郊跨区提醒</span>
            <button
              type="button"
              class="text-stone-400 hover:text-stone-800 cursor-pointer"
              @click="showIslandsSheet = false"
            >
              关闭
            </button>
          </div>
          <div
            v-for="island in store.compiled.islands"
            :key="island.poi.id"
            class="flex items-center justify-between gap-2 text-[10px] bg-stone-50 rounded-xl px-2.5 py-1.5"
          >
            <span class="text-stone-800 truncate font-medium">
              {{ island.poi.name }} ({{ island.status === 'parked' ? '备选池' : `+${island.extraRoundTripMin}m` }})
            </span>
            <div class="flex items-center gap-2 shrink-0">
              <button
                v-if="island.status === 'retained'"
                type="button"
                class="text-blue-600 font-medium cursor-pointer"
                @click="store.splitOutliersToNewDay(); showIslandsSheet = false"
              >
                拆日
              </button>
              <button
                type="button"
                class="text-stone-600 cursor-pointer"
                @click="store.toggleIslandInclusion(island.poi.id)"
              >
                {{ island.status === 'parked' ? '放回' : '暂存' }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- 多日切换栏 -->
      <div
        v-if="store.dayPlans.length > 1"
        class="px-3 py-2 bg-white border-b border-stone-200/70 flex items-center gap-1.5 overflow-x-auto shrink-0"
      >
        <button
          v-for="dp in store.dayPlans"
          :key="dp.dayIndex"
          type="button"
          class="px-3 py-1 rounded-full text-[11px] font-medium border whitespace-nowrap cursor-pointer inline-flex items-center gap-1.5"
          :class="store.effectiveTimelineDayIndex === dp.dayIndex
            ? 'bg-stone-900 border-stone-900 text-white'
            : 'bg-stone-100 border-transparent text-stone-600'"
          @click="store.activeDayIndex = dp.dayIndex; store.activeNodeIndex = 0"
        >
          <span class="w-2 h-2 rounded-full" :style="{ backgroundColor: dp.themeColor }" />
          {{ dp.title }}
        </button>
      </div>

      <!-- 3. 快捷突发胶囊条 -->
      <div v-if="store.compiled" class="px-3 py-2 bg-white/80 border-b border-stone-200/70 space-y-2 shrink-0">
        <div class="flex items-center gap-1.5 overflow-x-auto">
          <button
            type="button"
            class="px-3 py-1.5 rounded-full border text-[11px] font-medium whitespace-nowrap cursor-pointer transition-all"
            :class="store.activeChaosType === 'rain'
              ? 'bg-blue-600 border-blue-600 text-white'
              : 'bg-white border-stone-200 text-stone-700'"
            :disabled="store.loading"
            @click="store.triggerChaos({ type: 'rain' })"
          >
            🌧️ 下大雨了
          </button>
          <button
            type="button"
            class="px-3 py-1.5 rounded-full border text-[11px] font-medium whitespace-nowrap cursor-pointer transition-all"
            :class="store.activeChaosType === 'delay'
              ? 'bg-amber-600 border-amber-600 text-white'
              : 'bg-white border-stone-200 text-stone-700'"
            :disabled="store.loading"
            @click="store.triggerChaos({ type: 'delay', delayMin: 60 })"
          >
            ⏳ 多逛1小时
          </button>
          <button
            type="button"
            class="px-3 py-1.5 rounded-full border text-[11px] font-medium whitespace-nowrap cursor-pointer transition-all"
            :class="store.activeChaosType === 'crowded'
              ? 'bg-rose-600 border-rose-600 text-white'
              : 'bg-white border-stone-200 text-stone-700'"
            :disabled="store.loading"
            @click="store.triggerChaos({ type: 'crowded' })"
          >
            🔥 下站爆满
          </button>
          <button
            v-if="store.lastChaosSummary"
            type="button"
            class="px-3 py-1.5 rounded-full border border-purple-200 bg-purple-50 text-[11px] text-purple-700 font-medium whitespace-nowrap cursor-pointer"
            @click="store.compileCurrent(false)"
          >
            ↺ 恢复
          </button>
        </div>

        <p
          v-if="store.lastChaosSummary"
          class="text-[11px] text-purple-800 bg-purple-50 border border-purple-200 rounded-xl px-3 py-1.5 leading-snug"
        >
          {{ store.lastChaosSummary }}
        </p>
      </div>

      <!-- 4. 竖屏卡片流 -->
      <div class="flex-1 overflow-y-auto px-3 py-3 space-y-2.5">
        <div
          v-if="nodes.length === 0"
          class="rounded-2xl p-6 bg-white border border-stone-200/80 text-center space-y-2 text-xs text-stone-500"
        >
          <span class="i-lucide-compass text-orange-600 text-2xl block mx-auto" />
          <p class="text-stone-900 font-semibold">尚未生成行程</p>
          <p class="text-[11px] leading-relaxed">
            点击地图上方任意精选城市体验，或返回桌面工作台自由规划你的路线。
          </p>
        </div>

        <template v-for="(node, idx) in nodes" :key="node.poi.id">
          <article
            class="rounded-2xl p-3.5 border transition-all cursor-pointer space-y-2.5 shadow-sm"
            :class="node.closedConflict
              ? 'bg-rose-50 border-rose-300'
              : store.activeNodeIndex === idx
                ? 'bg-white border-stone-900'
                : 'bg-white border-stone-200/80'"
            @click="selectStop(idx)"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="flex items-center gap-2.5 min-w-0">
                <span
                  class="w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center text-white shrink-0"
                  :style="{ backgroundColor: node.closedConflict ? '#DC2626' : node.poi.isPlanB ? '#7C3AED' : node.clusterColor }"
                >
                  {{ idx + 1 }}
                </span>
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5">
                    <h3 class="text-sm font-semibold text-stone-900 truncate">{{ node.poi.name }}</h3>
                    <span
                      v-if="node.poi.isPlanB"
                      class="px-1.5 py-0.2 rounded-full bg-purple-100 text-purple-700 text-[9px] font-bold shrink-0"
                    >
                      Plan B
                    </span>
                  </div>
                  <p class="text-[11px] text-stone-400 truncate">
                    {{ node.poi.district }} · {{ node.poi.address }}
                  </p>
                </div>
              </div>

              <span
                class="px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0"
                :class="node.poi.indoor ? 'bg-stone-100 text-stone-700' : 'bg-orange-50 text-orange-700'"
              >
                {{ node.poi.indoor ? '室内' : '室外' }}
              </span>
            </div>

            <div class="flex items-center justify-between text-xs">
              <div class="flex items-center gap-2">
                <span class="font-mono font-semibold text-stone-900">
                  {{ node.arrivalText }}–{{ node.endText }}
                </span>
                <span v-if="node.waitMin > 0" class="text-[10px] text-amber-700 font-medium">
                  等开门 {{ node.waitMin }}m
                </span>
                <span v-else class="text-[10px] text-stone-400">
                  {{ node.poi.openTime }}–{{ node.poi.closeTime }}
                </span>
              </div>

              <div class="flex items-center gap-1" @click.stop>
                <button
                  type="button"
                  class="w-6 h-6 rounded-full bg-stone-100 hover:bg-stone-200 text-stone-700 text-xs flex items-center justify-center cursor-pointer"
                  @click="store.updateNodeDuration(node.poi.id, node.durationMin - 15)"
                >
                  -
                </button>
                <span class="text-[11px] font-mono text-stone-800 font-medium w-9 text-center">
                  {{ node.durationMin }}m
                </span>
                <button
                  type="button"
                  class="w-6 h-6 rounded-full bg-stone-100 hover:bg-stone-200 text-stone-700 text-xs flex items-center justify-center cursor-pointer"
                  @click="store.updateNodeDuration(node.poi.id, node.durationMin + 15)"
                >
                  +
                </button>
              </div>
            </div>

            <p
              v-if="node.closedConflict"
              class="text-[11px] text-rose-700 bg-rose-100/80 rounded-xl px-2.5 py-1.5 font-medium"
            >
              ⚠ {{ node.conflictReason }}
            </p>
            <p
              v-else-if="node.poi.planBReason"
              class="text-[11px] text-purple-700 bg-purple-50 rounded-xl px-2.5 py-1.5"
            >
              ✦ {{ node.poi.planBReason }}
            </p>

            <div class="flex items-center justify-between gap-2 pt-2 border-t border-stone-100" @click.stop>
              <button
                type="button"
                class="text-[11px] px-3 py-1.5 rounded-full border cursor-pointer transition-colors font-medium"
                :class="store.activeNodeIndex === idx
                  ? 'bg-stone-100 border-stone-300 text-stone-900'
                  : 'bg-white border-stone-200 text-stone-500'"
                @click="selectStop(idx)"
              >
                {{ store.activeNodeIndex === idx ? '● 当前站' : '定位到此站' }}
              </button>

              <a
                :href="buildAmapNavUrl(node, idx > 0 ? nodes[idx - 1]?.legToNext?.mode : 'drive')"
                target="_blank"
                rel="noopener noreferrer"
                class="btn-primary px-3.5 py-1.5 rounded-full text-[11px] inline-flex items-center gap-1.5 no-underline"
              >
                <span class="i-lucide-navigation-2 text-xs" />
                高德一键导航
              </a>
            </div>
          </article>

          <div v-if="node.legToNext" class="flex items-center justify-center py-0.5">
            <div
              class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-medium"
              :class="legColorClass(node.legToNext.severity)"
            >
              <span :class="modeIcon(node.legToNext.mode)" class="text-xs" />
              <span>{{ modeText(node.legToNext.mode) }}</span>
              <span class="font-mono font-bold">{{ node.legToNext.durationMin }} 分钟</span>
              <span class="opacity-75">· {{ (node.legToNext.distanceMeters / 1000).toFixed(1) }}km</span>
              <span
                v-if="node.legToNext.costYuan && node.legToNext.costYuan > 0"
                class="font-mono font-semibold"
              >
                · {{ node.legToNext.mode === 'drive' ? `约¥${node.legToNext.costYuan}` : `¥${node.legToNext.costYuan}` }}
              </span>
            </div>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>
