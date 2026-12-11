<script setup lang="ts">
import type { GeoPoint } from '~/shared/types/itinerary'

export interface PoiSuggestion {
  id: string
  name: string
  district: string
  address: string
  location: GeoPoint
}

const props = withDefaults(defineProps<{
  modelValue: string
  city: string
  kind?: 'hotel' | 'any'
  placeholder?: string
  buttonLabel?: string
  disabled?: boolean
}>(), {
  kind: 'any',
  placeholder: '输入地点名称...',
  buttonLabel: '确定',
  disabled: false,
})

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
  (e: 'select', item: PoiSuggestion): void
  (e: 'submit', query: string): void
}>()

const suggestions = ref<PoiSuggestion[]>([])
const loading = ref(false)
const open = ref(false)
const highlightIndex = ref(-1)
let debounceTimer: ReturnType<typeof setTimeout> | null = null
let reqSeq = 0

function scheduleFetch(keyword: string) {
  if (debounceTimer) clearTimeout(debounceTimer)
  const trimmed = keyword.trim()
  if (!trimmed) {
    suggestions.value = []
    open.value = false
    loading.value = false
    return
  }

  debounceTimer = setTimeout(async () => {
    const seq = ++reqSeq
    loading.value = true
    try {
      const res = await $fetch<{ items: PoiSuggestion[] }>('/api/poi-suggest', {
        query: {
          q: trimmed,
          city: props.city,
          kind: props.kind,
        },
      })
      if (seq !== reqSeq) return
      suggestions.value = res.items ?? []
      highlightIndex.value = suggestions.value.length > 0 ? 0 : -1
      open.value = true
    } catch {
      if (seq !== reqSeq) return
      suggestions.value = []
    } finally {
      if (seq === reqSeq) loading.value = false
    }
  }, 220)
}

function handleInput(e: Event) {
  const val = (e.target as HTMLInputElement).value
  emit('update:modelValue', val)
  scheduleFetch(val)
}

function handleSelect(item: PoiSuggestion) {
  open.value = false
  suggestions.value = []
  highlightIndex.value = -1
  emit('update:modelValue', '')
  emit('select', item)
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'ArrowDown' && suggestions.value.length > 0) {
    e.preventDefault()
    open.value = true
    highlightIndex.value = (highlightIndex.value + 1) % suggestions.value.length
  } else if (e.key === 'ArrowUp' && suggestions.value.length > 0) {
    e.preventDefault()
    open.value = true
    highlightIndex.value = (highlightIndex.value - 1 + suggestions.value.length) % suggestions.value.length
  } else if (e.key === 'Escape') {
    open.value = false
  } else if (e.key === 'Enter') {
    e.preventDefault()
    if (open.value && highlightIndex.value >= 0 && suggestions.value[highlightIndex.value]) {
      handleSelect(suggestions.value[highlightIndex.value]!)
    } else if (props.modelValue.trim()) {
      open.value = false
      emit('submit', props.modelValue.trim())
    }
  }
}

function handleFocus() {
  if (suggestions.value.length > 0) {
    open.value = true
  }
}

function handleBlur() {
  // 延迟关闭以便 mousedown/click 选中下拉项生效
  setTimeout(() => {
    open.value = false
  }, 150)
}

onBeforeUnmount(() => {
  if (debounceTimer) clearTimeout(debounceTimer)
})
</script>

<template>
  <div class="relative">
    <div class="flex items-center gap-1.5">
      <div class="relative flex-1 min-w-0">
        <input
          :value="modelValue"
          type="text"
          autocomplete="off"
          class="w-full rounded-lg bg-white border border-indigo-200/90 px-2.5 py-1 pr-6 text-[11px] text-stone-800 placeholder:text-stone-400 focus:outline-none focus:border-indigo-500"
          :placeholder="placeholder"
          @input="handleInput"
          @focus="handleFocus"
          @blur="handleBlur"
          @keydown="handleKeydown"
        >
        <span
          v-if="loading"
          class="i-lucide-loader-circle animate-spin text-stone-400 text-xs absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
        />
      </div>
      <button
        type="button"
        class="px-2.5 py-1 rounded-lg bg-stone-900 hover:bg-stone-800 disabled:opacity-40 text-white text-[10px] font-medium cursor-pointer shrink-0"
        :disabled="disabled || !modelValue.trim()"
        @click="open = false; emit('submit', modelValue.trim())"
      >
        {{ buttonLabel }}
      </button>
    </div>

    <!-- 实时联想下拉列表 -->
    <div
      v-if="open && (suggestions.length > 0 || loading)"
      class="absolute left-0 right-0 top-full mt-1 z-50 rounded-xl bg-white/98 backdrop-blur-md border border-stone-200 shadow-lg overflow-hidden max-h-52 overflow-y-auto"
    >
      <div v-if="loading && suggestions.length === 0" class="px-3 py-2 text-[10px] text-stone-400">
        正在联想匹配地点...
      </div>
      <button
        v-for="(item, idx) in suggestions"
        :key="item.id + idx"
        type="button"
        class="w-full px-2.5 py-2 text-left flex items-start gap-2 cursor-pointer transition-colors border-b border-stone-100 last:border-b-0"
        :class="idx === highlightIndex ? 'bg-indigo-50/90' : 'hover:bg-stone-50'"
        @mousedown.prevent="handleSelect(item)"
      >
        <span
          :class="kind === 'hotel' ? 'i-lucide-bed-double text-indigo-500' : 'i-lucide-map-pin text-stone-400'"
          class="text-xs shrink-0 mt-0.5"
        />
        <div class="min-w-0 flex-1">
          <div class="text-[11px] font-medium text-stone-900 truncate">{{ item.name }}</div>
          <div class="text-[10px] text-stone-400 truncate">
            {{ item.district }}<span v-if="item.address && item.address !== item.district"> · {{ item.address }}</span>
          </div>
        </div>
      </button>
    </div>
  </div>
</template>
