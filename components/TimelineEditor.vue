<script setup lang="ts">
import type { SeverityLevel, TimelineNode } from '~/shared/types/itinerary'

const store = useItineraryStore()
const emit = defineEmits<{
  (e: 'select-node', index: number): void
}>()

const dragFromIndex = ref<number | null>(null)
const dragOverIndex = ref<number | null>(null)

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
    <!-- 轨道顶栏：多日标签 + 极简图例 -->
    <div class="flex items-center justify-between gap-3 flex-wrap">
      <div class="flex items-center gap-2 flex-wrap">
        <div v-if="store.dayPlans.length > 1" class="flex items-center gap-1.5 flex-wrap">
          <button
            v-for="dp in store.dayPlans"
            :key="dp.dayIndex"
            type="button"
            class="px-3 py-1 rounded-full text-xs font-medium border cursor-pointer transition-all inline-flex items-center gap-1.5"
            :class="store.effectiveTimelineDayIndex === dp.dayIndex
              ? 'bg-stone-900 border-stone-900 text-white shadow-sm'
              : 'bg-stone-100/90 border-transparent text-stone-600 hover:bg-stone-200/70 hover:text-stone-900'"
            @click="store.activeDayIndex = dp.dayIndex; store.activeNodeIndex = 0"
          >
            <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: dp.themeColor }" />
            <span>{{ dp.title }}</span>
            <span class="text-[10px] font-mono opacity-75">{{ dp.nodes.length }}站</span>
          </button>
        </div>

        <div v-else class="flex items-center gap-2">
          <span class="text-xs font-bold text-stone-900">
            {{ activeDay?.title || '今日行程轨道' }}
          </span>
          <span class="text-[11px] text-stone-400">
            拖拽调序 · 点击 🔒 锁定必去 · 调时长实时重算
          </span>
        </div>
      </div>

      <div class="flex items-center gap-3 text-[11px] text-stone-500">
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
                  backgroundColor: node.closedConflict
                    ? '#DC2626'
                    : node.poi.isPlanB
                      ? '#7C3AED'
                      : (store.dayPlans.length > 1 && activeDay ? activeDay.themeColor : node.clusterColor),
                }"
              >
                {{ idx + 1 }}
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

        <!-- 在途通勤真实比例连接胶囊 -->
        <div
          v-if="node.legToNext"
          :style="{ width: `${legWidthPx(node.legToNext.durationMin)}px`, minWidth: `${legWidthPx(node.legToNext.durationMin)}px` }"
          class="flex flex-col items-center justify-center px-1 shrink-0"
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
        </div>
      </template>
    </div>
  </section>
</template>
