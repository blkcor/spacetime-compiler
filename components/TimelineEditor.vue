<script setup lang="ts">
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import type {
  CorridorPlaceCandidate,
  DayWeatherForecast,
  GoldenWindowTag,
  SeverityLevel,
  TimelineNode,
  TransportStrategy,
} from '~/shared/types/itinerary'

const store = useItineraryStore()
const emit = defineEmits<{
  (e: 'select-node', index: number): void
}>()

const dragFromIndex = ref<number | null>(null)
const dragOverIndex = ref<number | null>(null)

const timePopoverOpen = ref(false)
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
  if (closePopover) timePopoverOpen.value = false
  void store.setStartTime(nextTime)
}

function selectHour(hh: string) {
  selectStartTime(`${hh}:${currentMinute.value}`, false)
}

function selectMinute(mm: string) {
  selectStartTime(`${currentHour.value}:${mm}`, true)
}

const STRATEGY_OPTIONS: Array<{ value: TransportStrategy; label: string; title: string }> = [
  { value: 'budget', label: '省钱', title: '优先地铁与步行，压低交通费用' },
  { value: 'balanced', label: '均衡', title: '短途步行/地铁，跨区打车' },
  { value: 'comfort', label: '省力', title: '减少步行，优先高德打车直达' },
]

// 两站间顺路找吃喝 Popover 状态
const openCorridorIdx = ref<number | null>(null)
const corridorKind = ref<'food' | 'cafe'>('food')
const corridorLoading = ref(false)
const corridorCandidates = ref<CorridorPlaceCandidate[]>([])

async function loadCorridorPlaces(legIdx: number, kind: 'food' | 'cafe') {
  const fromNode = nodes.value[legIdx]
  const toNode = nodes.value[legIdx + 1]
  if (!fromNode || !toNode) return
  corridorKind.value = kind
  corridorLoading.value = true
  corridorCandidates.value = []
  try {
    const excludeIds = (store.compiled?.nodes ?? []).map(n => n.poi.id)
    const res = await $fetch<{ candidates: CorridorPlaceCandidate[] }>('/api/corridor-places', {
      method: 'POST',
      body: {
        from: fromNode.poi,
        to: toNode.poi,
        city: store.city || store.compiled?.city || fromNode.poi.city,
        kind,
        excludeIds,
      },
    })
    corridorCandidates.value = res.candidates ?? []
  } catch {
    corridorCandidates.value = []
  } finally {
    corridorLoading.value = false
  }
}

function handleCorridorOpenChange(legIdx: number, open: boolean) {
  if (open) {
    openCorridorIdx.value = legIdx
    void loadCorridorPlaces(legIdx, corridorKind.value)
  } else if (openCorridorIdx.value === legIdx) {
    openCorridorIdx.value = null
  }
}

async function handleInsertCorridorPlace(legIdx: number, candidate: CorridorPlaceCandidate) {
  if (!activeDay.value) return
  openCorridorIdx.value = null
  const { detourMeters: _d, extraMin: _e, ...poi } = candidate
  await store.insertCorridorPoi(activeDay.value.dayIndex, legIdx, poi)
}

function weatherBadgeText(w?: DayWeatherForecast): string {
  if (!w) return ''
  const icon = w.isRainy ? '🌧' : /云|阴/.test(w.dayWeather) ? '⛅' : '☀'
  return `${icon} ${w.dayTemp ? `${w.dayTemp}°` : w.dayWeather}`
}

function goldenWindowClass(kind: GoldenWindowTag['kind']): string {
  if (kind === 'sunset') return 'bg-orange-100/90 text-orange-800 border-orange-200'
  if (kind === 'night') return 'bg-indigo-100/90 text-indigo-800 border-indigo-200'
  if (kind === 'meal') return 'bg-amber-100/90 text-amber-800 border-amber-200'
  return 'bg-emerald-100/90 text-emerald-800 border-emerald-200'
}

function goldenWindowIcon(kind: GoldenWindowTag['kind']): string {
  if (kind === 'sunset') return '🌅'
  if (kind === 'night') return '🌙'
  if (kind === 'meal') return '🍜'
  return '☀'
}

const activeDay = computed(() => store.currentDayPlan)
const nodes = computed(() => store.activeDayNodes)
const activeDayTransportCost = computed(() =>
  nodes.value.reduce((sum, n) => sum + (n.legToNext?.costYuan ?? 0), 0),
)

