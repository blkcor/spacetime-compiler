<script setup lang="ts">
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import type { PoiSuggestion } from '~/components/PoiSuggestInput.vue'
import type { ClarificationSelection, HotelCandidate, PoiItem } from '~/shared/types/itinerary'

const store = useItineraryStore()

const timePopoverOpen = ref(false)
const daysPopoverOpen = ref(false)

const TIME_QUICK_PRESETS = [
  { label: '早鸟', value: '08:00' },
  { label: '经典', value: '09:30' },
  { label: '睡懒觉', value: '10:30' },
  { label: '午后', value: '13:30' },
]
const HOUR_OPTIONS = ['07', '08', '09', '10', '11', '12', '13', '14', '15', '16', '17', '18']
const MINUTE_OPTIONS = ['00', '15', '30', '45']

const currentHour = computed(() => store.startTime.split(':')[0] || '09')
const currentMinute = computed(() => store.startTime.split(':')[1] || '30')

function selectStartTime(nextTime: string, closePopover = false) {
  store.startTime = nextTime
  if (closePopover) timePopoverOpen.value = false
  if (store.compiled) {
    store.compileCurrent(false)
  }
}

function selectHour(hh: string) {
  selectStartTime(`${hh}:${currentMinute.value}`, false)
}

function selectMinute(mm: string) {
  selectStartTime(`${currentHour.value}:${mm}`, true)
}

function selectDays(d: number) {
  daysPopoverOpen.value = false
  store.setDays(d)
}

const mapContainerRef = ref<HTMLElement | null>(null)
const leftTab = ref<'feed' | 'islands' | 'history'>('feed')
const leftPanelOpen = ref(true)
const spotlightOpen = ref(false)
const previewPlaying = ref(false)
let previewTimer: ReturnType<typeof setInterval> | null = null
const feedExpanded = ref(true)
const presetsExpanded = ref(false)
const refineExpanded = ref(true)
const anchorsExpanded = ref(false)
const startAnchorInput = ref('')
const endAnchorInput = ref('')
const hotelAnchorFeedback = ref('')
/** 住店分配目标：0=全程住同一家，1..N=指定第 N 晚入住（次日自动继承为起点） */
const selectedHotelDay = ref<number>(0)
const customHotelInput = ref('')
const uploadedImageUrl = ref<string>('')
const uploadedImageName = ref<string>('')
const isDraggingImage = ref(false)

// 意图澄清卡本地勾选状态
const clarifyDays = ref<number>(3)
const clarifyPace = ref<number>(45)
const clarifyAnchors = ref<string[]>([])
const clarifyCompanion = ref<string>('')
const clarifyPreferences = ref<string[]>([])
const clarifyExtraNote = ref<string>('')
const editingClarifyDays = ref<boolean>(false)

// 编译后对话式纠错微调输入框
const refineInput = ref<string>('')

watch(
  () => store.clarifyResult,
  (val) => {
    if (!val) return
    clarifyDays.value = val.days
    clarifyPace.value = val.pace
    clarifyAnchors.value = []
    clarifyCompanion.value = ''
    clarifyPreferences.value = []
    clarifyExtraNote.value = ''
    editingClarifyDays.value = !val.daysExplicit
    presetsExpanded.value = false
  },
)

watch(
  () => store.compiled,
  (val, prev) => {
    if (val && !prev) {
      feedExpanded.value = false
      presetsExpanded.value = false
      refineExpanded.value = true
      spotlightOpen.value = true
    }
    if (!val) {
      spotlightOpen.value = false
      stopRoutePreview()
    }
  },
)

const activeSpotlightNode = computed(() => {
  const nodes = store.activeDayNodes
  if (nodes.length === 0) return null
  return nodes[store.activeNodeIndex] ?? nodes[0] ?? null
})

function stopRoutePreview() {
  previewPlaying.value = false
  if (previewTimer) {
    clearInterval(previewTimer)
    previewTimer = null
  }
}

function goToStop(nextIdx: number) {
  const nodes = store.activeDayNodes
  if (nodes.length === 0) return
  const clamped = Math.max(0, Math.min(nodes.length - 1, nextIdx))
  store.activeNodeIndex = clamped
  spotlightOpen.value = true
  const target = nodes[clamped]
  if (target) {
    focusOnPoi(target.poi)
  }
}

function toggleRoutePreview() {
  if (previewPlaying.value) {
    stopRoutePreview()
    return
  }
  const nodes = store.activeDayNodes
  if (nodes.length === 0) return
  if (store.compareMode !== 'compiled') {
    store.compareMode = 'compiled'
  }
  if (store.days > 1 && store.activeDayIndex === 0) {
    store.activeDayIndex = 1
  }
  spotlightOpen.value = true
  previewPlaying.value = true
  const current = store.activeDayNodes[store.activeNodeIndex] ?? store.activeDayNodes[0]
  if (current) {
    focusOnPoi(current.poi)
  }
  previewTimer = setInterval(() => {
    const list = store.activeDayNodes
    if (list.length === 0) {
      stopRoutePreview()
      return
    }
    if (store.activeNodeIndex < list.length - 1) {
      goToStop(store.activeNodeIndex + 1)
    } else if (store.days > 1 && store.effectiveTimelineDayIndex < store.days) {
      store.activeDayIndex = store.effectiveTimelineDayIndex + 1
      goToStop(0)
    } else {
      stopRoutePreview()
    }
  }, 4200)
}

const { mapReady, initMap, renderMap, focusOnPoi, destroyMap } = useAmapMap(
  mapContainerRef,
  (idx, dayIdx) => {
    stopRoutePreview()
    if (typeof dayIdx === 'number' && store.days > 1) {
      store.activeDayIndex = dayIdx
    }
    store.activeNodeIndex = idx
    spotlightOpen.value = true
  },
  {
    onHydrateTaxiCosts: costs => store.applyAmapTaxiCosts(costs),
  },
)

