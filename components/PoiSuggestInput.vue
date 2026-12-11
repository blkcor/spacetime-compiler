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

const anchorRef = ref<HTMLElement | null>(null)
const suggestions = ref<PoiSuggestion[]>([])
const selectedItem = ref<PoiSuggestion | null>(null)
const loading = ref(false)
const open = ref(false)
const highlightIndex = ref(-1)
const dropdownPlacement = ref<'top' | 'bottom'>('bottom')
const dropdownStyle = ref<Record<string, string>>({})
let debounceTimer: ReturnType<typeof setTimeout> | null = null
let reqSeq = 0

function updateDropdownPosition() {
  if (!import.meta.client || !anchorRef.value) return
  const rect = anchorRef.value.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight
  const desiredHeight = 270
  const spaceBelow = vh - rect.bottom - 14
  const spaceAbove = rect.top - 14

  const placeTop = spaceBelow < desiredHeight && spaceAbove > spaceBelow
  dropdownPlacement.value = placeTop ? 'top' : 'bottom'

  const width = Math.min(Math.max(rect.width, 260), vw - 24)
  const left = Math.min(Math.max(12, rect.left), vw - width - 12)
  const maxListHeight = Math.max(150, Math.min(248, (placeTop ? spaceAbove : spaceBelow) - 34))

  if (placeTop) {
    dropdownStyle.value = {
      position: 'fixed',
      left: `${left}px`,
      bottom: `${vh - rect.top + 6}px`,
      width: `${width}px`,
      zIndex: '9999',
      '--poi-list-max-h': `${maxListHeight}px`,
    }
  } else {
    dropdownStyle.value = {
      position: 'fixed',
      left: `${left}px`,
      top: `${rect.bottom + 6}px`,
      width: `${width}px`,
      zIndex: '9999',
      '--poi-list-max-h': `${maxListHeight}px`,
    }
  }
}

function openDropdown() {
  open.value = true
  nextTick(() => updateDropdownPosition())
}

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
    openDropdown()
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
      openDropdown()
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
  selectedItem.value = null
  emit('update:modelValue', val)
  scheduleFetch(val)
}

function handlePickSuggestion(item: PoiSuggestion) {
  selectedItem.value = item
  open.value = false
  suggestions.value = []
  highlightIndex.value = -1
  emit('update:modelValue', item.name)
}

function handleConfirmSelection() {
  if (!selectedItem.value || props.disabled) return
  const picked = selectedItem.value
  selectedItem.value = null
  open.value = false
  suggestions.value = []
  emit('update:modelValue', '')
  emit('select', picked)
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'ArrowDown' && suggestions.value.length > 0) {
    e.preventDefault()
    openDropdown()
    highlightIndex.value = (highlightIndex.value + 1) % suggestions.value.length
  } else if (e.key === 'ArrowUp' && suggestions.value.length > 0) {
    e.preventDefault()
    openDropdown()
    highlightIndex.value = (highlightIndex.value - 1 + suggestions.value.length) % suggestions.value.length
  } else if (e.key === 'Escape') {
    open.value = false
  } else if (e.key === 'Enter') {
    e.preventDefault()
    if (open.value && highlightIndex.value >= 0 && suggestions.value[highlightIndex.value]) {
      handlePickSuggestion(suggestions.value[highlightIndex.value]!)
    } else if (selectedItem.value) {
      handleConfirmSelection()
    }
  }
}

function handleFocus() {
  if (suggestions.value.length > 0) {
    openDropdown()
  }
}

function handleBlur() {
  setTimeout(() => {
    open.value = false
  }, 160)
}

watch(open, (isOpen) => {
  if (!import.meta.client) return
  if (isOpen) {
    updateDropdownPosition()
    window.addEventListener('resize', updateDropdownPosition)
    window.addEventListener('scroll', updateDropdownPosition, true)
  } else {
    window.removeEventListener('resize', updateDropdownPosition)
    window.removeEventListener('scroll', updateDropdownPosition, true)
  }
})

onBeforeUnmount(() => {
  if (debounceTimer) clearTimeout(debounceTimer)
  if (import.meta.client) {
    window.removeEventListener('resize', updateDropdownPosition)
    window.removeEventListener('scroll', updateDropdownPosition, true)
  }
})
</script>

<template>
  <div ref="anchorRef" class="relative">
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
        <span
          v-else-if="selectedItem"
          class="i-lucide-check-circle-2 text-emerald-600 text-xs absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
        />
      </div>
      <button
        type="button"
        class="px-2.5 py-1 rounded-lg bg-stone-900 hover:bg-stone-800 disabled:opacity-35 disabled:cursor-not-allowed text-white text-[10px] font-medium cursor-pointer shrink-0 transition-opacity"
        :disabled="disabled || !selectedItem"
        :title="selectedItem ? `确认${buttonLabel}「${selectedItem.name}」` : '请先从下方联想列表中点选具体地点'"
        @click="handleConfirmSelection()"
      >
        {{ buttonLabel }}
      </button>
    </div>

    <!-- Teleport 浮层：脱离面板裁切，根据上下剩余空间自动向上/向下翻转，保证完整展示高度 -->
    <Teleport to="body">
      <div
        v-if="open && (suggestions.length > 0 || loading)"
        :style="dropdownStyle"
        class="rounded-2xl bg-white/98 backdrop-blur-xl border border-indigo-300/90 ring-2 ring-indigo-500/12 shadow-[0_18px_44px_-10px_rgba(15,23,42,0.28)] overflow-hidden"
      >
        <div class="px-3 py-1.5 bg-indigo-50/85 border-b border-indigo-100 flex items-center justify-between text-[10px] text-indigo-900/80 font-medium">
          <span>
            匹配结果 · 点选后可{{ buttonLabel }}
            <span class="opacity-60">{{ dropdownPlacement === 'top' ? '↑' : '↓' }}</span>
          </span>
          <span v-if="suggestions.length > 0" class="font-mono text-[9px] text-indigo-600">{{ suggestions.length }} 条</span>
        </div>
        <div
          class="overflow-y-auto divide-y divide-stone-100"
          :style="{ maxHeight: 'var(--poi-list-max-h, 240px)' }"
        >
          <div v-if="loading && suggestions.length === 0" class="px-3 py-3 text-[11px] text-stone-400">
            正在联想匹配地点...
          </div>
          <button
            v-for="(item, idx) in suggestions"
            :key="item.id + idx"
            type="button"
            class="w-full px-3 py-2 text-left flex items-start gap-2 cursor-pointer transition-colors"
            :class="idx === highlightIndex ? 'bg-indigo-50/90' : 'hover:bg-stone-50'"
            @mousedown.prevent="handlePickSuggestion(item)"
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
    </Teleport>
  </div>
</template>
