<script setup lang="ts">
const store = useItineraryStore()

const mapContainerRef = ref<HTMLElement | null>(null)
const leftTab = ref<'feed' | 'islands'>('feed')
const leftPanelOpen = ref(true)
const uploadedImageUrl = ref<string>('')
const uploadedImageName = ref<string>('')

const { engineMode, mapReady, initMap, renderMap, focusOnPoi, destroyMap } = useAmapMap(
  mapContainerRef,
  (idx) => {
    store.activeNodeIndex = idx
  },
)

function syncMap() {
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
  () => syncMap(),
  { deep: true },
)

onMounted(async () => {
  await initMap()
  syncMap()
})

onBeforeUnmount(() => {
  destroyMap()
})

function handleSelectNode(idx: number) {
  const node = store.compiled?.nodes[idx]
  if (node) {
    focusOnPoi(node.poi)
  }
}

function handleImageUpload(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  uploadedImageName.value = file.name
  const reader = new FileReader()
  reader.onload = () => {
    uploadedImageUrl.value = typeof reader.result === 'string' ? reader.result : ''
  }
  reader.readAsDataURL(file)
}

function clearUploadedImage() {
  uploadedImageUrl.value = ''
  uploadedImageName.value = ''
}

async function handleCompileFromInput() {
  await store.parseFromInput(store.rawInputText, uploadedImageUrl.value || undefined)
  store.compareMode = 'compiled'
}

const rawMetrics = computed(() => store.compiled?.rawMetrics)
const compiledMetrics = computed(() => store.compiled?.compiledMetrics)
const islandCount = computed(() => store.compiled?.islands.length ?? 0)
</script>

