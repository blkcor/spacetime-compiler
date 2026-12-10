<script setup lang="ts">
import type { SeverityLevel, TimelineNode } from '~/shared/types/itinerary'

const store = useItineraryStore()
const emit = defineEmits<{
  (e: 'select-node', index: number): void
}>()

const dragFromIndex = ref<number | null>(null)
const dragOverIndex = ref<number | null>(null)

const nodes = computed(() => store.compiled?.nodes ?? [])

function nodeWidthPx(node: TimelineNode): number {
  return Math.max(152, Math.min(340, Math.round(node.durationMin * 2.25)))
}

function legWidthPx(durationMin: number): number {
  return Math.max(58, Math.min(180, Math.round(durationMin * 2.6)))
}

function severityClasses(severity: SeverityLevel): string {
  if (severity === 'congested') {
    return 'bg-amap-crimson/20 border-amap-crimson/60 text-amap-crimson'
  }
  if (severity === 'moderate') {
    return 'bg-amap-amber/15 border-amap-amber/50 text-amap-amber'
  }
  return 'bg-amap-emerald/15 border-amap-emerald/45 text-amap-emerald'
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
  if (fromIdx === null || fromIdx === targetIdx || !store.compiled) return

  const nextOrder = store.compiled.nodes.map(n => n.poi)
  const [moved] = nextOrder.splice(fromIdx, 1)
  if (!moved) return
  nextOrder.splice(targetIdx, 0, moved)
  await store.reorderNodes(nextOrder)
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
  <section class="glass-panel rounded-2xl px-4 py-3 flex flex-col gap-2.5">
    <!-- 轨道头部摘要 -->
    <div class="flex items-center justify-between gap-3 flex-wrap">
      <div class="flex items-center gap-2.5">
        <span class="i-lucide-sliders-horizontal text-amap-cyan text-base" />
        <h2 class="text-xs font-semibold tracking-wide text-slate-100">
          真实比例时空轨道
        </h2>
        <span class="text-[11px] text-slate-400">
          拖拽卡片调序 · 调时长实时重算路线与闭馆预警
        </span>
      </div>

      <div class="flex items-center gap-2 text-[11px]">
        <span class="inline-flex items-center gap-1 text-amap-emerald">
          <span class="w-2 h-2 rounded-full bg-amap-emerald" />顺路 ≤15m
        </span>
        <span class="inline-flex items-center gap-1 text-amap-amber">
          <span class="w-2 h-2 rounded-full bg-amap-amber" />中等 16–30m
        </span>
        <span class="inline-flex items-center gap-1 text-amap-crimson">
          <span class="w-2 h-2 rounded-full bg-amap-crimson" />跨区拥堵 &gt;30m
        </span>
        <button
          type="button"
          class="btn-ghost px-2.5 py-1 rounded-lg text-[11px] inline-flex items-center gap-1 ml-1"
          @click="store.compileCurrent(false)"
        >
          <span class="i-lucide-sparkles text-amap-cyan" />
          一键重排最优
        </button>
      </div>
    </div>

    <!-- 横向真实比例轨道 -->
    <div
      v-if="nodes.length > 0"
      class="flex items-stretch gap-1.5 overflow-x-auto pb-1.5 pt-0.5 select-none"
    >
      <template v-for="(node, idx) in nodes" :key="node.poi.id">
        <!-- 游玩时间块 -->
        <div
          draggable="true"
          :style="{ width: `${nodeWidthPx(node)}px`, minWidth: `${nodeWidthPx(node)}px` }"
          class="relative rounded-xl p-2.5 border transition-all cursor-grab active:cursor-grabbing flex flex-col justify-between gap-1.5"
          :class="[
            node.closedConflict
              ? 'bg-amap-crimson/14 border-amap-crimson/80 shadow-lg shadow-rose-500/20'
              : store.activeNodeIndex === idx
                ? 'bg-night-700/95 border-amap-cyan/70 shadow-lg shadow-cyan-500/15'
                : 'bg-night-800/85 border-white/10 hover:border-white/25',
            dragOverIndex === idx ? 'ring-2 ring-amap-cyan scale-[1.01]' : '',
          ]"
          @click="store.activeNodeIndex = idx; emit('select-node', idx)"
          @dragstart="onDragStart(idx, $event)"
          @dragover.prevent="onDragOver(idx)"
          @drop.prevent="onDrop(idx)"
          @dragend="onDragEnd"
        >
          <!-- 顶部微商圈色条 -->
          <div
            class="absolute top-0 left-3 right-3 h-0.5 rounded-b-full"
            :style="{ backgroundColor: node.closedConflict ? '#F43F5E' : node.poi.isPlanB ? '#A855F7' : node.clusterColor }"
          />

          <div class="flex items-center justify-between gap-1.5">
            <div class="flex items-center gap-1.5 min-w-0">
              <span
                class="w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center text-night-950 shrink-0"
                :style="{ backgroundColor: node.closedConflict ? '#F43F5E' : node.poi.isPlanB ? '#A855F7' : node.clusterColor }"
              >
                {{ idx + 1 }}
              </span>
              <span class="text-xs font-semibold text-slate-100 truncate">
                {{ node.poi.name }}
              </span>
            </div>

            <div class="flex items-center gap-1 shrink-0">
              <span
                v-if="node.poi.isPlanB"
                class="px-1.5 py-0.5 rounded bg-purple-500/25 border border-purple-400/50 text-purple-200 text-[9px] font-bold"
              >
                Plan B
              </span>
              <span
                class="px-1.5 py-0.5 rounded text-[9px] border"
                :class="node.poi.indoor ? 'bg-cyan-500/10 border-cyan-400/30 text-cyan-300' : 'bg-amber-500/10 border-amber-400/30 text-amber-300'"
              >
                {{ node.poi.indoor ? '室内' : '室外' }}
              </span>
            </div>
          </div>

          <!-- 时间窗与冲突提示 -->
          <div class="flex items-center justify-between text-[11px] text-slate-300">
            <span class="font-mono font-medium text-amap-cyan">
              {{ node.arrivalText }}–{{ node.endText }}
            </span>
            <span v-if="node.waitMin > 0" class="text-[10px] text-amber-300">
              等开门 {{ node.waitMin }}m
            </span>
            <span v-else class="text-[10px] text-slate-400">
              营业 {{ node.poi.openTime }}–{{ node.poi.closeTime }}
            </span>
          </div>

          <p
            v-if="node.closedConflict"
            class="text-[10px] text-rose-300 bg-rose-500/15 border border-rose-500/30 rounded px-1.5 py-0.5 leading-tight"
          >
            ⚠ {{ node.conflictReason }}
          </p>
          <p
            v-else-if="node.poi.planBReason"
            class="text-[10px] text-purple-200/90 truncate"
            :title="node.poi.planBReason"
          >
            ✦ {{ node.poi.planBReason }}
          </p>

          <!-- 停留时长快捷调节 -->
          <div class="flex items-center justify-between pt-0.5 border-t border-white/6">
            <span class="text-[10px] text-slate-400 truncate">
              {{ node.poi.district }}
            </span>
            <div class="flex items-center gap-1" @click.stop>
              <button
                type="button"
                class="w-5 h-5 rounded bg-white/6 hover:bg-white/15 text-slate-200 text-xs flex items-center justify-center cursor-pointer"
                title="减少 15 分钟"
                @click="adjustDuration(node, -15)"
              >
                -
              </button>
              <span class="text-[10px] font-mono text-slate-200 w-9 text-center">
                {{ node.durationMin }}m
              </span>
              <button
                type="button"
                class="w-5 h-5 rounded bg-white/6 hover:bg-white/15 text-slate-200 text-xs flex items-center justify-center cursor-pointer"
                title="增加 15 分钟"
                @click="adjustDuration(node, 15)"
              >
                +
              </button>
            </div>
          </div>
        </div>

        <!-- 在途通勤真实比例条 -->
        <div
          v-if="node.legToNext"
          :style="{ width: `${legWidthPx(node.legToNext.durationMin)}px`, minWidth: `${legWidthPx(node.legToNext.durationMin)}px` }"
          class="flex flex-col items-center justify-center px-1 shrink-0"
        >
          <div
            class="w-full rounded-lg border px-1.5 py-1.5 flex flex-col items-center justify-center gap-0.5 text-center"
            :class="severityClasses(node.legToNext.severity)"
          >
            <div class="flex items-center gap-1 text-[11px] font-bold font-mono">
              <span :class="modeIcon(node.legToNext.mode)" class="text-xs" />
              <span>{{ node.legToNext.durationMin }}m</span>
            </div>
            <span class="text-[9px] opacity-85 whitespace-nowrap">
              {{ modeLabel(node.legToNext.mode) }} · {{ (node.legToNext.distanceMeters / 1000).toFixed(1) }}km
            </span>
          </div>
        </div>
      </template>
    </div>

    <div v-else class="py-5 text-center text-xs text-slate-400">
      暂无已编译的时空轨道，请在左侧投喂文案或选择一个内置魔鬼场景包。
    </div>
  </section>
</template>
