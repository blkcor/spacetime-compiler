<script setup lang="ts">
import type { SeverityLevel, TimelineNode, TransportMode } from '~/shared/types/itinerary'

const props = withDefaults(defineProps<{
  /** 为 true 时以桌面端手机真机预览框形式呈现；为 false 时全屏铺满移动视口 */
  embeddedPreview?: boolean
}>(), {
  embeddedPreview: false,
})

const store = useItineraryStore()
const miniMapRef = ref<HTMLElement | null>(null)
const showIslandsSheet = ref(false)

const { mapReady, initMap, renderMap, focusOnPoi, destroyMap } = useAmapMap(
  miniMapRef,
  (idx) => {
    store.activeNodeIndex = idx
  },
  { compact: true },
)

function syncMiniMap() {
  renderMap({
    compiled: store.compiled,
    rawPois: store.rawPois,
    compareMode: store.compareMode,
    activeNodeIndex: store.activeNodeIndex,
    affectedNodes: store.affectedNodes,
  })
}

watch(
  [
    mapReady,
    () => store.compiled,
    () => store.rawPois,
    () => store.compareMode,
    () => store.activeNodeIndex,
    () => store.affectedNodes,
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

const nodes = computed(() => store.compiled?.nodes ?? [])
const islandCount = computed(() => store.compiled?.islands.length ?? 0)

/** 构造高德官方 App 一键唤起导航 URI（GCJ-02 零偏移） */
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
  if (severity === 'congested') return 'text-amap-crimson border-amap-crimson/40 bg-amap-crimson/12'
  if (severity === 'moderate') return 'text-amap-amber border-amap-amber/40 bg-amap-amber/12'
  return 'text-amap-emerald border-amap-emerald/40 bg-amap-emerald/12'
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
      ? 'fixed inset-0 z-40 bg-night-950/82 backdrop-blur-md flex flex-col items-center justify-center p-4 gap-3'
      : 'h-screen w-screen bg-night-950 text-slate-100 flex flex-col overflow-hidden'"
  >
    <!-- 桌面端预览顶栏：状态同步说明 + 返回剪辑台 -->
    <div
      v-if="props.embeddedPreview"
      class="w-full max-w-[400px] flex items-center justify-between text-xs"
    >
      <div class="flex items-center gap-2 text-slate-300">
        <span class="w-2 h-2 rounded-full bg-amap-emerald animate-pulse" />
        <span>与桌面端实时状态同步</span>
      </div>
      <button
        type="button"
        class="btn-ghost px-3 py-1.5 rounded-xl text-xs inline-flex items-center gap-1.5"
        @click="store.deviceView = 'desktop'"
      >
        <span class="i-lucide-monitor text-amap-cyan" />
        返回时空剪辑台
      </button>
    </div>

    <!-- 手机真机画布容器 -->
    <div
      class="flex flex-col bg-night-950 text-slate-100 overflow-hidden"
      :class="props.embeddedPreview
        ? 'w-full max-w-[400px] h-[min(830px,calc(100vh-88px))] rounded-[32px] border-[3px] border-white/15 shadow-2xl shadow-cyan-950/60'
        : 'h-full w-full'"
    >
      <!-- 1. 顶部伴游状态栏 -->
      <header class="px-4 pt-3 pb-2.5 bg-night-900/95 border-b border-white/8 flex items-center justify-between gap-2 shrink-0">
        <div class="flex items-center gap-2 min-w-0">
          <div class="w-7 h-7 rounded-xl bg-amap-cyan/15 border border-amap-cyan/40 flex items-center justify-center text-amap-cyan shrink-0">
            <span class="i-lucide-navigation text-sm" />
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <h2 class="text-xs font-bold text-white truncate">动态伴游副驾</h2>
              <span class="text-[10px] px-1.5 py-0.2 rounded bg-amap-cyan/15 text-amap-cyan font-mono">
                {{ store.city }}
              </span>
            </div>
            <p v-if="store.compiled" class="text-[10px] text-slate-400 truncate">
              共 {{ nodes.length }} 站 · 在途 {{ store.compiled.compiledMetrics.totalTravelMin }}m · 省 {{ store.compiled.savedTravelMin }}m
            </p>
          </div>
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            class="px-2 py-1 rounded-lg text-[10px] font-medium border cursor-pointer transition-colors"
            :class="store.compareMode === 'spiderweb'
              ? 'bg-amap-crimson/20 border-amap-crimson/50 text-rose-200'
              : 'bg-white/5 border-white/10 text-slate-300'"
            @click="store.compareMode = store.compareMode === 'compiled' ? 'spiderweb' : 'compiled'"
          >
            {{ store.compareMode === 'compiled' ? '看蜘蛛网' : '看编译后' }}
          </button>
          <button
            v-if="islandCount > 0"
            type="button"
            class="px-2 py-1 rounded-lg text-[10px] font-medium bg-rose-500/15 border border-rose-500/40 text-rose-200 cursor-pointer"
            @click="showIslandsSheet = !showIslandsSheet"
          >
            孤岛 {{ islandCount }}
          </button>
        </div>
      </header>

      <!-- 2. 顶部迷你暗夜地图 -->
      <div class="relative h-48 w-full shrink-0 border-b border-white/8 bg-night-900">
        <div ref="miniMapRef" class="h-full w-full" />

        <!-- 场景快速切换悬浮条 -->
        <div class="absolute top-2 left-2 right-2 z-10 flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <button
            v-for="preset in store.presets"
            :key="preset.id"
            type="button"
            class="px-2.5 py-1 rounded-full text-[10px] font-medium whitespace-nowrap backdrop-blur-md border cursor-pointer transition-all"
            :class="store.activePresetId === preset.id
              ? 'bg-amap-cyan/25 border-amap-cyan/60 text-cyan-100'
              : 'bg-night-950/80 border-white/12 text-slate-300'"
            @click="store.loadPreset(preset.id)"
          >
            {{ preset.city }} · {{ preset.tag }}
          </button>
        </div>

        <!-- 孤岛提示浮层 -->
        <div
          v-if="showIslandsSheet && store.compiled?.islands.length"
          class="absolute inset-x-2 bottom-2 z-20 glass-panel rounded-xl p-2.5 space-y-1.5 max-h-32 overflow-y-auto"
        >
          <div class="flex items-center justify-between text-[10px] text-rose-200 font-semibold">
            <span>已自动剔除的空间孤岛（不建议今日绕行）</span>
            <button
              type="button"
              class="text-slate-400 hover:text-white cursor-pointer"
              @click="showIslandsSheet = false"
            >
              关闭
            </button>
          </div>
          <div
            v-for="island in store.compiled.islands"
            :key="island.poi.id"
            class="flex items-center justify-between gap-2 text-[10px] bg-white/5 rounded-lg px-2 py-1"
          >
            <span class="text-slate-200 truncate">{{ island.poi.name }} (+{{ island.minTravelMinToCore }}m)</span>
            <button
              type="button"
              class="text-amap-cyan shrink-0 cursor-pointer"
              @click="store.toggleIslandInclusion(island.poi.id)"
            >
              拉回
            </button>
          </div>
        </div>
      </div>

      <!-- 3. 快捷物理突发胶囊条 -->
      <div class="px-3 py-2 bg-night-900/80 border-b border-white/8 space-y-2 shrink-0">
        <div class="flex items-center gap-1.5 overflow-x-auto">
          <button
            type="button"
            class="px-2.5 py-1.5 rounded-full border text-[11px] font-medium whitespace-nowrap cursor-pointer transition-all"
            :class="store.activeChaosType === 'rain'
              ? 'bg-cyan-500/25 border-cyan-400/70 text-cyan-100'
              : 'bg-night-800 border-white/10 text-slate-200'"
            :disabled="store.loading"
            @click="store.triggerChaos({ type: 'rain' })"
          >
            🌧️ 下大雨了
          </button>
          <button
            type="button"
            class="px-2.5 py-1.5 rounded-full border text-[11px] font-medium whitespace-nowrap cursor-pointer transition-all"
            :class="store.activeChaosType === 'delay'
              ? 'bg-amber-500/25 border-amber-400/70 text-amber-100'
              : 'bg-night-800 border-white/10 text-slate-200'"
            :disabled="store.loading"
            @click="store.triggerChaos({ type: 'delay', delayMin: 60 })"
          >
            ⏳ 多逛1小时
          </button>
          <button
            type="button"
            class="px-2.5 py-1.5 rounded-full border text-[11px] font-medium whitespace-nowrap cursor-pointer transition-all"
            :class="store.activeChaosType === 'crowded'
              ? 'bg-rose-500/25 border-rose-400/70 text-rose-100'
              : 'bg-night-800 border-white/10 text-slate-200'"
            :disabled="store.loading"
            @click="store.triggerChaos({ type: 'crowded' })"
          >
            🔥 下站爆满
          </button>
          <button
            v-if="store.lastChaosSummary"
            type="button"
            class="px-2.5 py-1.5 rounded-full border border-purple-400/40 bg-purple-500/15 text-[11px] text-purple-200 whitespace-nowrap cursor-pointer"
            @click="store.compileCurrent(false)"
          >
            ↺ 恢复
          </button>
        </div>

        <p
          v-if="store.lastChaosSummary"
          class="text-[11px] text-purple-200 bg-purple-500/12 border border-purple-400/30 rounded-lg px-2.5 py-1.5 leading-snug"
        >
          {{ store.lastChaosSummary }}
        </p>
      </div>

      <!-- 4. 竖屏伴游卡片流 -->
      <div class="flex-1 overflow-y-auto px-3 py-3 space-y-2">
        <template v-for="(node, idx) in nodes" :key="node.poi.id">
          <article
            class="rounded-2xl p-3 border transition-all cursor-pointer space-y-2"
            :class="node.closedConflict
              ? 'bg-amap-crimson/12 border-amap-crimson/70'
              : store.activeNodeIndex === idx
                ? 'bg-night-800 border-amap-cyan/70 shadow-lg shadow-cyan-500/10'
                : 'bg-night-850/90 border-white/10'"
            @click="selectStop(idx)"
          >
            <!-- 头部：序号 + 站名 + 状态徽章 -->
            <div class="flex items-start justify-between gap-2">
              <div class="flex items-center gap-2 min-w-0">
                <span
                  class="w-6 h-6 rounded-full text-xs font-extrabold flex items-center justify-center text-night-950 shrink-0"
                  :style="{ backgroundColor: node.closedConflict ? '#F43F5E' : node.poi.isPlanB ? '#A855F7' : node.clusterColor }"
                >
                  {{ idx + 1 }}
                </span>
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5">
                    <h3 class="text-sm font-semibold text-white truncate">{{ node.poi.name }}</h3>
                    <span
                      v-if="node.poi.isPlanB"
                      class="px-1.5 py-0.2 rounded bg-purple-500/25 border border-purple-400/50 text-purple-200 text-[9px] font-bold shrink-0"
                    >
                      Plan B
                    </span>
                  </div>
                  <p class="text-[11px] text-slate-400 truncate">
                    {{ node.poi.district }} · {{ node.poi.address }}
                  </p>
                </div>
              </div>

              <span
                class="px-1.5 py-0.5 rounded text-[10px] border shrink-0"
                :class="node.poi.indoor ? 'bg-cyan-500/10 border-cyan-400/30 text-cyan-300' : 'bg-amber-500/10 border-amber-400/30 text-amber-300'"
              >
                {{ node.poi.indoor ? '室内' : '室外' }}
              </span>
            </div>

            <!-- 时间窗与冲突/Plan B 提示 -->
            <div class="flex items-center justify-between text-xs">
              <div class="flex items-center gap-2">
                <span class="font-mono font-semibold text-amap-cyan">
                  {{ node.arrivalText }}–{{ node.endText }}
                </span>
                <span v-if="node.waitMin > 0" class="text-[10px] text-amber-300">
                  等开门 {{ node.waitMin }}m
                </span>
                <span v-else class="text-[10px] text-slate-400">
                  营业 {{ node.poi.openTime }}–{{ node.poi.closeTime }}
                </span>
              </div>

              <!-- 停留时长快速微调 -->
              <div class="flex items-center gap-1" @click.stop>
                <button
                  type="button"
                  class="w-6 h-6 rounded-lg bg-white/8 text-slate-200 text-xs flex items-center justify-center cursor-pointer"
                  @click="store.updateNodeDuration(node.poi.id, node.durationMin - 15)"
                >
                  -
                </button>
                <span class="text-[11px] font-mono text-slate-200 w-9 text-center">
                  {{ node.durationMin }}m
                </span>
                <button
                  type="button"
                  class="w-6 h-6 rounded-lg bg-white/8 text-slate-200 text-xs flex items-center justify-center cursor-pointer"
                  @click="store.updateNodeDuration(node.poi.id, node.durationMin + 15)"
                >
                  +
                </button>
              </div>
            </div>

            <p
              v-if="node.closedConflict"
              class="text-[11px] text-rose-200 bg-rose-500/15 border border-rose-500/35 rounded-lg px-2 py-1"
            >
              ⚠ {{ node.conflictReason }}
            </p>
            <p
              v-else-if="node.poi.planBReason"
              class="text-[11px] text-purple-200 bg-purple-500/10 border border-purple-400/25 rounded-lg px-2 py-1"
            >
              ✦ {{ node.poi.planBReason }}
            </p>

            <!-- 底部操作栏：设为当前站 + 一键唤起高德导航 -->
            <div class="flex items-center justify-between gap-2 pt-1.5 border-t border-white/6" @click.stop>
              <button
                type="button"
                class="text-[11px] px-2.5 py-1.5 rounded-xl border cursor-pointer transition-colors"
                :class="store.activeNodeIndex === idx
                  ? 'bg-amap-cyan/15 border-amap-cyan/40 text-amap-cyan font-medium'
                  : 'bg-white/5 border-white/10 text-slate-400'"
                @click="selectStop(idx)"
              >
                {{ store.activeNodeIndex === idx ? '● 当前进度站' : '定位到此站' }}
              </button>

              <a
                :href="buildAmapNavUrl(node, idx > 0 ? nodes[idx - 1]?.legToNext?.mode : 'drive')"
                target="_blank"
                rel="noopener noreferrer"
                class="btn-primary px-3 py-1.5 rounded-xl text-[11px] inline-flex items-center gap-1.5 no-underline"
              >
                <span class="i-lucide-navigation-2 text-xs" />
                高德一键导航
              </a>
            </div>
          </article>

          <!-- 站间通勤连接条 -->
          <div v-if="node.legToNext" class="flex items-center justify-center py-0.5">
            <div
              class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-medium"
              :class="legColorClass(node.legToNext.severity)"
            >
              <span :class="modeIcon(node.legToNext.mode)" class="text-xs" />
              <span>{{ modeText(node.legToNext.mode) }}</span>
              <span class="font-mono font-bold">{{ node.legToNext.durationMin }} 分钟</span>
              <span class="opacity-75">· {{ (node.legToNext.distanceMeters / 1000).toFixed(1) }}km</span>
            </div>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>
