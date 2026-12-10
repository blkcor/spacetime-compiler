<script setup lang="ts">
import type { PoiItem, TimelineNode } from '~/shared/types/itinerary'

const props = defineProps<{
  node: TimelineNode
  nodeIndex: number
  totalNodes: number
  dayIndex: number
  previewPlaying: boolean
  compactHeight?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'prev'): void
  (e: 'next'): void
  (e: 'toggle-preview'): void
}>()

const store = useItineraryStore()
const activePhotoIndex = ref(0)
const failedPhotoUrls = ref<Record<string, boolean>>({})

const insight = computed(() => store.poiInsights[props.node.poi.id] ?? null)
const isLoading = computed(() => store.poiInsightLoadingId === props.node.poi.id && !insight.value)

const photos = computed(() => {
  const list = insight.value?.photos?.length
    ? insight.value.photos
    : (props.node.poi.photos ?? [])
  return list.filter(url => !failedPhotoUrls.value[url])
})

const currentPhoto = computed(() => photos.value[activePhotoIndex.value] ?? photos.value[0] ?? '')

const ratingText = computed(() => insight.value?.rating || props.node.poi.rating || '')
const costText = computed(() => insight.value?.cost || props.node.poi.cost || '')
const openTimeText = computed(() => insight.value?.openTimeDesc || props.node.poi.openTimeDesc || `${props.node.poi.openTime}-${props.node.poi.closeTime}`)

const amapNavUrl = computed(() => {
  const { lng, lat } = props.node.poi.location
  return `https://uri.amap.com/navigation?to=${lng},${lat},${encodeURIComponent(props.node.poi.name)}&mode=car&coordinate=gaode&callnative=1`
})

const CATEGORY_META: Record<PoiItem['category'], { label: string; icon: string; gradient: string }> = {
  culture: { label: '人文艺术', icon: 'i-lucide-landmark', gradient: 'from-slate-800 via-indigo-900 to-slate-900' },
  food: { label: '地道风味', icon: 'i-lucide-utensils', gradient: 'from-amber-800 via-orange-900 to-stone-900' },
  cafe: { label: '咖啡慢坐', icon: 'i-lucide-coffee', gradient: 'from-stone-700 via-amber-900 to-stone-900' },
  landmark: { label: '城市地标', icon: 'i-lucide-map-pinned', gradient: 'from-sky-900 via-slate-800 to-stone-900' },
  shopping: { label: '逛街买手', icon: 'i-lucide-shopping-bag', gradient: 'from-rose-900 via-stone-800 to-stone-900' },
  nature: { label: '自然风光', icon: 'i-lucide-trees', gradient: 'from-emerald-900 via-teal-900 to-stone-900' },
  business: { label: '商务节点', icon: 'i-lucide-briefcase', gradient: 'from-zinc-800 via-slate-900 to-zinc-950' },
  nightlife: { label: '夜间氛围', icon: 'i-lucide-moon-star', gradient: 'from-violet-950 via-slate-900 to-stone-950' },
}

const categoryMeta = computed(() => CATEGORY_META[props.node.poi.category] ?? CATEGORY_META.landmark)

watch(
  () => props.node.poi.id,
  () => {
    activePhotoIndex.value = 0
    void store.fetchPoiInsight(props.node)
  },
  { immediate: true },
)

function prevPhoto() {
  if (photos.value.length <= 1) return
  activePhotoIndex.value = (activePhotoIndex.value - 1 + photos.value.length) % photos.value.length
}

function nextPhoto() {
  if (photos.value.length <= 1) return
  activePhotoIndex.value = (activePhotoIndex.value + 1) % photos.value.length
}

function handlePhotoError(url: string) {
  failedPhotoUrls.value = { ...failedPhotoUrls.value, [url]: true }
  if (activePhotoIndex.value >= photos.value.length) {
    activePhotoIndex.value = 0
  }
}
</script>