function nodeWidthPx(node: TimelineNode): number {
  return Math.max(168, Math.min(320, Math.round(node.durationMin * 2.15)))
}

function legWidthPx(durationMin: number): number {
  return Math.max(62, Math.min(165, Math.round(durationMin * 2.4)))
}

function severityClasses(severity: SeverityLevel): string {
  if (severity === 'congested') {
    return 'bg-rose-50 border-rose-200 text-rose-700'
  }
  if (severity === 'moderate') {
    return 'bg-amber-50 border-amber-200 text-amber-800'
  }
  return 'bg-emerald-50 border-emerald-200 text-emerald-800'
}

function modeIcon(mode: string): string {
  if (mode === 'walk') return 'i-lucide-footprints'
  if (mode === 'transit') return 'i-lucide-tram-front'
  return 'i-lucide-car'
}

function modeLabel(mode: string): string {
  if (mode === 'walk') return '步行'
  if (mode === 'transit') return '地铁'
  return '打车'
}

function onDragStart(idx: number, e: DragEvent) {
  dragFromIndex.value = idx
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', String(idx))
  }
}

function onDragOver(idx: number) {
  if (dragFromIndex.value === null || dragFromIndex.value === idx) return
  dragOverIndex.value = idx
}

async function onDrop(targetIdx: number) {
  const fromIdx = dragFromIndex.value
  dragFromIndex.value = null
  dragOverIndex.value = null
  if (fromIdx === null || fromIdx === targetIdx || !activeDay.value) return

  const nextOrder = activeDay.value.nodes.map(n => n.poi)
  const [moved] = nextOrder.splice(fromIdx, 1)
  if (!moved) return
  nextOrder.splice(targetIdx, 0, moved)
  await store.reorderDayNodes(activeDay.value.dayIndex, nextOrder)
  store.activeNodeIndex = targetIdx
}

function onDragEnd() {
  dragFromIndex.value = null
  dragOverIndex.value = null
}

function adjustDuration(node: TimelineNode, delta: number) {
  store.updateNodeDuration(node.poi.id, node.durationMin + delta)
}
</script>