<template>
  <div class="relative h-screen w-screen overflow-hidden bg-night-950 text-slate-100">
    <!-- 全屏高德暗夜风地图画布 -->
    <div ref="mapContainerRef" class="absolute inset-0 z-0 h-full w-full" />

    <!-- 顶部悬浮指挥栏（HUD） -->
    <header class="pointer-events-none absolute top-3 left-3 right-3 z-20 flex items-center justify-between gap-3">
      <!-- 左侧：品牌与地图状态 -->
      <div class="pointer-events-auto glass-panel rounded-2xl px-3.5 py-2 flex items-center gap-3">
        <div class="w-8 h-8 rounded-xl bg-amap-cyan/15 border border-amap-cyan/40 flex items-center justify-center text-amap-cyan">
          <span class="i-lucide-compass text-lg" />
        </div>
        <div>
          <div class="flex items-center gap-2">
            <h1 class="text-sm font-bold tracking-tight text-white">物理时空编译器</h1>
            <span class="text-[10px] px-1.5 py-0.5 rounded bg-amap-cyan/15 text-amap-cyan font-mono">
              {{ store.city }}
            </span>
          </div>
          <p class="text-[10px] text-slate-400">
            {{ engineMode === 'amap' ? '高德 JS API 2.0 暗夜矢量' : '高德 GCJ-02 暗夜降级底图' }}
            <span v-if="store.compiled"> · 编译 {{ store.compiled.compileTimeMs }}ms</span>
          </p>
        </div>
      </div>

      <!-- 中央：Before / After 蜘蛛网对比与量化战绩 -->
      <div class="pointer-events-auto glass-panel rounded-2xl px-2.5 py-1.5 flex items-center gap-3">
        <div class="flex items-center bg-night-900/90 p-1 rounded-xl border border-white/8">
          <button
            type="button"
            class="px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5"
            :class="store.compareMode === 'spiderweb'
              ? 'bg-amap-crimson/25 text-rose-200 border border-amap-crimson/50'
              : 'bg-transparent border border-transparent text-slate-400 hover:text-slate-200'"
            @click="store.compareMode = 'spiderweb'"
          >
            <span class="i-lucide-network text-sm" />
            原始蜘蛛网
          </button>
          <button
            type="button"
            class="px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5"
            :class="store.compareMode === 'compiled'
              ? 'bg-amap-cyan/20 text-cyan-200 border border-amap-cyan/50'
              : 'bg-transparent border border-transparent text-slate-400 hover:text-slate-200'"
            @click="store.compareMode = 'compiled'"
          >
            <span class="i-lucide-sparkles text-sm" />
            空间编译后
          </button>
        </div>

        <div v-if="rawMetrics && compiledMetrics" class="hidden xl:flex items-center gap-3 pr-2 text-xs">
          <div class="flex items-center gap-1.5">
            <span class="text-slate-400">在途</span>
            <span class="font-mono line-through text-rose-400/80">{{ rawMetrics.totalTravelMin }}m</span>
            <span class="text-slate-500">→</span>
            <span class="font-mono font-bold text-amap-emerald">{{ compiledMetrics.totalTravelMin }}m</span>
          </div>
          <span class="px-2 py-0.5 rounded-full bg-amap-emerald/15 border border-amap-emerald/40 text-amap-emerald font-semibold text-[11px]">
            省 {{ store.compiled?.savedTravelMin ?? 0 }} 分钟
          </span>
          <span
            class="px-2 py-0.5 rounded-full text-[11px] font-medium border"
            :class="compiledMetrics.closedConflicts === 0
              ? 'bg-cyan-500/10 border-cyan-400/30 text-cyan-300'
              : 'bg-rose-500/20 border-rose-500/50 text-rose-300'"
          >
            {{ compiledMetrics.closedConflicts === 0 ? '0 闭馆冲突' : `${compiledMetrics.closedConflicts} 处闭馆冲突` }}
          </span>
        </div>
      </div>

      <!-- 右侧：桌面端 / 手机端切换（M4 手机伴游预留） -->
      <div class="pointer-events-auto glass-panel rounded-2xl p-1.5 flex items-center gap-1">
        <button
          type="button"
          class="px-2.5 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-all"
          :class="store.deviceView === 'desktop' ? 'bg-amap-cyan/20 text-cyan-200 border border-amap-cyan/40' : 'bg-transparent border border-transparent text-slate-400 hover:text-slate-200'"
          @click="store.deviceView = 'desktop'"
        >
          <span class="i-lucide-monitor text-sm" />
          剪辑台
        </button>
        <button
          type="button"
          class="px-2.5 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-all"
          :class="store.deviceView === 'mobile' ? 'bg-amap-cyan/20 text-cyan-200 border border-amap-cyan/40' : 'bg-transparent border border-transparent text-slate-400 hover:text-slate-200'"
          @click="store.deviceView = 'mobile'"
        >
          <span class="i-lucide-smartphone text-sm" />
          伴游副驾
        </button>
      </div>
    </header>

    <!-- 左侧悬浮抽屉：意图投喂口 & 空间孤岛区 -->
    <aside
      class="absolute top-21 left-3 bottom-48 z-20 flex flex-col transition-all duration-200"
      :class="leftPanelOpen ? 'w-80' : 'w-11'"
    >
      <div v-if="!leftPanelOpen" class="glass-panel rounded-2xl p-2 flex flex-col items-center gap-3">
        <button
          type="button"
          class="w-7 h-7 rounded-lg bg-white/8 hover:bg-white/15 flex items-center justify-center cursor-pointer"
          title="展开投喂与孤岛面板"
          @click="leftPanelOpen = true"
        >
          <span class="i-lucide-panel-left-open text-amap-cyan" />
        </button>
      </div>

      <div v-else class="glass-panel rounded-2xl flex flex-col h-full overflow-hidden">
        <!-- Tab 头部 -->
        <div class="flex items-center justify-between px-3 pt-2.5 pb-2 border-b border-white/8">
          <div class="flex items-center gap-1">
            <button
              type="button"
              class="px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer"
              :class="leftTab === 'feed' ? 'bg-amap-cyan/20 text-cyan-200 border border-amap-cyan/40' : 'bg-transparent border border-transparent text-slate-400 hover:text-slate-200'"
              @click="leftTab = 'feed'"
            >
              意图投喂
            </button>
            <button
              type="button"
              class="px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer inline-flex items-center gap-1.5"
              :class="leftTab === 'islands' ? 'bg-amap-crimson/20 text-rose-200 border border-amap-crimson/40' : 'bg-transparent border border-transparent text-slate-400 hover:text-slate-200'"
              @click="leftTab = 'islands'"
            >
              空间孤岛
              <span
                v-if="islandCount > 0"
                class="px-1.5 py-0.2 rounded-full bg-amap-crimson text-white text-[10px] font-bold"
              >
                {{ islandCount }}
              </span>
            </button>
          </div>
          <button
            type="button"
            class="w-6 h-6 rounded-lg hover:bg-white/10 text-slate-400 flex items-center justify-center cursor-pointer"
            title="收起面板"
            @click="leftPanelOpen = false"
          >
            <span class="i-lucide-panel-left-close text-sm" />
          </button>
        </div>

        <!-- Tab 1: 多源意图投喂口 -->
        <div v-if="leftTab === 'feed'" class="p-3 flex-1 overflow-y-auto space-y-3">
          <!-- 内置魔鬼场景包 -->
          <div class="space-y-1.5">
            <div class="text-[11px] font-medium text-slate-400">内置真实城市“魔鬼场景包”</div>
            <div class="space-y-1.5">
              <button
                v-for="preset in store.presets"
                :key="preset.id"
                type="button"
                class="w-full text-left p-2.5 rounded-xl border transition-all cursor-pointer"
                :class="store.activePresetId === preset.id
                  ? 'bg-amap-cyan/12 border-amap-cyan/50'
                  : 'bg-night-800/75 border-white/8 hover:border-white/25'"
                @click="store.loadPreset(preset.id)"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-semibold text-slate-100 truncate">{{ preset.title }}</span>
                  <span class="text-[10px] px-1.5 py-0.5 rounded bg-white/8 text-amap-cyan shrink-0">
                    {{ preset.city }} · {{ preset.poiCount }}点
                  </span>
                </div>
                <p class="text-[10px] text-slate-400 mt-1 line-clamp-2">{{ preset.subtitle }}</p>
              </button>
            </div>
          </div>

          <!-- 任意非结构化文本投喂 -->
          <div class="space-y-1.5">
            <div class="flex items-center justify-between text-[11px]">
              <span class="text-slate-400">自由投喂（社媒/聊天记录/备忘录）</span>
              <label class="text-amap-cyan hover:underline cursor-pointer inline-flex items-center gap-1">
                <span class="i-lucide-image-plus text-xs" />
                上传截图
                <input
                  type="file"
                  accept="image/*"
                  class="hidden"
                  @change="handleImageUpload"
                >
              </label>
            </div>

            <div
              v-if="uploadedImageUrl"
              class="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-cyan-500/10 border border-cyan-400/30 text-[11px]"
            >
              <span class="truncate text-cyan-200">已附加截图：{{ uploadedImageName }}</span>
              <button
                type="button"
                class="text-slate-400 hover:text-white cursor-pointer"
                @click="clearUploadedImage"
              >
                ×
              </button>
            </div>

            <textarea
              v-model="store.rawInputText"
              rows="5"
              placeholder="粘贴小红书收藏、微信群聊天记录或备忘录清单..."
              class="w-full rounded-xl bg-night-900/90 border border-white/10 focus:border-amap-cyan/60 focus:outline-none p-2.5 text-xs text-slate-200 placeholder-slate-500 resize-none leading-relaxed"
            />

            <div class="flex items-center gap-2">
              <label class="flex items-center gap-1.5 text-[11px] text-slate-400 bg-night-900/90 border border-white/10 rounded-xl px-2.5 py-1.5">
                <span>出发</span>
                <input
                  v-model="store.startTime"
                  type="time"
                  class="bg-transparent text-slate-100 font-mono text-xs focus:outline-none"
                  @change="store.compileCurrent(false)"
                >
              </label>
              <button
                type="button"
                class="btn-primary flex-1 py-2 rounded-xl text-xs inline-flex items-center justify-center gap-1.5"
                :disabled="store.loading"
                @click="handleCompileFromInput"
              >
                <span class="i-lucide-cpu text-sm" />
                {{ store.loading ? '编译中...' : '编译时空动线' }}
              </button>
            </div>

            <p v-if="store.errorMsg" class="text-[11px] text-rose-300 bg-rose-500/12 border border-rose-500/30 rounded-lg px-2.5 py-1.5">
              {{ store.errorMsg }}
            </p>
          </div>
        </div>

        <!-- Tab 2: 空间孤岛待定区 & 微商圈聚类 -->
        <div v-else class="p-3 flex-1 overflow-y-auto space-y-3">
          <!-- 微商圈列表 -->
          <div v-if="store.compiled?.clusters.length" class="space-y-1.5">
            <div class="text-[11px] font-medium text-slate-400">自动识别顺路微商圈</div>
            <div class="flex flex-wrap gap-1.5">
              <span
                v-for="c in store.compiled.clusters"
                :key="c.id"
                class="px-2 py-1 rounded-lg bg-night-800 border border-white/10 text-[11px] inline-flex items-center gap-1.5"
              >
                <span class="w-2 h-2 rounded-full" :style="{ backgroundColor: c.color }" />
                <span>{{ c.name }}</span>
                <span class="text-slate-400">{{ c.poiIds.length }}站</span>
              </span>
            </div>
          </div>

          <!-- 空间孤岛卡片 -->
          <div class="space-y-2">
            <div class="text-[11px] font-medium text-slate-400">
              自动剔除的「空间孤岛点」（建议留到下次）
            </div>

            <div
              v-if="store.compiled?.islands.length"
              class="space-y-2"
            >
              <div
                v-for="island in store.compiled.islands"
                :key="island.poi.id"
                class="rounded-xl p-2.5 bg-rose-500/8 border border-rose-500/30 space-y-1.5"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-semibold text-rose-100">{{ island.poi.name }}</span>
                  <span class="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-200 font-mono">
                    +{{ island.minTravelMinToCore }}m
                  </span>
                </div>
                <p class="text-[11px] text-slate-300 leading-relaxed">
                  {{ island.reason }}
                </p>
                <button
                  type="button"
                  class="btn-ghost w-full py-1 rounded-lg text-[11px] text-slate-200"
                  @click="store.toggleIslandInclusion(island.poi.id)"
                >
                  强制拉回主线（对比耗时惩罚）
                </button>
              </div>
            </div>

            <div v-else class="rounded-xl p-3 bg-night-800/70 border border-white/8 text-[11px] text-slate-400">
              当前行程所有地点均处于高效顺路圈内，无空间孤岛点。
            </div>

            <!-- 已被用户强制拉回的孤岛 -->
            <div v-if="store.includeIslandIds.length > 0" class="pt-1 space-y-1.5">
              <div class="text-[11px] text-amber-300">已强制拉回主线的孤岛点：</div>
              <div
                v-for="id in store.includeIslandIds"
                :key="id"
                class="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-amber-500/12 border border-amber-500/30 text-[11px]"
              >
                <span class="text-amber-100">
                  {{ store.rawPois.find(p => p.id === id)?.name || id }}
                </span>
                <button
                  type="button"
                  class="text-amber-300 hover:underline cursor-pointer"
                  @click="store.toggleIslandInclusion(id)"
                >
                  移回孤岛区
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </aside>

    <!-- 右上角悬浮物理突发旋钮 -->
    <aside class="absolute top-21 right-3 z-20 hidden md:block">
      <ChaosControls />
    </aside>

    <!-- 底部悬浮真实比例时空轨道 -->
    <footer class="absolute bottom-3 left-3 right-3 z-20">
      <TimelineEditor @select-node="handleSelectNode" />
    </footer>

    <!-- M4 手机端伴游副驾预览占位层（将在 M4 替换为完整 MobileCopilot.vue） -->
    <div
      v-if="store.deviceView === 'mobile'"
      class="absolute inset-0 z-30 bg-night-950/80 backdrop-blur-md flex items-center justify-center p-6"
    >
      <div class="glass-panel rounded-3xl p-6 max-w-sm w-full text-center space-y-3 border-amap-cyan/40">
        <div class="w-12 h-12 mx-auto rounded-2xl bg-amap-cyan/15 border border-amap-cyan/40 flex items-center justify-center text-amap-cyan">
          <span class="i-lucide-smartphone text-2xl" />
        </div>
        <h3 class="text-base font-bold text-white">手机端「动态伴游副驾」</h3>
        <p class="text-xs text-slate-300 leading-relaxed">
          共享当前 Pinia 状态机（{{ store.city }} · {{ store.compiled?.nodes.length ?? 0 }} 站）。完整竖屏伴游卡片流与一键唤起高德导航将在 M4 实现。
        </p>
        <button
          type="button"
          class="btn-primary px-4 py-2 rounded-xl text-xs"
          @click="store.deviceView = 'desktop'"
        >
          返回桌面端时空剪辑台
        </button>
      </div>
    </div>
  </div>
</template>