<template>
  <section
    class="glass-panel rounded-3xl overflow-hidden flex flex-col w-[328px] shadow-xl transition-[max-height] duration-200"
    :class="compactHeight ? 'max-h-[calc(100vh-21.5rem)]' : 'max-h-[calc(100vh-16.5rem)]'"
  >
    <!-- 1. 顶部实景照片画廊 -->
    <div class="relative h-[176px] w-full shrink-0 overflow-hidden bg-stone-900 group">
      <img
        v-if="currentPhoto"
        :key="currentPhoto"
        :src="currentPhoto"
        :alt="node.poi.name"
        referrerpolicy="no-referrer"
        class="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
        @error="handlePhotoError(currentPhoto)"
      >
      <div
        v-else
        class="h-full w-full bg-gradient-to-br flex flex-col items-center justify-center gap-1.5 text-white/85"
        :class="categoryMeta.gradient"
      >
        <span :class="categoryMeta.icon" class="text-2xl opacity-90" />
        <span class="text-[11px] font-medium tracking-wide opacity-80">
          {{ isLoading ? '正在加载高德实景...' : `${node.poi.district} · ${categoryMeta.label}` }}
        </span>
      </div>

      <!-- 渐变遮罩保证徽章与底部文字清晰可读 -->
      <div class="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/72 via-black/15 to-black/35" />

      <!-- 顶部左：站次与抵达时间 -->
      <div class="absolute top-2.5 left-2.5 flex items-center gap-1.5">
        <span class="px-2 py-0.5 rounded-full bg-black/55 backdrop-blur-md text-white text-[10px] font-semibold">
          D{{ dayIndex }} · 第 {{ nodeIndex + 1 }}/{{ totalNodes }} 站
        </span>
        <span class="px-2 py-0.5 rounded-full bg-white/90 text-stone-900 text-[10px] font-mono font-semibold">
          {{ node.arrivalText }}-{{ node.endText }}
        </span>
      </div>

      <!-- 顶部右：导航与关闭 -->
      <div class="absolute top-2.5 right-2.5 flex items-center gap-1">
        <a
          :href="amapNavUrl"
          target="_blank"
          rel="noopener noreferrer"
          class="h-6 px-2 rounded-full bg-black/55 hover:bg-black/75 backdrop-blur-md text-white text-[10px] font-medium inline-flex items-center gap-1 transition-colors"
          title="在高德地图中打开导航"
        >
          <span class="i-lucide-navigation text-[10px]" />
          <span>导航</span>
        </a>
        <button
          type="button"
          class="w-6 h-6 rounded-full bg-black/55 hover:bg-black/75 backdrop-blur-md text-white text-[11px] flex items-center justify-center cursor-pointer transition-colors"
          title="收起实景卡片"
          @click="emit('close')"
        >
          ✕
        </button>
      </div>

      <!-- 多图切换箭头 -->
      <template v-if="photos.length > 1">
        <button
          type="button"
          class="absolute left-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-black/45 hover:bg-black/70 text-white flex items-center justify-center cursor-pointer opacity-0 group-hover:opacity-100 transition-opacity"
          title="上一张实景"
          @click="prevPhoto"
        >
          <span class="i-lucide-chevron-left text-xs" />
        </button>
        <button
          type="button"
          class="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-black/45 hover:bg-black/70 text-white flex items-center justify-center cursor-pointer opacity-0 group-hover:opacity-100 transition-opacity"
          title="下一张实景"
          @click="nextPhoto"
        >
          <span class="i-lucide-chevron-right text-xs" />
        </button>
      </template>

      <!-- 图片底部叠加：名称 + 高德评分 + 图片指示器 -->
      <div class="absolute bottom-2.5 left-3 right-3 flex items-end justify-between gap-2">
        <div class="min-w-0">
          <h3 class="text-[15px] font-bold text-white leading-tight truncate drop-shadow-sm">
            {{ node.poi.name }}
          </h3>
          <div class="mt-0.5 flex items-center gap-1.5 text-[10px] text-white/85 flex-wrap">
            <span
              v-if="ratingText"
              class="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-amber-400/95 text-stone-950 font-bold"
            >
              ★ {{ ratingText }}
            </span>
            <span v-if="costText" class="px-1.5 py-0.2 rounded-full bg-black/45 backdrop-blur-sm">
              人均 ¥{{ costText }}
            </span>
            <span class="px-1.5 py-0.2 rounded-full bg-black/45 backdrop-blur-sm">
              {{ node.poi.indoor ? '室内' : '户外' }} · {{ categoryMeta.label }}
            </span>
          </div>
        </div>

        <span
          v-if="photos.length > 1"
          class="px-1.5 py-0.5 rounded-full bg-black/55 backdrop-blur-sm text-white/90 text-[10px] font-mono shrink-0"
        >
          {{ activePhotoIndex + 1 }}/{{ photos.length }}
        </span>
      </div>
    </div>

    <!-- 多图缩略条（超过 1 张时可直接点选） -->
    <div
      v-if="photos.length > 1"
      class="px-3 pt-2 pb-1 flex items-center gap-1.5 overflow-x-auto shrink-0 border-b border-stone-200/60 bg-white/60"
    >
      <button
        v-for="(url, idx) in photos"
        :key="url"
        type="button"
        class="relative w-12 h-8 rounded-lg overflow-hidden shrink-0 cursor-pointer border-2 transition-all"
        :class="idx === activePhotoIndex ? 'border-stone-900 scale-[1.03]' : 'border-transparent opacity-70 hover:opacity-100'"
        @click="activePhotoIndex = idx"
      >
        <img
          :src="url"
          alt=""
          referrerpolicy="no-referrer"
          class="w-full h-full object-cover"
          @error="handlePhotoError(url)"
        >
      </button>
    </div>

    <!-- 2. 地点信息 + 时段氛围 + 游客口碑评价 -->
    <div class="p-3.5 overflow-y-auto space-y-2.5 flex-1 min-h-0">
      <!-- 地址与营业时间 -->
      <div class="space-y-1 text-[11px] text-stone-600">
        <div class="flex items-start gap-1.5">
          <span class="i-lucide-map-pin text-stone-400 text-xs shrink-0 mt-0.5" />
          <span class="leading-snug">{{ node.poi.district }} · {{ node.poi.address }}</span>
        </div>
        <div class="flex items-start gap-1.5">
          <span class="i-lucide-clock text-stone-400 text-xs shrink-0 mt-0.5" />
          <span class="leading-snug line-clamp-2">{{ openTimeText }}</span>
        </div>
      </div>

      <!-- 氛围感 + 抵达时段贴士 -->
      <div
        v-if="insight"
        class="rounded-2xl bg-amber-50/85 border border-amber-200/75 p-2.5 space-y-1.5"
      >
        <p class="text-[11px] font-medium text-stone-800 leading-relaxed">
          {{ insight.atmosphere }}
        </p>
        <div class="flex items-start gap-1.5 text-[10px] text-amber-900/90 leading-relaxed">
          <span class="i-lucide-sparkles text-amber-600 shrink-0 mt-0.5" />
          <span>{{ insight.timeSlotTip }}</span>
        </div>
      </div>

      <!-- 游客口碑印象（大家都在说） -->
      <div class="space-y-1.5">
        <div class="flex items-center justify-between">
          <span class="text-[11px] font-semibold text-stone-800 inline-flex items-center gap-1">
            <span class="i-lucide-message-square-quote text-orange-600 text-xs" />
            <span>大家都在说</span>
          </span>
          <span class="text-[10px] text-stone-400">
            {{ insight?.source === 'amap_llm' ? '高德实景 + AI 口碑提炼' : '高德实景 + 贴士' }}
          </span>
        </div>

        <!-- 加载骨架 -->
        <div v-if="isLoading" class="space-y-1.5">
          <div
            v-for="i in 3"
            :key="i"
            class="rounded-xl bg-stone-100/90 p-2.5 space-y-1.5 animate-pulse"
          >
            <div class="h-2.5 w-20 rounded bg-stone-200" />
            <div class="h-2.5 w-full rounded bg-stone-200" />
            <div class="h-2.5 w-4/5 rounded bg-stone-200" />
          </div>
        </div>

        <!-- 口碑卡片 -->
        <div v-else-if="insight" class="space-y-1.5">
          <div
            v-for="(rev, rIdx) in insight.reviews"
            :key="rIdx"
            class="rounded-xl px-2.5 py-2 border text-[11px] space-y-1"
            :class="rev.tone === 'tip'
              ? 'bg-sky-50/75 border-sky-200/75 text-sky-950'
              : 'bg-stone-50/90 border-stone-200/70 text-stone-700'"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="font-semibold text-[10px]" :class="rev.tone === 'tip' ? 'text-sky-800' : 'text-stone-800'">
                {{ rev.author }}
              </span>
              <span
                class="px-1.5 py-0.2 rounded-full text-[9px] font-medium"
                :class="rev.tone === 'tip'
                  ? 'bg-sky-100 text-sky-700'
                  : 'bg-white border border-stone-200 text-stone-600'"
              >
                {{ rev.tag }}
              </span>
            </div>
            <p class="leading-relaxed text-[11px]">
              {{ rev.text }}
            </p>
          </div>
        </div>
      </div>
    </div>

    <!-- 3. 底部：上一站 / 沿路线预览 / 下一站 -->
    <div class="px-3 py-2.5 border-t border-stone-200/70 bg-white/80 flex items-center justify-between gap-1.5 shrink-0">
      <button
        type="button"
        class="px-2.5 py-1.5 rounded-full bg-stone-100 hover:bg-stone-200/80 disabled:opacity-40 text-stone-700 text-[11px] font-medium inline-flex items-center gap-0.5 cursor-pointer disabled:cursor-not-allowed transition-colors"
        :disabled="nodeIndex <= 0"
        @click="emit('prev')"
      >
        <span class="i-lucide-chevron-left text-xs" />
        <span>上一站</span>
      </button>

      <button
        type="button"
        class="flex-1 py-1.5 px-3 rounded-full text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all"
        :class="previewPlaying
          ? 'bg-orange-600 hover:bg-orange-700 text-white shadow-sm'
          : 'bg-stone-900 hover:bg-stone-800 text-white'"
        @click="emit('toggle-preview')"
      >
        <span :class="previewPlaying ? 'i-lucide-pause' : 'i-lucide-play'" class="text-xs" />
        <span>{{ previewPlaying ? '暂停预览' : '沿路线预览' }}</span>
      </button>

      <button
        type="button"
        class="px-2.5 py-1.5 rounded-full bg-stone-100 hover:bg-stone-200/80 disabled:opacity-40 text-stone-700 text-[11px] font-medium inline-flex items-center gap-0.5 cursor-pointer disabled:cursor-not-allowed transition-colors"
        :disabled="nodeIndex >= totalNodes - 1"
        @click="emit('next')"
      >
        <span>下一站</span>
        <span class="i-lucide-chevron-right text-xs" />
      </button>
    </div>
  </section>
</template>