function syncMap() {
  renderMap({
    compiled: store.compiled,
    rawPois: store.rawPois,
    compareMode: store.compareMode,
    activeDayIndex: store.activeDayIndex,
    activeNodeIndex: store.activeNodeIndex,
    affectedNodes: store.affectedNodes,
    streamingPois: store.streamingPois,
    hotelHub: store.hotelHub,
    showHotelHub: store.showHotelHubOnMap,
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
    () => store.hotelHub,
    () => store.showHotelHubOnMap,
  ],
  () => syncMap(),
  { deep: true },
)

onMounted(async () => {
  await initMap()
  syncMap()
})

onBeforeUnmount(() => {
  stopRoutePreview()
  destroyMap()
})

function handleSelectNode(idx: number) {
  stopRoutePreview()
  spotlightOpen.value = true
  const node = store.activeDayNodes[idx]
  if (node) {
    focusOnPoi(node.poi)
  }
}

function attachImageFile(file: File, fallbackName = '剪贴板截图.png') {
  if (!file.type.startsWith('image/')) return
  uploadedImageName.value = file.name || fallbackName
  const reader = new FileReader()
  reader.onload = () => {
    uploadedImageUrl.value = typeof reader.result === 'string' ? reader.result : ''
  }
  reader.readAsDataURL(file)
}

function handleImageUpload(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  attachImageFile(file)
  input.value = ''
}

function handlePaste(e: ClipboardEvent) {
  const items = Array.from(e.clipboardData?.items ?? [])
  const imgItem = items.find(item => item.type.startsWith('image/'))
  const file = imgItem?.getAsFile() ?? Array.from(e.clipboardData?.files ?? []).find(f => f.type.startsWith('image/'))
  if (!file) return
  e.preventDefault()
  attachImageFile(file, `粘贴截图_${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}.png`)
}

function handleDropImage(e: DragEvent) {
  isDraggingImage.value = false
  const file = Array.from(e.dataTransfer?.files ?? []).find(f => f.type.startsWith('image/'))
  if (!file) return
  attachImageFile(file)
}

function clearUploadedImage() {
  uploadedImageUrl.value = ''
  uploadedImageName.value = ''
}

async function handleCompileFromInput() {
  await store.parseFromInput(store.rawInputText, uploadedImageUrl.value || undefined)
}

const hasTextInput = computed(() => store.rawInputText.trim().length > 0)
const canCompileInput = computed(() => hasTextInput.value || Boolean(uploadedImageUrl.value))

function toggleClarifyOption(groupId: 'anchors' | 'companion' | 'preferences', val: string) {
  if (groupId === 'companion') {
    clarifyCompanion.value = clarifyCompanion.value === val ? '' : val
    return
  }
  const target = groupId === 'anchors' ? clarifyAnchors : clarifyPreferences
  target.value = target.value.includes(val)
    ? target.value.filter(item => item !== val)
    : [...target.value, val]
}

async function handleConfirmClarify() {
  const selection: ClarificationSelection = {
    days: clarifyDays.value,
    pace: clarifyPace.value,
    anchors: clarifyAnchors.value,
    companion: clarifyCompanion.value || undefined,
    preferences: clarifyPreferences.value,
    extraNote: clarifyExtraNote.value.trim() || undefined,
  }
  await store.streamCompileFromInput(store.rawInputText, uploadedImageUrl.value || undefined, selection)
}

async function handleSendRefine(quickText?: string) {
  const text = (quickText ?? refineInput.value).trim()
  if (!text || store.refining) return
  if (!quickText) refineInput.value = ''
  await store.refineWithChat(text)
}

async function handleApplyAnchor(role: 'start' | 'end', queryOverride?: string) {
  const query = (queryOverride ?? (role === 'start' ? startAnchorInput.value : endAnchorInput.value)).trim()
  if (!query || store.anchorResolving) return
  await store.setAnchorByQuery(role, query)
  if (role === 'start') startAnchorInput.value = ''
  else endAnchorInput.value = ''
}

async function handleSelectAnchorSuggestion(role: 'start' | 'end', item: PoiSuggestion) {
  const poi: PoiItem = {
    id: item.id,
    name: item.name,
    city: store.city || store.compiled?.city || '上海',
    district: item.district,
    address: item.address,
    location: item.location,
    category: 'business',
    indoor: true,
    openTime: '00:00',
    closeTime: '23:59',
    durationMin: 15,
    tags: [],
  }
  await store.setAnchorPoi(role, poi)
  focusOnPoi(poi)
}

async function handleToggleHotelHub() {
  await store.toggleHotelHubOnMap()
  if (store.showHotelHubOnMap) {
    leftTab.value = 'islands'
    leftPanelOpen.value = true
  }
}

async function handleSelectHotelAnchor(hotel: HotelCandidate) {
  const targetDay = store.days > 1 ? selectedHotelDay.value : 0
  const status = await store.setHotelAsAnchor(hotel, targetDay)
  const scopeLabel = targetDay > 0 ? `第 ${targetDay} 晚入住（次日自动衔接出发）` : '全程每日起终点'
  if (status === 'set') {
    hotelAnchorFeedback.value = `已将「${hotel.name}」设为${scopeLabel}，路线与交通费已重算`
    focusOnPoi({
      id: hotel.id,
      name: hotel.name,
      city: store.city || store.compiled?.city || '',
      district: hotel.district,
      address: hotel.address,
      location: hotel.location,
      category: 'business',
      indoor: true,
      openTime: '00:00',
      closeTime: '23:59',
      durationMin: 15,
      tags: [],
    })
  } else {
    hotelAnchorFeedback.value = targetDay > 0
      ? `已取消第 ${targetDay} 晚的住店锚点`
      : `已取消「${hotel.name}」的全程住店锚点`
  }
}

async function handleApplyCustomHotel(queryOverride?: string) {
  const query = (queryOverride ?? customHotelInput.value).trim()
  if (!query || store.anchorResolving) return
  const targetDay = store.days > 1 ? selectedHotelDay.value : 0
  const poi = await store.setCustomHotelByQuery(query, targetDay)
  if (poi) {
    customHotelInput.value = ''
    const scopeLabel = targetDay > 0 ? `第 ${targetDay} 晚入住（次日自动衔接）` : '全程住店'
    hotelAnchorFeedback.value = `已将「${poi.name}」设为${scopeLabel}，路线已重算`
    focusOnPoi(poi)
  }
}

async function handleSelectCustomHotelSuggestion(item: PoiSuggestion) {
  const targetDay = store.days > 1 ? selectedHotelDay.value : 0
  const poi = await store.setCustomHotelPoi({
    id: item.id,
    name: item.name,
    city: store.city || store.compiled?.city || '上海',
    district: item.district,
    address: item.address,
    location: item.location,
    category: 'business',
    indoor: true,
    openTime: '00:00',
    closeTime: '23:59',
    durationMin: 15,
    tags: ['住店锚点'],
  }, targetDay)
  const scopeLabel = targetDay > 0 ? `第 ${targetDay} 晚入住（次日自动衔接）` : '全程住店'
  hotelAnchorFeedback.value = `已将「${poi.name}」设为${scopeLabel}，路线已重算`
  focusOnPoi(poi)
}

function isHotelAssignedToTarget(hotelId: string): boolean {
  if (store.days > 1 && selectedHotelDay.value > 0) {
    return store.dayHotels[selectedHotelDay.value]?.id === hotelId
  }
  return store.activeHotelAnchorId === hotelId
}

const assignedDayHotelEntries = computed(() =>
  Object.entries(store.dayHotels)
    .map(([k, poi]) => ({ day: Number(k), poi }))
    .sort((a, b) => a.day - b.day),
)

async function handleUseSuggestedPrompt() {
  if (!store.clarifyResult?.suggestedPrompt) return
  store.rawInputText = store.clarifyResult.suggestedPrompt
  store.dismissClarify()
}

const compiledMetrics = computed(() => store.compiled?.compiledMetrics)
const diagnosticCount = computed(() => store.retainedOutliers.length + store.parkedIslands.length)
const totalExtraOutlierMin = computed(() =>
  store.retainedOutliers.reduce((s, item) => s + item.extraRoundTripMin, 0),
)

const savedTravelLabel = computed(() => {
  const min = store.compiled?.savedTravelMin ?? 0
  if (min >= 60) {
    return `少走 ${(min / 60).toFixed(1)} 小时弯路`
  }
  return `少走 ${min} 分钟弯路`
})

const currentTransportCostYuan = computed(() => {
  if (!store.compiled) return 0
  if (store.compareMode === 'spiderweb') {
    return store.compiled.rawMetrics.totalTransportCostYuan ?? 0
  }
  if (store.days > 1 && store.activeDayIndex > 0 && store.currentDayPlan) {
    return store.currentDayPlan.metrics.totalTransportCostYuan ?? 0
  }
  return store.compiled.compiledMetrics.totalTransportCostYuan ?? 0
})

const savedTransportCostYuan = computed(() => store.compiled?.savedTransportCostYuan ?? 0)

function formatHistoryTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 60) return '刚刚'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前`
  const d = new Date(ts)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

function handleToggleHistoryRecord(recordId: string) {
  if (store.activeHistoryId === recordId) {
    stopRoutePreview()
    spotlightOpen.value = false
    store.exitActiveItinerary()
    feedExpanded.value = true
    return
  }
  store.restoreFromHistory(recordId)
}
</script>

<template>
  <div class="relative h-screen w-screen overflow-hidden bg-[#F4F3EF] text-stone-900">
    <!-- 全屏浅色旅行杂志风高德地图画布 -->
    <div ref="mapContainerRef" class="absolute inset-0 z-0 h-full w-full" />

    <!-- 中央顶部极简路线切换胶囊（仅编译后呈现，克制留白） -->
    <div
      v-if="store.compiled"
      class="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 z-20 hidden lg:flex items-center"
    >
      <div class="pointer-events-auto glass-pill rounded-full px-2 py-1.5 flex items-center gap-2">
        <!-- 优化前后对比 -->
        <div class="flex items-center bg-stone-100 p-0.5 rounded-full">
          <button
            type="button"
            class="px-3 py-1 rounded-full text-xs font-medium transition-all cursor-pointer"
            :class="store.compareMode === 'spiderweb'
              ? 'bg-white text-rose-600 shadow-sm'
              : 'text-stone-500 hover:text-stone-800'"
            @click="store.compareMode = 'spiderweb'"
          >
            优化前
          </button>
          <button
            type="button"
            class="px-3 py-1 rounded-full text-xs font-medium transition-all cursor-pointer"
            :class="store.compareMode === 'compiled'
              ? 'bg-stone-900 text-white shadow-sm'
              : 'text-stone-500 hover:text-stone-800'"
            @click="store.compareMode = 'compiled'"
          >
            优化后
          </button>
        </div>

        <!-- 多日视角切换 -->
        <div
          v-if="store.dayPlans.length > 1 && store.compareMode === 'compiled'"
          class="flex items-center gap-0.5 bg-stone-100 p-0.5 rounded-full"
        >
          <button
            type="button"
            class="px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer transition-all"
            :class="store.activeDayIndex === 0
              ? 'bg-white text-stone-900 shadow-sm'
              : 'text-stone-500 hover:text-stone-800'"
            @click="store.activeDayIndex = 0"
          >
            全部{{ store.dayPlans.length }}天
          </button>
          <button
            v-for="dp in store.dayPlans"
            :key="dp.dayIndex"
            type="button"
            class="px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer transition-all inline-flex items-center gap-1"
            :class="store.activeDayIndex === dp.dayIndex
              ? 'bg-white text-stone-900 shadow-sm'
              : 'text-stone-500 hover:text-stone-800'"
            @click="store.activeDayIndex = dp.dayIndex; store.activeNodeIndex = 0"
          >
            <span class="w-1.5 h-1.5 rounded-full" :style="{ backgroundColor: dp.themeColor }" />
            D{{ dp.dayIndex }}
          </button>
        </div>

        <!-- 实景预览快捷入口 -->
        <button
          v-if="store.compareMode === 'compiled' && activeSpotlightNode"
          type="button"
          class="px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer transition-all inline-flex items-center gap-1"
          :class="previewPlaying
            ? 'bg-orange-600 text-white shadow-sm'
            : spotlightOpen
              ? 'bg-stone-900 text-white shadow-sm'
              : 'bg-stone-100 text-stone-700 hover:bg-stone-200/80'"
          :title="spotlightOpen ? '收起地点实景卡片' : '打开地点实景与口碑卡片'"
          @click="spotlightOpen = !spotlightOpen; if (!spotlightOpen) stopRoutePreview()"
        >
          <span :class="previewPlaying ? 'i-lucide-pause' : 'i-lucide-images'" class="text-xs" />
          <span>{{ previewPlaying ? '预览中' : '实景口碑' }}</span>
        </button>

        <!-- 最优住店热区快捷开关 -->
        <button
          v-if="store.compareMode === 'compiled'"
          type="button"
          class="px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer transition-all inline-flex items-center gap-1"
          :class="store.showHotelHubOnMap
            ? 'bg-indigo-600 text-white shadow-sm'
            : 'bg-stone-100 text-stone-700 hover:bg-stone-200/80'"
          :disabled="store.hotelHubLoading"
          title="基于全部点位空间重心反推最优住店商圈与高分酒店"
          @click="handleToggleHotelHub()"
        >
          <span class="i-lucide-bed-double text-xs" />
          <span>{{ store.hotelHubLoading ? '算热区...' : '住店热区' }}</span>
        </button>

        <!-- 人话收益摘要（耗时 + 交通费用） -->
        <div
          v-if="compiledMetrics"
          class="hidden xl:flex items-center gap-2 pl-1 pr-2.5 text-xs"
        >
          <span class="hidden 2xl:inline-flex items-center gap-1 text-emerald-700 font-semibold">
            <span class="i-lucide-trending-down text-xs" />
            {{ savedTravelLabel }}
          </span>
          <span
            class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium"
            :class="store.compareMode === 'spiderweb'
              ? 'bg-rose-50 border border-rose-200 text-rose-700'
              : 'bg-stone-100 text-stone-700'"
            :title="store.compareMode === 'spiderweb'
              ? '原始乱序路线的预估交通费用'
              : (savedTransportCostYuan > 0 ? `比原始乱序路线少花约 ¥${savedTransportCostYuan} 交通费` : '当前路线预估交通费用（含高德打车与地铁票价）')"
          >
            <span class="i-lucide-wallet text-[11px] opacity-75" />
            <span>{{ currentTransportCostYuan > 0 ? `交通约 ¥${currentTransportCostYuan}` : '步行 ¥0' }}</span>
            <span
              v-if="store.compareMode === 'compiled' && savedTransportCostYuan > 0"
              class="text-emerald-700 font-semibold"
            >
              · 省¥{{ savedTransportCostYuan }}
            </span>
          </span>
          <span
            v-if="compiledMetrics.closedConflicts > 0"
            class="px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-medium"
          >
            {{ compiledMetrics.closedConflicts }} 处闭馆冲突
          </span>
        </div>
      </div>
    </div>

    <!-- 右上角轻量浮岛：突发模拟微胶囊 + 手机伴游入口 -->
    <div class="pointer-events-none absolute top-4 right-4 z-20 flex items-start gap-2">
      <div v-if="store.compiled" class="pointer-events-auto hidden md:block">
        <ChaosControls />
      </div>
      <button
        type="button"
        class="pointer-events-auto glass-pill rounded-full px-3.5 py-2 text-xs font-medium text-stone-800 hover:bg-white inline-flex items-center gap-1.5 cursor-pointer transition-all"
        @click="store.deviceView = store.deviceView === 'mobile' ? 'desktop' : 'mobile'"
      >
        <span class="i-lucide-smartphone text-sm text-stone-600" />
        <span>伴游副驾</span>
      </button>
    </div>

    <!-- 右侧地点实景与口碑视窗（高德风图片画廊 + 大家都在说 + 沿路线预览） -->
    <div
      v-if="store.compiled && store.compareMode === 'compiled' && spotlightOpen && activeSpotlightNode && !store.isStreaming"
      class="pointer-events-none absolute top-16 right-4 z-20 hidden lg:block"
    >
      <div class="pointer-events-auto">
        <PoiSpotlightCard
          :node="activeSpotlightNode"
          :node-index="store.activeNodeIndex"
          :total-nodes="store.activeDayNodes.length"
          :day-index="store.effectiveTimelineDayIndex"
          :preview-playing="previewPlaying"
          :compact-height="store.retainedOutliers.length > 0 && !store.isStreaming"
          @close="spotlightOpen = false; stopRoutePreview()"
          @prev="stopRoutePreview(); goToStop(store.activeNodeIndex - 1)"
          @next="stopRoutePreview(); goToStop(store.activeNodeIndex + 1)"
          @toggle-preview="toggleRoutePreview()"
        />
      </div>
    </div>

    <!-- 解析进度与结果浮卡（支持 📌 固定保留或随时重开） -->
    <div
      v-if="store.compileHudOpen && store.compileLogs.length > 0"
      class="pointer-events-none absolute top-18 left-1/2 -translate-x-1/2 z-30 w-[min(460px,calc(100vw-26rem))]"
    >
      <div class="pointer-events-auto glass-panel rounded-2xl p-3.5 space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <span
              class="w-2 h-2 rounded-full shrink-0"
              :class="store.isStreaming ? 'bg-blue-600 animate-ping' : 'bg-emerald-600'"
            />
            <span class="text-xs font-semibold text-stone-800 truncate">
              {{ store.compileStageMessage || '正在规划空间动线...' }}
            </span>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <span class="text-xs font-mono font-semibold text-stone-600">
              {{ store.compileProgress }}%
            </span>
            <button
              type="button"
              class="px-2 py-0.5 rounded-full text-[10px] border cursor-pointer inline-flex items-center gap-1 transition-colors"
              :class="store.pinCompileHud
                ? 'bg-stone-900 border-stone-900 text-white'
                : 'bg-stone-100 border-stone-200 text-stone-600 hover:text-stone-900'"
              :title="store.pinCompileHud ? '已固定保留解析结果（点击取消固定）' : '固定保留解析进度与结果，完成后不自动收起'"
              @click="store.togglePinCompileHud()"
            >
              <span class="i-lucide-pin text-[10px]" />
              {{ store.pinCompileHud ? '已固定' : '保留' }}
            </button>
            <button
              v-if="!store.isStreaming"
              type="button"
              class="w-5 h-5 rounded-full bg-stone-100 hover:bg-stone-200 text-stone-500 hover:text-stone-900 text-[10px] flex items-center justify-center cursor-pointer"
              title="收起进度卡"
              @click="store.closeCompileHud()"
            >
              ✕
            </button>
          </div>
        </div>

        <div class="h-1.5 w-full rounded-full bg-stone-100 overflow-hidden">
          <div
            class="h-full rounded-full bg-stone-900 transition-all duration-300"
            :style="{ width: `${store.compileProgress}%` }"
          />
        </div>

        <div class="rounded-xl bg-stone-50 border border-stone-200/70 px-2.5 py-2 max-h-32 overflow-y-auto space-y-1 font-mono text-[10px]">
          <div
            v-for="entry in store.compileLogs"
            :key="entry.id"
            :class="entry.tone === 'ok' ? 'text-emerald-700' : entry.tone === 'warn' ? 'text-amber-700' : 'text-stone-600'"
          >
            {{ entry.text }}
          </div>
        </div>
      </div>
    </div>

    <!-- 左侧一体化旅行编辑部浮岛（品牌 + 规划 + 诊断 + 历史，彻底告别两块碰撞的盒子） -->
    <aside
      class="absolute top-4 left-4 z-20 flex flex-col transition-all duration-200"
      :class="leftPanelOpen ? 'w-[356px]' : 'w-auto'"
    >
      <!-- 折叠态：Apple Maps 风格悬浮搜索胶囊 -->
      <button
        v-if="!leftPanelOpen"
        type="button"
        class="glass-pill rounded-full px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-stone-800 hover:bg-white cursor-pointer transition-all group"
        title="展开时空漫游规划台"
        @click="leftPanelOpen = true"
      >
        <span class="w-6 h-6 rounded-full bg-stone-900 text-white flex items-center justify-center shrink-0">
          <span class="i-lucide-compass text-xs" />
        </span>
        <span class="font-semibold">
          {{ store.compiled ? `${store.city} · ${store.days}天 · ${store.compiled.nodes.length}站` : '时空漫游 · 展开规划' }}
        </span>
        <span
          v-if="diagnosticCount > 0"
          class="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800"
        >
          {{ diagnosticCount }}
        </span>
        <span class="i-lucide-chevron-right text-stone-400 group-hover:translate-x-0.5 transition-transform" />
      </button>

      <!-- 展开态：自适应内容高度的洁白磨砂编辑部浮岛 -->
      <div
        v-else
        class="glass-panel rounded-3xl flex flex-col overflow-hidden"
        :class="store.compiled
          ? (store.retainedOutliers.length > 0 && !store.isStreaming ? 'max-h-[calc(100vh-17.5rem)]' : 'max-h-[calc(100vh-14.5rem)]')
          : 'max-h-[calc(100vh-2rem)]'"
      >
        <!-- 顶部：极简品牌 + 状态 + 收起按钮 -->
        <div class="px-4 pt-3.5 pb-2.5 flex items-center justify-between gap-2 shrink-0">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-8 h-8 rounded-2xl bg-stone-900 text-white flex items-center justify-center shrink-0 shadow-sm">
              <span class="i-lucide-compass text-base" />
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-1.5">
                <h1 class="text-sm font-bold tracking-tight text-stone-900 truncate">时空漫游</h1>
                <span
                  v-if="store.city"
                  class="text-[10px] px-1.5 py-0.5 rounded-full bg-stone-100 text-stone-700 font-medium shrink-0"
                >
                  {{ store.city }} · {{ store.days }}天
                </span>
              </div>
              <div class="text-[10px] text-stone-400 truncate">
                物理时空行程编译器
              </div>
            </div>
          </div>

          <div class="flex items-center gap-1.5 shrink-0">
            <button
              v-if="store.compileLogs.length > 0"
              type="button"
              class="h-7 px-2.5 rounded-full flex items-center gap-1 text-[11px] font-medium cursor-pointer transition-colors"
              :class="store.compileHudOpen
                ? 'bg-stone-900 text-white'
                : 'bg-stone-100 hover:bg-stone-200/80 text-stone-600 hover:text-stone-900'"
              :title="store.compileHudOpen ? '收起编译日志' : '查看本次编译日志'"
              @click="store.compileHudOpen ? store.closeCompileHud() : store.openCompileHud()"
            >
              <span class="i-lucide-scroll-text text-xs" />
              <span>日志</span>
            </button>
            <button
              type="button"
              class="h-7 px-2.5 rounded-full bg-stone-100 hover:bg-stone-200/80 text-stone-600 hover:text-stone-900 flex items-center gap-1 text-[11px] font-medium cursor-pointer transition-colors"
              title="收起规划台，浏览全屏地图"
              @click="leftPanelOpen = false"
            >
              <span class="i-lucide-panel-left-close text-xs" />
              <span>收起</span>
            </button>
          </div>
        </div>

        <!-- 分段 Tab 导航 -->
        <div class="px-4 pb-2.5 border-b border-stone-200/70 shrink-0">
          <div class="grid grid-cols-3 bg-stone-100/90 p-0.5 rounded-xl gap-0.5">
            <button
              type="button"
              class="py-1.5 rounded-[10px] text-xs font-medium transition-all cursor-pointer"
              :class="leftTab === 'feed'
                ? 'bg-white text-stone-900 shadow-sm'
                : 'text-stone-500 hover:text-stone-800'"
              @click="leftTab = 'feed'"
            >
              规划
            </button>
            <button
              type="button"
              class="py-1.5 rounded-[10px] text-xs font-medium transition-all cursor-pointer inline-flex items-center justify-center gap-1"
              :class="leftTab === 'islands'
                ? 'bg-white text-stone-900 shadow-sm'
                : 'text-stone-500 hover:text-stone-800'"
              @click="leftTab = 'islands'"
            >
              <span>诊断</span>
              <span
                v-if="diagnosticCount > 0"
                class="px-1.5 py-0.2 rounded-full text-[9px] font-bold"
                :class="store.retainedOutliers.length > 0 ? 'bg-amber-500 text-white' : 'bg-stone-300 text-stone-700'"
              >
                {{ diagnosticCount }}
              </span>
            </button>
            <button
              type="button"
              class="py-1.5 rounded-[10px] text-xs font-medium transition-all cursor-pointer inline-flex items-center justify-center gap-1"
              :class="leftTab === 'history'
                ? 'bg-white text-stone-900 shadow-sm'
                : 'text-stone-500 hover:text-stone-800'"
              @click="leftTab = 'history'"
            >
              <span>历史</span>
              <span
                v-if="store.historyRecords.length > 0"
                class="px-1.5 py-0.2 rounded-full text-[9px] font-mono bg-stone-200/90 text-stone-600"
              >
                {{ store.historyRecords.length }}
              </span>
            </button>
          </div>
        </div>

        <!-- Tab 1: 规划与微调工作区 -->
        <div v-if="leftTab === 'feed'" class="p-3.5 overflow-y-auto overflow-x-hidden space-y-2.5">
          <!-- 模块 1：AI 意图澄清卡 -->
          <div
            v-if="store.clarifyResult"
            class="rounded-2xl bg-stone-50 border border-stone-200 p-3.5 space-y-2.5"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="space-y-0.5">
                <div class="flex items-center gap-1.5 text-xs font-bold text-stone-900">
                  <span class="i-lucide-wand-sparkles text-blue-600" />
                  <span>定制你的「{{ store.clarifyResult.city }}」行程</span>
                </div>
                <p class="text-[11px] text-stone-500 leading-relaxed">
                  {{ store.clarifyResult.reason }}
                </p>
              </div>
              <button
                type="button"
                class="w-6 h-6 rounded-full bg-white hover:bg-stone-200/70 border border-stone-200 text-stone-500 hover:text-stone-900 text-xs flex items-center justify-center shrink-0 cursor-pointer"
                @click="store.dismissClarify()"
              >
                ✕
              </button>
            </div>

            <!-- 天数（仅未明确指定或点击修改时展开 1~7 天） & 节奏 -->
            <div class="space-y-2">
              <div
                v-if="store.clarifyResult.daysExplicit && !editingClarifyDays"
                class="flex items-center justify-between px-3 py-1.5 rounded-xl bg-blue-50/80 border border-blue-200/80 text-[11px]"
              >
                <span class="text-blue-900">
                  已锁定：<strong>{{ store.clarifyResult.city }} · {{ clarifyDays }}天</strong>
                </span>
                <button
                  type="button"
                  class="text-blue-600 hover:underline text-[10px] font-medium cursor-pointer"
                  @click="editingClarifyDays = true"
                >
                  修改天数
                </button>
              </div>

              <div v-else class="space-y-1">
                <div class="text-[10px] font-medium text-stone-500">行程天数（1~7天）</div>
                <div class="flex items-center gap-1 flex-wrap">
                  <button
                    v-for="d in [1, 2, 3, 4, 5, 6, 7]"
                    :key="d"
                    type="button"
                    class="px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer transition-all"
                    :class="clarifyDays === d
                      ? 'bg-stone-900 border-stone-900 text-white'
                      : 'bg-white border-stone-200 text-stone-600 hover:border-stone-400'"
                    @click="clarifyDays = d"
                  >
                    {{ d }}天
                  </button>
                </div>
              </div>

              <div class="space-y-1">
                <div class="text-[10px] font-medium text-stone-500">游玩节奏</div>
                <div class="flex items-center gap-1 flex-wrap">
                  <button
                    v-for="p in [{ label: '⚡ 紧凑打卡', val: 20 }, { label: '⚖ 均衡', val: 50 }, { label: '☕ 松弛慢游', val: 80 }]"
                    :key="p.val"
                    type="button"
                    class="px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer transition-all"
                    :class="Math.abs(clarifyPace - p.val) <= 15
                      ? 'bg-emerald-600 border-emerald-600 text-white'
                      : 'bg-white border-stone-200 text-stone-600 hover:border-stone-400'"
                    @click="clarifyPace = p.val"
                  >
                    {{ p.label }}
                  </button>
                </div>
              </div>
            </div>

            <!-- 城市定制锚点 / 同行 / 偏好芯片 -->
            <div
              v-for="group in store.clarifyResult.groups"
              :key="group.id"
              class="space-y-1"
            >
              <div class="text-[10px] font-medium text-stone-500">{{ group.title }}</div>
              <div class="flex flex-wrap gap-1.5">
                <button
                  v-for="opt in group.options"
                  :key="opt.id"
                  type="button"
                  class="px-2.5 py-1 rounded-full text-[11px] border cursor-pointer transition-all text-left"
                  :class="(
                    group.id === 'anchors'
                      ? clarifyAnchors.includes(opt.poiName || opt.label)
                      : group.id === 'companion'
                        ? clarifyCompanion === opt.label
                        : clarifyPreferences.includes(opt.label)
                  )
                    ? 'bg-blue-600 border-blue-600 text-white font-medium'
                    : 'bg-white border-stone-200 text-stone-700 hover:border-stone-400'"
                  @click="toggleClarifyOption(group.id, group.id === 'anchors' ? (opt.poiName || opt.label) : opt.label)"
                >
                  <span>{{ opt.label }}</span>
                  <span
                    v-if="opt.hint"
                    class="text-[9px] ml-1 opacity-75"
                  >
                    {{ opt.hint }}
                  </span>
                </button>
              </div>
            </div>

            <!-- 补充 / 纠正 AI 自由输入框 -->
            <div class="space-y-1">
              <div class="text-[10px] font-medium text-stone-500">有其他想法或想纠正 AI？（可选）</div>
              <input
                v-model="clarifyExtraNote"
                type="text"
                placeholder="例如：住解放碑附近、带娃少爬坡、想去武隆..."
                class="w-full rounded-xl bg-white border border-stone-200 focus:border-stone-900 focus:outline-none px-3 py-2 text-[11px] text-stone-900 placeholder-stone-400 transition-all"
                @keydown.enter.prevent="handleConfirmClarify"
              >
            </div>

            <div class="flex flex-col gap-1.5 pt-0.5">
              <button
                type="button"
                class="btn-primary w-full py-2.5 rounded-xl text-xs inline-flex items-center justify-center gap-1.5"
                :disabled="store.loading"
                @click="handleConfirmClarify"
              >
                <span class="i-lucide-route text-sm" />
                生成我的 {{ clarifyDays }} 天动线
              </button>
              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  class="btn-ghost flex-1 py-1.5 rounded-xl text-[11px]"
                  :disabled="store.loading"
                  @click="handleCompileFromInput()"
                >
                  跳过，直接生成
                </button>
                <button
                  type="button"
                  class="btn-ghost flex-1 py-1.5 rounded-xl text-[11px] text-blue-700"
                  @click="handleUseSuggestedPrompt"
                >
                  填入 AI 帮写文案
                </button>
              </div>
            </div>
          </div>

          <!-- 模块 2：自由投喂区（编译后自动折成清爽单行摘要） -->
          <div class="rounded-2xl bg-stone-50/90 border border-stone-200/80 overflow-hidden">
            <button
              type="button"
              class="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-stone-100/70 cursor-pointer transition-colors"
              @click="feedExpanded = !feedExpanded"
            >
              <div class="flex items-center gap-2 min-w-0">
                <span class="i-lucide-pen-line text-stone-700 text-xs shrink-0" />
                <span class="text-xs font-semibold text-stone-800 shrink-0">行程想法</span>
                <span
                  v-if="!feedExpanded && store.rawInputText"
                  class="text-[11px] text-stone-400 truncate"
                >
                  · {{ store.rawInputText.split('\n')[0] }}
                </span>
              </div>
              <span
                class="text-stone-400 text-xs shrink-0"
                :class="feedExpanded ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
              />
            </button>

            <div v-if="feedExpanded" class="px-3 pb-3 pt-0.5 space-y-2.5">
              <!-- 温暖纸感一体化输入框（支持 Ctrl/Cmd+V 直接粘贴图片 & 拖入截图） -->
              <div
                class="rounded-2xl bg-white border transition-all overflow-hidden"
                :class="isDraggingImage
                  ? 'border-blue-500 ring-2 ring-blue-500/20 bg-blue-50/30'
                  : 'border-stone-200/90 focus-within:border-stone-900/40 focus-within:shadow-sm'"
                @dragover.prevent="isDraggingImage = true"
                @dragleave.prevent="isDraggingImage = false"
                @drop.prevent="handleDropImage"
              >
                <textarea
                  v-model="store.rawInputText"
                  rows="3"
                  placeholder="输入目的地、攻略，或直接粘贴截图..."
                  class="w-full block p-3 text-xs text-stone-900 placeholder-stone-400 resize-none leading-relaxed focus:outline-none"
                  @paste="handlePaste"
                />

                <div
                  v-if="uploadedImageUrl"
                  class="mx-2.5 mb-2 flex items-center justify-between gap-2 p-1.5 rounded-xl bg-stone-50 border border-stone-200/80"
                >
                  <div class="flex items-center gap-2 min-w-0">
                    <img
                      :src="uploadedImageUrl"
                      alt="已粘贴截图预览"
                      class="w-10 h-10 rounded-lg object-cover border border-stone-200 shrink-0 bg-white"
                    >
                    <div class="min-w-0">
                      <div class="text-[11px] font-medium text-stone-800 truncate">
                        {{ uploadedImageName }}
                      </div>
                      <div class="text-[10px] text-stone-400">
                        已就绪，点击「编译动线」即可识别图中地点
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    class="w-6 h-6 rounded-full hover:bg-stone-200/80 text-stone-400 hover:text-stone-800 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                    title="移除图片"
                    @click="clearUploadedImage"
                  >
                    ✕
                  </button>
                </div>

                <!-- 输入框内底栏 -->
                <div class="flex items-center justify-between gap-1 px-2.5 py-1.5 bg-stone-50/90 border-t border-stone-100">
                  <div class="flex items-center gap-1">
                    <button
                      type="button"
                      class="px-2.5 py-1 rounded-full bg-white hover:bg-stone-100 border border-stone-200/90 text-[10px] font-medium text-stone-700 inline-flex items-center gap-1 cursor-pointer transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                      :disabled="!hasTextInput || store.rewriting || store.loading"
                      :title="hasTextInput ? '基于当前输入扩写成完整行程需求' : '请先输入目的地或初步想法'"
                      @click="store.rewritePromptWithAI()"
                    >
                      <span class="i-lucide-sparkles text-[11px] text-amber-500" />
                      {{ store.rewriting ? '扩写中...' : 'AI 帮写' }}
                    </button>
                    <button
                      type="button"
                      class="px-2.5 py-1 rounded-full bg-white hover:bg-stone-100 border border-stone-200/90 text-[10px] font-medium text-stone-700 inline-flex items-center gap-1 cursor-pointer transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                      :disabled="!hasTextInput || store.clarifying || store.loading"
                      :title="hasTextInput ? '打开城市定制意图澄清卡，勾选锚点与偏好' : '请先输入目的地或初步想法'"
                      @click="store.requestClarify(store.rawInputText, true)"
                    >
                      <span class="i-lucide-sliders text-[11px] text-blue-600" />
                      {{ store.clarifying ? '澄清中...' : '帮我澄清' }}
                    </button>
                  </div>
                  <label class="px-2 py-1 rounded-full hover:bg-stone-200/60 text-[10px] text-stone-500 hover:text-stone-900 cursor-pointer inline-flex items-center gap-1 transition-colors">
                    <span class="i-lucide-image-plus text-xs" />
                    截图
                    <input
                      type="file"
                      accept="image/*"
                      class="hidden"
                      @change="handleImageUpload"
                    >
                  </label>
                </div>
              </div>

              <!-- 精简参数行（自定义编辑部风弹出选择器） + 曜石黑主按钮 -->
              <div class="flex items-center gap-1.5">
                <!-- 自定义天数选择 Popover -->
                <PopoverRoot v-model:open="daysPopoverOpen">
                  <PopoverTrigger as-child>
                    <button
                      type="button"
                      class="flex items-center gap-1 bg-white border border-stone-200 hover:border-stone-400 rounded-xl px-2.5 py-2 shrink-0 text-stone-800 font-mono text-xs font-medium cursor-pointer transition-colors"
                      title="选择行程天数"
                    >
                      <span>{{ store.days }}天</span>
                      <span class="i-lucide-chevron-down text-[11px] text-stone-400" />
                    </button>
                  </PopoverTrigger>
                  <PopoverPortal>
                    <PopoverContent
                      side="bottom"
                      align="start"
                      :side-offset="6"
                      class="z-50 rounded-2xl bg-white/96 backdrop-blur-xl border border-stone-900/10 shadow-[0_14px_38px_-10px_rgba(15,23,42,0.22)] p-2.5 w-[212px] space-y-2 focus:outline-none"
                    >
                      <div class="text-[10px] font-medium text-stone-400 px-0.5">行程天数</div>
                      <div class="grid grid-cols-4 gap-1">
                        <button
                          v-for="d in [1, 2, 3, 4, 5, 6, 7]"
                          :key="d"
                          type="button"
                          class="py-1.5 rounded-xl text-xs font-medium cursor-pointer transition-all"
                          :class="store.days === d
                            ? 'bg-stone-900 text-white shadow-sm'
                            : 'bg-stone-50 hover:bg-stone-100 text-stone-700'"
                          @click="selectDays(d)"
                        >
                          {{ d }}天
                        </button>
                      </div>
                    </PopoverContent>
                  </PopoverPortal>
                </PopoverRoot>

                <!-- 自定义出发时间 Popover（告别原生丑陋滚轮） -->
                <PopoverRoot v-model:open="timePopoverOpen">
                  <PopoverTrigger as-child>
                    <button
                      type="button"
                      class="flex items-center gap-1.5 bg-white border border-stone-200 hover:border-stone-400 rounded-xl px-2.5 py-2 shrink-0 text-stone-800 font-mono text-xs font-medium cursor-pointer transition-colors"
                      title="选择每日出发时间"
                    >
                      <span class="i-lucide-clock text-xs text-stone-400" />
                      <span>{{ store.startTime }}</span>
                    </button>
                  </PopoverTrigger>
                  <PopoverPortal>
                    <PopoverContent
                      side="bottom"
                      align="start"
                      :side-offset="6"
                      class="z-50 rounded-2xl bg-white/96 backdrop-blur-xl border border-stone-900/10 shadow-[0_16px_42px_-10px_rgba(15,23,42,0.24)] p-3 w-[248px] space-y-3 focus:outline-none"
                    >
                      <div class="flex items-center justify-between">
                        <span class="text-[11px] font-semibold text-stone-800">每日出发时间</span>
                        <span class="text-xs font-mono font-bold text-stone-900 bg-stone-100 px-2 py-0.5 rounded-full">
                          {{ store.startTime }}
                        </span>
                      </div>

                      <!-- 快捷出行时段 -->
                      <div class="grid grid-cols-2 gap-1.5">
                        <button
                          v-for="item in TIME_QUICK_PRESETS"
                          :key="item.value"
                          type="button"
                          class="px-2.5 py-1.5 rounded-xl text-[11px] border flex items-center justify-between cursor-pointer transition-all"
                          :class="store.startTime === item.value
                            ? 'bg-stone-900 border-stone-900 text-white font-medium'
                            : 'bg-stone-50 border-stone-200/80 hover:border-stone-400 text-stone-700'"
                          @click="selectStartTime(item.value, true)"
                        >
                          <span>{{ item.label }}</span>
                          <span class="font-mono text-[10px] opacity-80">{{ item.value }}</span>
                        </button>
                      </div>

                      <!-- 小时选择 -->
                      <div class="space-y-1">
                        <div class="text-[10px] font-medium text-stone-400">小时</div>
                        <div class="grid grid-cols-6 gap-1">
                          <button
                            v-for="hh in HOUR_OPTIONS"
                            :key="hh"
                            type="button"
                            class="py-1 rounded-lg font-mono text-[11px] cursor-pointer transition-all"
                            :class="currentHour === hh
                              ? 'bg-stone-900 text-white font-semibold'
                              : 'bg-stone-50 hover:bg-stone-100 text-stone-700'"
                            @click="selectHour(hh)"
                          >
                            {{ hh }}
                          </button>
                        </div>
                      </div>

                      <!-- 分钟选择 -->
                      <div class="space-y-1">
                        <div class="text-[10px] font-medium text-stone-400">分钟</div>
                        <div class="grid grid-cols-4 gap-1">
                          <button
                            v-for="mm in MINUTE_OPTIONS"
                            :key="mm"
                            type="button"
                            class="py-1 rounded-lg font-mono text-[11px] cursor-pointer transition-all"
                            :class="currentMinute === mm
                              ? 'bg-stone-900 text-white font-semibold'
                              : 'bg-stone-50 hover:bg-stone-100 text-stone-700'"
                            @click="selectMinute(mm)"
                          >
                            :{{ mm }}
                          </button>
                        </div>
                      </div>
                    </PopoverContent>
                  </PopoverPortal>
                </PopoverRoot>

                <button
                  type="button"
                  class="btn-primary flex-1 py-2.5 rounded-xl text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
                  :disabled="!canCompileInput || store.loading"
                  :title="canCompileInput ? '生成并优化空间动线' : '请先输入目的地或上传截图'"
                  @click="handleCompileFromInput()"
                >
                  <span class="i-lucide-route text-sm" />
                  {{ store.isStreaming ? `规划中 ${store.compileProgress}%` : '编译动线' }}
                </button>
              </div>

              <p v-if="store.errorMsg" class="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                {{ store.errorMsg }}
              </p>
            </div>
          </div>

          <!-- 模块 3：编译后对话纠错与微调 -->
          <div
            v-if="store.compiled"
            class="rounded-2xl bg-stone-50/90 border border-stone-200/80 overflow-hidden"
          >
            <button
              type="button"
              class="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-stone-100/70 cursor-pointer transition-colors"
              @click="refineExpanded = !refineExpanded"
            >
              <div class="flex items-center gap-1.5 text-xs font-semibold text-stone-800">
                <span class="i-lucide-message-circle text-blue-600 text-xs" />
                <span>对话微调</span>
                <span class="text-[10px] font-normal text-stone-400">({{ store.refineMessages.length }})</span>
              </div>
              <span
                class="text-stone-400 text-xs shrink-0"
                :class="refineExpanded ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
              />
            </button>

            <div v-if="refineExpanded" class="px-3 pb-3 pt-0.5 space-y-2">
              <div
                v-if="store.refineMessages.length > 0"
                class="space-y-1.5 max-h-36 overflow-y-auto pr-0.5"
              >
                <div
                  v-for="msg in store.refineMessages"
                  :key="msg.id"
                  class="rounded-2xl px-3 py-2 text-[11px] leading-relaxed"
                  :class="msg.role === 'user'
                    ? 'bg-stone-900 text-white ml-6'
                    : 'bg-white border border-stone-200/80 text-stone-700 mr-1'"
                >
                  <p>{{ msg.text }}</p>
                  <div v-if="msg.changes?.length" class="flex flex-wrap gap-1 mt-1.5">
                    <span
                      v-for="(c, i) in msg.changes"
                      :key="i"
                      class="px-2 py-0.5 rounded-full bg-stone-100 text-[10px] text-stone-600"
                    >
                      {{ c }}
                    </span>
                  </div>
                </div>
              </div>

              <div class="flex items-center gap-1 flex-wrap">
                <button
                  v-for="q in ['整体更轻松慢游', '多加地道美食', '避开商业街']"
                  :key="q"
                  type="button"
                  class="px-2.5 py-0.5 rounded-full bg-white hover:bg-stone-100 border border-stone-200 text-[10px] text-stone-600 cursor-pointer transition-colors"
                  :disabled="store.refining"
                  @click="handleSendRefine(q)"
                >
                  + {{ q }}
                </button>
              </div>

              <div class="flex items-center gap-1.5 rounded-xl bg-white border border-stone-200 focus-within:border-stone-900/40 p-1 transition-all">
                <input
                  v-model="refineInput"
                  type="text"
                  placeholder="想怎么改？如“去掉磁器口，换成江景茶馆”"
                  class="flex-1 px-2 py-1 text-[11px] text-stone-900 placeholder-stone-400 focus:outline-none min-w-0"
                  :disabled="store.refining"
                  @keydown.enter.prevent="handleSendRefine()"
                >
                <button
                  type="button"
                  class="btn-primary px-3 py-1.5 rounded-lg text-[11px] shrink-0 disabled:opacity-40"
                  :disabled="store.refining || !refineInput.trim()"
                  @click="handleSendRefine()"
                >
                  {{ store.refining ? '调整中' : '发送' }}
                </button>
              </div>
            </div>
          </div>

          <!-- 模块 3.5：起终点硬锚点（高铁站/机场/酒店，可选） -->
          <div
            v-if="store.compiled"
            class="rounded-2xl bg-stone-50/90 border border-stone-200/80 overflow-hidden"
          >
            <button
              type="button"
              class="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-stone-100/70 cursor-pointer transition-colors"
              @click="anchorsExpanded = !anchorsExpanded"
            >
              <div class="flex items-center gap-1.5 text-[11px] font-semibold text-stone-700 min-w-0">
                <span class="i-lucide-flag text-indigo-600 text-xs shrink-0" />
                <span>起终点锚点</span>
                <span
                  v-if="store.startAnchor || store.endAnchor"
                  class="px-1.5 py-0.2 rounded-full bg-indigo-100 text-indigo-800 text-[9px] font-medium truncate"
                >
                  {{ [store.startAnchor ? `起:${store.startAnchor.name}` : '', store.endAnchor ? `终:${store.endAnchor.name}` : ''].filter(Boolean).join(' · ') }}
                </span>
              </div>
              <span
                class="text-stone-400 text-xs shrink-0"
                :class="anchorsExpanded ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
              />
            </button>

            <div v-if="anchorsExpanded" class="px-3 pb-3 pt-0.5 space-y-2">
              <div class="space-y-1">
                <div class="flex items-center justify-between text-[10px] text-stone-500">
                  <span>起点锚点（高铁站/酒店）</span>
                  <button
                    v-if="store.startAnchor"
                    type="button"
                    class="text-rose-600 hover:underline cursor-pointer"
                    @click="store.clearAnchor('start')"
                  >
                    清除「{{ store.startAnchor.name }}」
                  </button>
                </div>
                <PoiSuggestInput
                  v-model="startAnchorInput"
                  :city="store.city || store.compiled?.city || ''"
                  kind="any"
                  :placeholder="store.startAnchor ? store.startAnchor.name : `如 ${store.city || '上海'}虹桥站`"
                  button-label="锁定"
                  :disabled="store.anchorResolving"
                  @select="(item) => handleSelectAnchorSuggestion('start', item)"
                  @submit="(q) => handleApplyAnchor('start', q)"
                />
              </div>

              <div class="space-y-1">
                <div class="flex items-center justify-between text-[10px] text-stone-500">
                  <span>终点锚点（机场/回酒店）</span>
                  <button
                    v-if="store.endAnchor"
                    type="button"
                    class="text-rose-600 hover:underline cursor-pointer"
                    @click="store.clearAnchor('end')"
                  >
                    清除「{{ store.endAnchor.name }}」
                  </button>
                </div>
                <PoiSuggestInput
                  v-model="endAnchorInput"
                  :city="store.city || store.compiled?.city || ''"
                  kind="any"
                  :placeholder="store.endAnchor ? store.endAnchor.name : `如 ${store.city || '上海'}浦东机场`"
                  button-label="锁定"
                  :disabled="store.anchorResolving"
                  @select="(item) => handleSelectAnchorSuggestion('end', item)"
                  @submit="(q) => handleApplyAnchor('end', q)"
                />
              </div>
            </div>
          </div>

          <!-- 模块 4：精选城市示例（紧凑胶囊 + 可展开） -->
          <div class="rounded-2xl bg-stone-50/90 border border-stone-200/80 overflow-hidden">
            <button
              type="button"
              class="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-stone-100/70 cursor-pointer transition-colors"
              @click="presetsExpanded = !presetsExpanded"
            >
              <div class="flex items-center gap-1.5 text-[11px] font-semibold text-stone-700">
                <span class="i-lucide-map-pin text-orange-600 text-xs" />
                <span>精选城市示范</span>
              </div>
              <span
                class="text-stone-400 text-xs shrink-0"
                :class="presetsExpanded ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
              />
            </button>

            <div v-if="!presetsExpanded" class="px-3 pb-3 pt-0.5 flex items-center gap-1.5 flex-wrap">
              <button
                v-for="preset in store.presets"
                :key="preset.id"
                type="button"
                class="px-2.5 py-1 rounded-full text-[11px] border cursor-pointer transition-all"
                :class="store.activePresetId === preset.id
                  ? 'bg-stone-900 border-stone-900 text-white font-medium'
                  : 'bg-white border-stone-200 hover:border-stone-400 text-stone-700'"
                @click="store.loadPreset(preset.id)"
              >
                {{ preset.city }} · {{ preset.days }}天
              </button>
            </div>

            <div v-else class="px-3 pb-3 pt-0.5 space-y-1.5">
              <button
                v-for="preset in store.presets"
                :key="preset.id"
                type="button"
                class="w-full text-left p-2.5 rounded-xl border transition-all cursor-pointer"
                :class="store.activePresetId === preset.id
                  ? 'bg-stone-900 text-white border-stone-900'
                  : 'bg-white border-stone-200 hover:border-stone-400 text-stone-900'"
                @click="store.loadPreset(preset.id)"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-semibold truncate">{{ preset.title }}</span>
                  <span
                    class="text-[10px] px-1.5 py-0.5 rounded-full shrink-0"
                    :class="store.activePresetId === preset.id ? 'bg-white/15 text-white' : 'bg-stone-100 text-stone-600'"
                  >
                    {{ preset.city }} · {{ preset.days }}天
                  </span>
                </div>
                <p
                  class="text-[10px] mt-0.5 line-clamp-1"
                  :class="store.activePresetId === preset.id ? 'text-stone-300' : 'text-stone-500'"
                >
                  {{ preset.subtitle }}
                </p>
              </button>
            </div>
          </div>
        </div>

        <!-- Tab 2: 空间诊断 & 备选池 -->
        <div v-else-if="leftTab === 'islands'" class="p-3.5 overflow-y-auto overflow-x-hidden space-y-3">
          <!-- 真实天气排日提示 -->
          <div
            v-if="store.compiled?.weatherSummary"
            class="rounded-2xl p-3 bg-sky-50 border border-sky-200/80 flex items-start gap-2 text-[11px] text-sky-950"
          >
            <span class="i-lucide-cloud-rain text-sky-600 text-sm shrink-0 mt-0.5" />
            <div class="space-y-0.5">
              <div class="font-semibold">真实天气已联动排日</div>
              <p class="text-[10px] text-sky-900/85 leading-relaxed">
                {{ store.compiled.weatherSummary }}
              </p>
            </div>
          </div>

          <!-- 最优住店热区反推卡片 -->
          <div
            v-if="store.compiled"
            class="rounded-2xl p-3 bg-indigo-50/75 border border-indigo-200/80 space-y-2"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5 text-xs font-bold text-indigo-950">
                <span class="i-lucide-bed-double text-indigo-600 text-sm" />
                <span>最优住店热区反推</span>
              </div>
              <button
                type="button"
                class="px-2.5 py-1 rounded-full text-[10px] font-medium cursor-pointer transition-colors"
                :class="store.showHotelHubOnMap
                  ? 'bg-indigo-600 text-white'
                  : 'bg-white border border-indigo-200 text-indigo-800 hover:bg-indigo-100/60'"
                :disabled="store.hotelHubLoading"
                @click="store.toggleHotelHubOnMap()"
              >
                {{ store.hotelHubLoading ? '计算中...' : (store.showHotelHubOnMap ? '隐藏地图热区' : '地图高亮热区') }}
              </button>
            </div>

            <template v-if="store.hotelHub">
              <p class="text-[11px] text-indigo-950/90 leading-relaxed">
                基于全部核心点位加权几何中位数，建议住 <strong>{{ store.hotelHub.district }}</strong> 一带：距各站平均仅 <strong>{{ store.hotelHub.avgCommuteMin }}m</strong>，{{ store.hotelHub.baselineLabel || '对比住外围' }}日均省约 <strong>{{ store.hotelHub.estimatedDailySavedMin }}m</strong> / <strong>¥{{ store.hotelHub.estimatedDailySavedYuan }}</strong>。
              </p>

              <!-- 多日行程支持按晚换酒店（次日自动继承昨晚酒店作为起点） -->
              <div v-if="store.days > 1" class="flex items-center gap-1 flex-wrap">
                <span class="text-[10px] text-indigo-900/75 mr-0.5">入住分配：</span>
                <button
                  type="button"
                  class="px-2 py-0.5 rounded-full text-[10px] font-medium cursor-pointer transition-colors"
                  :class="selectedHotelDay === 0
                    ? 'bg-indigo-600 text-white'
                    : 'bg-white border border-indigo-200 text-indigo-800 hover:bg-indigo-100/60'"
                  @click="selectedHotelDay = 0"
                >
                  全程同店
                </button>
                <button
                  v-for="d in store.days"
                  :key="d"
                  type="button"
                  class="px-2 py-0.5 rounded-full text-[10px] font-medium cursor-pointer transition-colors"
                  :class="selectedHotelDay === d
                    ? 'bg-indigo-600 text-white'
                    : store.dayHotels[d]
                      ? 'bg-emerald-100 border border-emerald-300 text-emerald-900'
                      : 'bg-white border border-indigo-200 text-indigo-800 hover:bg-indigo-100/60'"
                  @click="selectedHotelDay = d"
                >
                  D{{ d }}晚
                </button>
              </div>

              <!-- 已分配的按晚住店一览 -->
              <div
                v-if="assignedDayHotelEntries.length > 0"
                class="flex flex-wrap gap-1"
              >
                <span
                  v-for="item in assignedDayHotelEntries"
                  :key="item.day"
                  class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-indigo-200 text-[10px] text-indigo-950"
                >
                  <strong class="text-indigo-700">D{{ item.day }}晚</strong>
                  <span class="max-w-[110px] truncate">{{ item.poi.name }}</span>
                  <button
                    type="button"
                    class="text-stone-400 hover:text-rose-600 cursor-pointer"
                    title="移除该晚住店"
                    @click="store.clearDayHotel(item.day)"
                  >
                    ✕
                  </button>
                </span>
              </div>

              <p
                v-if="hotelAnchorFeedback"
                class="rounded-xl px-2.5 py-1.5 bg-emerald-50 border border-emerald-200/80 text-[10px] text-emerald-800 leading-snug"
              >
                ✓ {{ hotelAnchorFeedback }}
              </p>

              <div v-if="store.hotelHub.hotels.length > 0" class="space-y-1.5">
                <div
                  v-for="hotel in store.hotelHub.hotels"
                  :key="hotel.id"
                  class="rounded-xl p-2 border flex items-center justify-between gap-2 transition-colors"
                  :class="isHotelAssignedToTarget(hotel.id)
                    ? 'bg-indigo-100/80 border-indigo-300'
                    : 'bg-white/90 border-indigo-100'"
                >
                  <div class="min-w-0">
                    <div class="text-[11px] font-semibold text-stone-900 truncate">{{ hotel.name }}</div>
                    <div class="text-[10px] text-stone-500 flex items-center gap-1.5">
                      <span v-if="hotel.rating" class="text-amber-600 font-semibold">★{{ hotel.rating }}</span>
                      <span>距最优中心 {{ (hotel.distanceMeters / 1000).toFixed(1) }}km</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    class="px-2 py-1 rounded-full text-[10px] font-medium shrink-0 cursor-pointer transition-colors"
                    :class="isHotelAssignedToTarget(hotel.id)
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-indigo-600 hover:bg-indigo-700 text-white'"
                    :title="isHotelAssignedToTarget(hotel.id) ? '点击取消该住店锚点' : '将该酒店设为所选晚的入住酒店并重排'"
                    @click="handleSelectHotelAnchor(hotel)"
                  >
                    {{ isHotelAssignedToTarget(hotel.id)
                      ? (store.days > 1 && selectedHotelDay > 0 ? `✓ D${selectedHotelDay}晚 · 取消` : '✓ 全程住店 · 取消')
                      : (store.days > 1 && selectedHotelDay > 0 ? `住 D${selectedHotelDay} 晚` : '全程住这家') }}
                  </button>
                </div>
              </div>

              <!-- 自定义任意酒店名（支持高德实时输入联想匹配） -->
              <div class="pt-0.5">
                <PoiSuggestInput
                  v-model="customHotelInput"
                  :city="store.city || store.compiled?.city || ''"
                  kind="hotel"
                  :placeholder="store.days > 1 && selectedHotelDay > 0
                    ? `输入酒店名联想匹配，指定住 D${selectedHotelDay} 晚`
                    : '输入酒店名联想匹配（如 维也纳 / 全季）'"
                  button-label="指定"
                  :disabled="store.anchorResolving"
                  @select="handleSelectCustomHotelSuggestion"
                  @submit="handleApplyCustomHotel"
                />
              </div>
            </template>

            <p v-else class="text-[11px] text-indigo-900/75 leading-relaxed">
              还没订酒店？点击右上角按钮，基于你的全部打卡点反推通勤最短、最省打车费的住店商圈与高德高分酒店。
            </p>
          </div>

          <div v-if="store.dayPlans.length > 0" class="space-y-1.5">
            <div class="text-[11px] font-medium text-stone-500">
              {{ store.dayPlans.length > 1 ? '已划分的多日片区' : '已识别的顺路片区' }}
            </div>
            <div class="space-y-1.5">
              <button
                v-for="dp in store.dayPlans"
                :key="dp.dayIndex"
                type="button"
                class="w-full px-3 py-2 rounded-xl bg-stone-50 hover:bg-stone-100 border border-stone-200/80 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
                @click="store.activeDayIndex = dp.dayIndex"
              >
                <div class="flex items-center gap-2 min-w-0">
                  <span class="w-2.5 h-2.5 rounded-full shrink-0" :style="{ backgroundColor: dp.themeColor }" />
                  <span class="text-xs font-medium text-stone-800 truncate">{{ dp.title }}</span>
                </div>
                <span class="text-[10px] font-mono text-stone-500 shrink-0">
                  {{ dp.nodes.length }}站 · {{ dp.metrics.totalTravelMin }}m
                </span>
              </button>
            </div>
          </div>

          <div class="space-y-2">
            <div class="text-[11px] font-medium text-amber-800">
              远郊跨区提醒（保留在行程中，由你决定）
            </div>

            <div v-if="store.retainedOutliers.length > 0" class="space-y-2">
              <div
                v-for="island in store.retainedOutliers"
                :key="island.poi.id"
                class="rounded-2xl p-3 bg-amber-50/90 border border-amber-200 space-y-2"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-semibold text-amber-950">{{ island.poi.name }}</span>
                  <span class="text-[10px] px-2 py-0.5 rounded-full bg-amber-200/70 text-amber-900 font-mono font-medium">
                    往返+{{ island.extraRoundTripMin }}m
                  </span>
                </div>
                <p class="text-[11px] text-amber-900/80 leading-relaxed">
                  {{ island.reason }}
                </p>
                <div class="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    class="py-1.5 px-1.5 rounded-xl bg-stone-900 text-white text-[10px] font-medium cursor-pointer hover:bg-stone-800"
                    @click="store.splitOutliersToNewDay()"
                  >
                    拆新一天
                  </button>
                  <button
                    type="button"
                    class="py-1.5 px-1.5 rounded-xl bg-white border border-stone-200 text-stone-800 text-[10px] font-medium cursor-pointer hover:bg-stone-50"
                    @click="store.toggleMustVisit(island.poi.id)"
                  >
                    🔒 锁必去
                  </button>
                  <button
                    type="button"
                    class="py-1.5 px-1.5 rounded-xl bg-white border border-stone-200 text-stone-600 text-[10px] cursor-pointer hover:bg-stone-50"
                    @click="store.parkIsland(island.poi.id)"
                  >
                    暂存备选
                  </button>
                </div>
              </div>
            </div>

            <div v-else class="rounded-2xl p-3 bg-stone-50 border border-stone-200/70 text-[11px] text-stone-500">
              当前各日点位均处于顺路半径内，或已自动独立为远郊专线日。
            </div>
          </div>

          <div v-if="store.parkedIslands.length > 0" class="space-y-2 pt-2 border-t border-stone-200/70">
            <div class="text-[11px] font-medium text-stone-500">
              已暂存备选池（随时放回）
            </div>
            <div
              v-for="island in store.parkedIslands"
              :key="island.poi.id"
              class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-stone-50 border border-stone-200 text-[11px]"
            >
              <div class="min-w-0">
                <div class="text-stone-800 font-medium truncate">{{ island.poi.name }}</div>
                <div class="text-[10px] text-stone-400">距核心圈 {{ island.minTravelMinToCore }}m</div>
              </div>
              <button
                type="button"
                class="px-2.5 py-1 rounded-full bg-stone-900 text-white text-[10px] font-medium shrink-0 cursor-pointer"
                @click="store.unparkIsland(island.poi.id)"
              >
                放回行程
              </button>
            </div>
          </div>
        </div>

        <!-- Tab 3: 历史记录 -->
        <div v-else class="p-3.5 overflow-y-auto overflow-x-hidden space-y-2.5">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-medium text-stone-500">
              最近规划记录（本地保存）
            </span>
            <button
              v-if="store.historyRecords.length > 0"
              type="button"
              class="text-[10px] text-stone-400 hover:text-rose-600 cursor-pointer transition-colors"
              @click="store.clearHistory()"
            >
              清空全部
            </button>
          </div>

          <div v-if="store.historyRecords.length > 0" class="space-y-2">
            <div
              v-for="rec in store.historyRecords"
              :key="rec.id"
              class="rounded-2xl p-3 border transition-all cursor-pointer space-y-1.5 group"
              :class="store.activeHistoryId === rec.id
                ? 'bg-stone-900 text-white border-stone-900'
                : 'bg-stone-50 border-stone-200/80 hover:border-stone-400 text-stone-900'"
              @click="handleToggleHistoryRecord(rec.id)"
            >
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-1.5 min-w-0">
                  <span class="text-xs font-semibold truncate">
                    {{ rec.city }} · {{ rec.days }}天
                  </span>
                  <span
                    class="text-[10px] px-1.5 py-0.2 rounded-full font-mono shrink-0"
                    :class="store.activeHistoryId === rec.id ? 'bg-white/15 text-white' : 'bg-white border border-stone-200 text-stone-600'"
                  >
                    {{ rec.compiled.nodes.length }}站
                  </span>
                  <span
                    v-if="rec.compiled.savedTravelMin > 0"
                    class="text-[10px] px-1.5 py-0.2 rounded-full font-mono shrink-0"
                    :class="store.activeHistoryId === rec.id ? 'bg-emerald-500/25 text-emerald-200' : 'bg-emerald-50 text-emerald-700'"
                  >
                    省{{ rec.compiled.savedTravelMin }}m
                  </span>
                </div>
                <div class="flex items-center gap-1.5 shrink-0" @click.stop>
                  <span
                    class="text-[10px]"
                    :class="store.activeHistoryId === rec.id ? 'text-stone-400' : 'text-stone-400'"
                  >
                    {{ formatHistoryTime(rec.updatedAt) }}
                  </span>
                  <button
                    type="button"
                    class="w-5 h-5 rounded-full hover:bg-rose-500/15 text-stone-400 hover:text-rose-500 text-[10px] flex items-center justify-center cursor-pointer transition-colors"
                    title="删除此条记录"
                    @click="store.deleteHistoryRecord(rec.id)"
                  >
                    ✕
                  </button>
                </div>
              </div>

              <p
                class="text-[11px] line-clamp-2 leading-snug"
                :class="store.activeHistoryId === rec.id ? 'text-stone-300' : 'text-stone-500'"
              >
                {{ rec.rawInputText || rec.compiled.dayPlans.map(d => d.title).join(' / ') }}
              </p>

              <div
                class="flex items-center justify-between text-[10px]"
                :class="store.activeHistoryId === rec.id ? 'text-stone-400' : 'text-stone-400'"
              >
                <span>出发 {{ rec.startTime }} · 微调 {{ Math.max(0, rec.refineMessages.length - 1) }} 次</span>
                <button
                  v-if="store.activeHistoryId === rec.id"
                  type="button"
                  class="px-2 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-[10px] font-medium cursor-pointer transition-colors"
                  @click.stop="handleToggleHistoryRecord(rec.id)"
                >
                  取消查看
                </button>
                <span v-else class="text-stone-700 font-medium">
                  恢复查看 →
                </span>
              </div>
            </div>
          </div>

          <div v-else class="rounded-2xl p-5 bg-stone-50 border border-stone-200/70 text-center space-y-1 text-[11px] text-stone-500">
            <span class="i-lucide-history text-stone-400 text-lg block mx-auto" />
            <p class="text-stone-700 font-medium">暂无历史记录</p>
            <p class="text-[10px] text-stone-400">完成任意一次规划后，行程与微调记录都会自动保存在这里</p>
          </div>
        </div>
      </div>
    </aside>

    <!-- 未编译时的优雅引导胶囊 -->
    <div
      v-if="!store.compiled && !store.isStreaming"
      class="pointer-events-none absolute bottom-6 left-1/2 -translate-x-1/2 z-20"
    >
      <div class="glass-pill rounded-full px-5 py-2.5 text-xs text-stone-600 flex items-center gap-2">
        <span class="i-lucide-compass text-orange-600 text-sm shrink-0" />
        <span>输入一句出行想法（如「我想去重庆玩一周」），或挑选一个精选城市示范</span>
      </div>
    </div>

    <!-- 底部：轻柔远郊诊断提示 + 浅色旅行胶片时间轴 -->
    <footer v-if="store.compiled" class="absolute bottom-4 left-4 right-4 z-20 space-y-2">
      <div
        v-if="store.retainedOutliers.length > 0 && !store.isStreaming"
        class="glass-pill rounded-2xl px-4 py-2.5 bg-amber-50/95 border-amber-300/70 flex items-center justify-between gap-3 flex-wrap"
      >
        <div class="flex items-center gap-2 text-xs text-amber-950 min-w-0">
          <span class="i-lucide-map-pin-off text-amber-600 shrink-0 text-sm" />
          <span class="truncate">
            <strong>远郊提醒：</strong>保留了 {{ store.retainedOutliers.length }} 个较远地点（{{ store.retainedOutliers.map(i => i.poi.name).join('、') }}），同日往返约多耗 <span class="font-mono font-bold text-amber-800">{{ totalExtraOutlierMin }}m</span>
          </span>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            class="px-3 py-1.5 rounded-full bg-stone-900 hover:bg-stone-800 text-white text-[11px] font-medium cursor-pointer transition-colors"
            @click="store.splitOutliersToNewDay()"
          >
            拆分为 {{ store.days + 1 }} 天（推荐）
          </button>
          <button
            type="button"
            class="px-3 py-1.5 rounded-full bg-white hover:bg-stone-50 border border-amber-300/80 text-amber-950 text-[11px] font-medium cursor-pointer transition-colors"
            @click="store.lockAllRetainedOutliers()"
          >
            🔒 留在今日
          </button>
          <button
            type="button"
            class="px-3 py-1.5 rounded-full bg-white/75 hover:bg-white border border-stone-200 text-stone-600 text-[11px] cursor-pointer transition-colors"
            @click="store.parkAllRetainedOutliers()"
          >
            暂存备选（省 {{ totalExtraOutlierMin }}m）
          </button>
        </div>
      </div>

      <TimelineEditor @select-node="handleSelectNode" />
    </footer>

    <!-- 手机端「动态伴游副驾」预览 -->
    <MobileCopilot v-if="store.deviceView === 'mobile'" embedded-preview />
  </div>
</template>