<template>
  <section class="glass-panel rounded-3xl px-4 py-3 flex flex-col gap-2.5">
    <!-- 轨道顶栏：多日标签（单行横向滚动防止推高底栏遮挡面板） + 极简图例 -->
    <div class="flex items-center justify-between gap-3">
      <div class="flex items-center gap-2 min-w-0 flex-1 overflow-x-auto pb-0.5">
        <div v-if="store.dayPlans.length > 1" class="flex items-center gap-1.5 flex-nowrap shrink-0">
          <button
            v-for="dp in store.dayPlans"
            :key="dp.dayIndex"
            type="button"
            class="px-3 py-1 rounded-full text-xs font-medium border cursor-pointer transition-all inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            :class="store.effectiveTimelineDayIndex === dp.dayIndex
              ? 'bg-stone-900 border-stone-900 text-white shadow-sm'
              : 'bg-stone-100/90 border-transparent text-stone-600 hover:bg-stone-200/70 hover:text-stone-900'"
            @click="store.activeDayIndex = dp.dayIndex; store.activeNodeIndex = 0"
          >
            <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: dp.themeColor }" />
            <span>{{ dp.title }}</span>
            <span
              v-if="dp.weather"
              class="text-[10px] px-1.5 py-0.2 rounded-full"
              :class="store.effectiveTimelineDayIndex === dp.dayIndex
                ? 'bg-white/15 text-white'
                : (dp.weather.isRainy ? 'bg-sky-100 text-sky-800' : 'bg-white text-stone-600')"
              :title="dp.weatherNote || `${dp.weather.date} ${dp.weather.dayWeather} ${dp.weather.nightTemp}~${dp.weather.dayTemp}°C`"
            >
              {{ weatherBadgeText(dp.weather) }}
            </span>
            <span class="text-[10px] font-mono opacity-75">{{ dp.nodes.length }}站</span>
          </button>
        </div>

        <div v-else class="flex items-center gap-2 flex-wrap">
          <span class="text-xs font-bold text-stone-900">
            {{ activeDay?.title || '今日行程轨道' }}
          </span>
          <span
            v-if="activeDay?.weather"
            class="px-2 py-0.5 rounded-full text-[10px] font-medium"
            :class="activeDay.weather.isRainy ? 'bg-sky-100 text-sky-800' : 'bg-amber-50 text-amber-800'"
            :title="`${activeDay.weather.date} ${activeDay.weather.dayWeather} ${activeDay.weather.nightTemp}~${activeDay.weather.dayTemp}°C`"
          >
            {{ weatherBadgeText(activeDay.weather) }} {{ activeDay.weather.dayWeather }}
          </span>
          <span class="text-[11px] text-stone-400">
            拖拽调序 · 调时长实时重算
          </span>
        </div>

        <span
          v-if="activeDay?.weatherNote"
          class="hidden xl:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-800 text-[10px] font-medium"
        >
          <span class="i-lucide-cloud-rain text-[11px]" />
          {{ activeDay.weatherNote }}
        </span>
      </div>

      <div class="flex items-center gap-2.5 text-[11px] text-stone-500 shrink-0">
        <!-- AI 建议出发时间（可一键微调并实时重算整条时间轴） -->
        <PopoverRoot v-model:open="timePopoverOpen">
          <PopoverTrigger as-child>
            <button
              type="button"
              class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[10px] font-medium cursor-pointer transition-all"
              :class="store.startTimeEditedByUser
                ? 'bg-white border-stone-300 text-stone-800 hover:border-stone-500'
                : 'bg-amber-50/90 border-amber-200 text-amber-900 hover:bg-amber-100/70'"
              :title="store.startTimeSuggestionReason"
            >
              <span :class="store.startTimeEditedByUser ? 'i-lucide-clock' : 'i-lucide-sparkles'" class="text-[11px]" />
              <span>{{ store.startTimeEditedByUser ? `${store.startTime} 出发` : `建议 ${store.startTime} 出发` }}</span>
              <span class="i-lucide-chevron-down text-[10px] opacity-65" />
            </button>
          </PopoverTrigger>
          <PopoverPortal>
            <PopoverContent
              side="top"
              align="end"
              :side-offset="8"
              class="z-50 rounded-2xl bg-white/96 backdrop-blur-xl border border-stone-900/10 shadow-[0_16px_42px_-10px_rgba(15,23,42,0.24)] p-3 w-[256px] space-y-2.5 focus:outline-none"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="text-[11px] font-semibold text-stone-800">每日出发时间</span>
                <span class="text-xs font-mono font-bold text-stone-900 bg-stone-100 px-2 py-0.5 rounded-full">
                  {{ store.startTime }}
                </span>
              </div>

              <p class="text-[10px] text-amber-900/90 bg-amber-50/90 border border-amber-200/70 rounded-xl px-2.5 py-1.5 leading-snug">
                {{ store.startTimeSuggestionReason }}
              </p>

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

        <!-- 省钱 / 均衡 / 省力 三策略切换 -->
        <div class="flex items-center bg-stone-100 p-0.5 rounded-full">
          <button
            v-for="opt in STRATEGY_OPTIONS"
            :key="opt.value"
            type="button"
            class="px-2 py-0.5 rounded-full text-[10px] font-medium cursor-pointer transition-all"
            :class="store.transportStrategy === opt.value
              ? 'bg-stone-900 text-white shadow-sm'
              : 'text-stone-600 hover:text-stone-900'"
            :title="opt.title"
            @click="store.setTransportStrategy(opt.value)"
          >
            {{ opt.label }}
          </button>
        </div>

        <span
          class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-stone-100 text-stone-700 font-medium"
          title="当日各段打车（高德估价）与地铁票价合计"
        >
          <span class="i-lucide-wallet text-[11px] text-stone-500" />
          <span>{{ activeDayTransportCost > 0 ? `今日交通约 ¥${activeDayTransportCost}` : '今日步行 ¥0' }}</span>
        </span>
        <span class="hidden md:inline-flex items-center gap-1">
          <span class="w-2 h-2 rounded-full bg-emerald-600" />顺路
        </span>
        <span class="hidden md:inline-flex items-center gap-1">
          <span class="w-2 h-2 rounded-full bg-amber-500" />中等
        </span>
        <span class="hidden md:inline-flex items-center gap-1">
          <span class="w-2 h-2 rounded-full bg-rose-600" />跨区
        </span>
        <button
          type="button"
          class="btn-ghost px-3 py-1 rounded-full text-[11px] font-medium inline-flex items-center gap-1"
          @click="store.compileCurrent(false)"
        >
          <span class="i-lucide-sparkles text-amber-600 text-xs" />
          重排最优
        </button>
      </div>
    </div>

    <!-- 日照光影时空带（晨光 → 正午 → 黄金日落 → 蓝调夜景） -->
    <div
      v-if="nodes.length > 0"
      class="flex items-center gap-2 text-[9px] text-stone-400 select-none"
    >
      <span>☀ 晨光</span>
      <div
        class="flex-1 h-1 rounded-full opacity-75"
        style="background: linear-gradient(90deg, #FDE68A 0%, #93C5FD 34%, #FDBA74 68%, #6366F1 100%);"
      />
      <span>🌅 日落 / 🌙 夜景</span>
    </div>

    <!-- 横向真实比例胶片时间轴 -->
    <div
      v-if="nodes.length > 0"
      class="flex items-stretch gap-1.5 overflow-x-auto pb-1 pt-0.5 select-none"
    >
      <template v-for="(node, idx) in nodes" :key="node.poi.id">
        <div
          draggable="true"
          :style="{ width: `${nodeWidthPx(node)}px`, minWidth: `${nodeWidthPx(node)}px` }"
          class="relative rounded-2xl p-3 border transition-all cursor-grab active:cursor-grabbing flex flex-col justify-between gap-1.5"
          :class="[
            node.closedConflict
              ? 'bg-rose-50/95 border-rose-300 shadow-sm'
              : node.isOutlierWarning
                ? 'bg-amber-50/90 border-amber-300'
                : store.activeNodeIndex === idx
                  ? 'bg-white border-stone-900 shadow-md'
                  : 'bg-stone-50/85 border-stone-200/80 hover:bg-white hover:border-stone-300',
            dragOverIndex === idx ? 'ring-2 ring-blue-500 scale-[1.01]' : '',
          ]"
          @click="store.activeNodeIndex = idx; emit('select-node', idx)"
          @dragstart="onDragStart(idx, $event)"
          @dragover.prevent="onDragOver(idx)"
          @drop.prevent="onDrop(idx)"
          @dragend="onDragEnd"
        >
          <!-- 顶部色条 -->
          <div
            class="absolute top-0 left-4 right-4 h-0.5 rounded-b-full"
            :style="{
              backgroundColor: node.closedConflict
                ? '#DC2626'
                : node.poi.isPlanB
                  ? '#7C3AED'
                  : (store.dayPlans.length > 1 && activeDay ? activeDay.themeColor : node.clusterColor),
            }"
          />

          <div class="flex items-center justify-between gap-1.5">
            <div class="flex items-center gap-1.5 min-w-0">
              <span
                class="w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center text-white shrink-0"
                :style="{
                  backgroundColor: node.poi.isAnchor
                    ? '#0F172A'
                    : node.closedConflict
                      ? '#DC2626'
                      : node.poi.isPlanB
                        ? '#7C3AED'
                        : (store.dayPlans.length > 1 && activeDay ? activeDay.themeColor : node.clusterColor),
                }"
              >
                {{ node.poi.isAnchor === 'start' ? '起' : node.poi.isAnchor === 'end' ? '终' : idx + 1 }}
              </span>
              <span class="text-xs font-semibold text-stone-900 truncate">
                {{ node.poi.name }}
              </span>
            </div>

            <div class="flex items-center gap-1 shrink-0" @click.stop>
              <button
                type="button"
                class="w-5 h-5 rounded-full flex items-center justify-center cursor-pointer transition-colors border"
                :class="node.poi.mustVisit
                  ? 'bg-blue-50 border-blue-300 text-blue-700'
                  : 'bg-white border-stone-200 text-stone-400 hover:text-stone-700'"
                :title="node.poi.mustVisit ? '已锁定必去（点击解锁）' : '点击锁定为必去'"
                @click="store.toggleMustVisit(node.poi.id)"
              >
                <span :class="node.poi.mustVisit ? 'i-lucide-lock text-[10px]' : 'i-lucide-lock-open text-[10px]'" />
              </button>
              <span
                v-if="node.poi.isPlanB"
                class="px-1.5 py-0.5 rounded-full bg-purple-100 text-purple-700 text-[9px] font-bold"
              >
                Plan B
              </span>
              <span
                class="px-1.5 py-0.5 rounded-full text-[9px] font-medium"
                :class="node.poi.indoor ? 'bg-stone-200/80 text-stone-700' : 'bg-orange-50 text-orange-700'"
              >
                {{ node.poi.indoor ? '室内' : '室外' }}
              </span>
            </div>
          </div>

          <div class="flex items-center justify-between text-[11px]">
            <span class="font-mono font-semibold text-stone-800">
              {{ node.arrivalText }}–{{ node.endText }}
            </span>
            <span v-if="node.waitMin > 0" class="text-[10px] text-amber-700 font-medium">
              等开门 {{ node.waitMin }}m
            </span>
            <span v-else class="text-[10px] text-stone-400">
              {{ node.poi.openTime }}–{{ node.poi.closeTime }}
            </span>
          </div>

          <p
            v-if="node.closedConflict"
            class="text-[10px] text-rose-700 bg-rose-100/80 rounded-lg px-2 py-0.5 leading-tight font-medium"
          >
            ⚠ {{ node.conflictReason }}
          </p>
          <div
            v-else-if="node.isOutlierWarning"
            class="flex items-center justify-between gap-1 text-[10px] text-amber-900 bg-amber-100/80 rounded-lg px-2 py-0.5"
            @click.stop
          >
            <span class="truncate font-medium">远郊跨区</span>
            <div class="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                class="underline text-blue-700 font-medium cursor-pointer"
                @click="store.splitOutliersToNewDay()"
              >
                拆日
              </button>
              <button
                type="button"
                class="underline text-stone-600 cursor-pointer"
                @click="store.parkIsland(node.poi.id)"
              >
                暂存
              </button>
            </div>
          </div>
          <p
            v-else-if="node.poi.planBReason"
            class="text-[10px] text-purple-700 truncate"
            :title="node.poi.planBReason"
          >
            ✦ {{ node.poi.planBReason }}
          </p>
          <div
            v-else-if="node.goldenWindow"
            class="inline-flex items-center gap-1 self-start px-1.5 py-0.5 rounded-full border text-[9px] font-medium"
            :class="goldenWindowClass(node.goldenWindow.kind)"
          >
            <span>{{ goldenWindowIcon(node.goldenWindow.kind) }}</span>
            <span>{{ node.goldenWindow.label }}</span>
          </div>
          <div
            v-else-if="node.poi.isAnchor"
            class="inline-flex items-center gap-1 self-start px-1.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-[9px] font-medium"
          >
            <span>
              {{ node.poi.anchorScope === 'daily'
                ? (node.poi.isAnchor === 'start' ? '🏨 今日出发酒店' : '🏨 今晚入住酒店')
                : (node.poi.isAnchor === 'start' ? '📍 行程起点锚点' : '🏁 行程终点锚点') }}
            </span>
          </div>

          <div class="flex items-center justify-between pt-1 border-t border-stone-200/70">
            <span class="text-[10px] text-stone-400 truncate">
              {{ node.poi.district }}
            </span>
            <div class="flex items-center gap-1" @click.stop>
              <button
                type="button"
                class="w-5 h-5 rounded-full bg-stone-200/70 hover:bg-stone-300/80 text-stone-700 text-xs flex items-center justify-center cursor-pointer"
                title="减少 15 分钟"
                @click="adjustDuration(node, -15)"
              >
                -
              </button>
              <span class="text-[10px] font-mono text-stone-700 font-medium w-8 text-center">
                {{ node.durationMin }}m
              </span>
              <button
                type="button"
                class="w-5 h-5 rounded-full bg-stone-200/70 hover:bg-stone-300/80 text-stone-700 text-xs flex items-center justify-center cursor-pointer"
                title="增加 15 分钟"
                @click="adjustDuration(node, 15)"
              >
                +
              </button>
            </div>
          </div>
        </div>

        <!-- 在途通勤真实比例连接胶囊 + 顺路走廊找吃喝 -->
        <div
          v-if="node.legToNext"
          :style="{ width: `${legWidthPx(node.legToNext.durationMin)}px`, minWidth: `${legWidthPx(node.legToNext.durationMin)}px` }"
          class="flex flex-col items-center justify-center gap-1 px-1 shrink-0"
        >
          <div
            class="w-full rounded-xl border px-1.5 py-1.5 flex flex-col items-center justify-center gap-0.5 text-center"
            :class="severityClasses(node.legToNext.severity)"
            :title="node.legToNext.costSource === 'amap' ? '高德打车实时估价' : '路网交通参考估价'"
          >
            <div class="flex items-center gap-1 text-[11px] font-bold font-mono">
              <span :class="modeIcon(node.legToNext.mode)" class="text-xs" />
              <span>{{ node.legToNext.durationMin }}m</span>
            </div>
            <span class="text-[9px] opacity-85 whitespace-nowrap">
              {{ modeLabel(node.legToNext.mode) }} · {{ (node.legToNext.distanceMeters / 1000).toFixed(1) }}km
            </span>
            <span
              v-if="node.legToNext.costYuan && node.legToNext.costYuan > 0"
              class="text-[9px] font-mono font-semibold whitespace-nowrap"
            >
              {{ node.legToNext.mode === 'drive' ? (node.legToNext.costSource === 'amap' ? `高德约¥${node.legToNext.costYuan}` : `约¥${node.legToNext.costYuan}`) : `¥${node.legToNext.costYuan}` }}
            </span>
          </div>

          <PopoverRoot
            :open="openCorridorIdx === idx"
            @update:open="(v) => handleCorridorOpenChange(idx, v)"
          >
            <PopoverTrigger as-child>
              <button
                type="button"
                class="px-1.5 py-0.5 rounded-full bg-white/90 hover:bg-stone-900 hover:text-white border border-stone-200/90 text-[9px] text-stone-500 font-medium inline-flex items-center gap-0.5 cursor-pointer transition-colors whitespace-nowrap"
                title="在两站连线走廊内检索顺路高分餐厅或咖啡馆"
              >
                <span>+ 顺路吃喝</span>
              </button>
            </PopoverTrigger>
            <PopoverPortal>
              <PopoverContent
                side="top"
                :side-offset="8"
                class="z-50 w-[276px] glass-panel rounded-2xl p-3 shadow-xl space-y-2.5"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="text-[11px] font-bold text-stone-900">顺路走廊补位</span>
                  <div class="flex items-center bg-stone-100 p-0.5 rounded-full">
                    <button
                      type="button"
                      class="px-2 py-0.5 rounded-full text-[10px] font-medium cursor-pointer transition-all"
                      :class="corridorKind === 'food' ? 'bg-stone-900 text-white' : 'text-stone-600'"
                      @click="loadCorridorPlaces(idx, 'food')"
                    >
                      🍜 美食
                    </button>
                    <button
                      type="button"
                      class="px-2 py-0.5 rounded-full text-[10px] font-medium cursor-pointer transition-all"
                      :class="corridorKind === 'cafe' ? 'bg-stone-900 text-white' : 'text-stone-600'"
                      @click="loadCorridorPlaces(idx, 'cafe')"
                    >
                      ☕ 咖啡
                    </button>
                  </div>
                </div>

                <div v-if="corridorLoading" class="py-4 text-center text-[11px] text-stone-500">
                  正在高德检索顺路 500m 内好店...
                </div>

                <div v-else-if="corridorCandidates.length > 0" class="space-y-1.5 max-h-52 overflow-y-auto">
                  <div
                    v-for="cand in corridorCandidates"
                    :key="cand.id"
                    class="rounded-xl p-2 bg-stone-50 hover:bg-white border border-stone-200/80 flex items-center justify-between gap-2 transition-colors"
                  >
                    <div class="min-w-0">
                      <div class="text-[11px] font-semibold text-stone-900 truncate">{{ cand.name }}</div>
                      <div class="text-[10px] text-stone-500 flex items-center gap-1.5 flex-wrap">
                        <span v-if="cand.rating" class="text-amber-600 font-semibold">★{{ cand.rating }}</span>
                        <span v-if="cand.cost">人均¥{{ cand.cost }}</span>
                        <span class="text-emerald-700">仅多绕 +{{ cand.extraMin }}m</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      class="px-2 py-1 rounded-full bg-stone-900 hover:bg-stone-800 text-white text-[10px] font-medium shrink-0 cursor-pointer"
                      @click="handleInsertCorridorPlace(idx, cand)"
                    >
                      + 插入
                    </button>
                  </div>
                </div>

                <div v-else class="py-3 text-center text-[11px] text-stone-400">
                  附近暂无合适顺路推荐，可切换美食/咖啡重试
                </div>
              </PopoverContent>
            </PopoverPortal>
          </PopoverRoot>
        </div>
      </template>
    </div>
  </section>
</template>
