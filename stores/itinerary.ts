import { defineStore } from 'pinia'
import type {
  AffectedNodeRecord,
  ChaosEvent,
  CompileResult,
  ParseResult,
  PoiItem,
  RecompileResult,
} from '~/shared/types/itinerary'

export interface PresetSummary {
  id: string
  title: string
  subtitle: string
  city: string
  tag: string
  startTime: string
  pace: number
  rawText: string
  poiCount: number
}

export const useItineraryStore = defineStore('itinerary', () => {
  const presets = ref<PresetSummary[]>([])
  const activePresetId = ref<string>('shanghai-devil-citywalk')
  const city = ref<string>('上海')
  const startTime = ref<string>('09:30')
  const pace = ref<number>(45)
  const rawInputText = ref<string>('')

  const rawPois = ref<PoiItem[]>([])
  const compiled = ref<CompileResult | null>(null)
  const includeIslandIds = ref<string[]>([])
  const durationOverrides = ref<Record<string, number>>({})

  /** Before / After 对比视图模式：spiderweb（蜘蛛网）| compiled（空间编译后） */
  const compareMode = ref<'spiderweb' | 'compiled'>('compiled')
  /** 桌面端 / 手机端预览切换，共享同一套状态机 */
  const deviceView = ref<'desktop' | 'mobile'>('desktop')
  /** 当前选中的时间轴站点索引 */
  const activeNodeIndex = ref<number>(0)

  const lastChaosSummary = ref<string>('')
  const affectedNodes = ref<AffectedNodeRecord[]>([])
  const insertedPlanBs = ref<PoiItem[]>([])
  const activeChaosType = ref<ChaosEvent['type'] | null>(null)
  const parserSource = ref<ParseResult['parserSource']>('preset')
  const amapSource = ref<ParseResult['amapSource']>('local_dataset')

  const loading = ref<boolean>(false)
  const errorMsg = ref<string>('')

  async function fetchPresets() {
    const res = await $fetch<{ presets: PresetSummary[] }>('/api/presets')
    presets.value = res.presets
  }

  async function loadPreset(presetId: string) {
    loading.value = true
    errorMsg.value = ''
    try {
      activePresetId.value = presetId
      const presetMeta = presets.value.find(p => p.id === presetId)
      if (presetMeta) {
        rawInputText.value = presetMeta.rawText
      }
      const parsed = await $fetch<ParseResult>('/api/parse', {
        method: 'POST',
        body: { presetId },
      })
      applyParsedResult(parsed)
      await compileCurrent()
    } catch (err) {
      errorMsg.value = err instanceof Error ? err.message : '加载预设场景失败'
    } finally {
      loading.value = false
    }
  }

  async function parseFromInput(text: string, imageDataUrl?: string) {
    loading.value = true
    errorMsg.value = ''
    try {
      rawInputText.value = text
      const parsed = await $fetch<ParseResult>('/api/parse', {
        method: 'POST',
        body: { text, imageDataUrl, cityHint: city.value },
      })
      applyParsedResult(parsed)
      if (parsed.pois.length > 0) {
        await compileCurrent()
      } else {
        errorMsg.value = parsed.summary
      }
    } catch (err) {
      errorMsg.value = err instanceof Error ? err.message : '解析意图失败'
    } finally {
      loading.value = false
    }
  }

  function applyParsedResult(parsed: ParseResult) {
    city.value = parsed.city
    startTime.value = parsed.startTime
    pace.value = parsed.pace
    rawPois.value = parsed.pois
    parserSource.value = parsed.parserSource
    amapSource.value = parsed.amapSource
    includeIslandIds.value = []
    durationOverrides.value = {}
    resetChaosState()
  }

  function resetChaosState() {
    lastChaosSummary.value = ''
    affectedNodes.value = []
    insertedPlanBs.value = []
    activeChaosType.value = null
  }

  async function compileCurrent(preserveOrder = false) {
    if (rawPois.value.length === 0) return
    loading.value = true
    errorMsg.value = ''
    try {
      const targetPois = preserveOrder && compiled.value
        ? compiled.value.nodes.map(n => n.poi)
        : rawPois.value

      const prevCompiled = compiled.value
      const result = await $fetch<CompileResult>('/api/compile', {
        method: 'POST',
        body: {
          city: city.value,
          pois: targetPois,
          startTime: startTime.value,
          pace: pace.value,
          preserveOrder,
          durationOverrides: durationOverrides.value,
          includeIslandIds: includeIslandIds.value,
        },
      })
      if (preserveOrder && prevCompiled) {
        result.rawOrderIds = prevCompiled.rawOrderIds
        result.rawLegs = prevCompiled.rawLegs
        result.rawMetrics = prevCompiled.rawMetrics
        result.islands = prevCompiled.islands
        result.compiledMetrics.islandCount = prevCompiled.islands.length
        result.savedTravelMin = Math.max(
          0,
          prevCompiled.rawMetrics.totalTravelMin - result.compiledMetrics.totalTravelMin,
        )
      } else {
        resetChaosState()
      }
      compiled.value = result
      if (activeNodeIndex.value >= result.nodes.length) {
        activeNodeIndex.value = Math.max(0, result.nodes.length - 1)
      }
    } catch (err) {
      errorMsg.value = err instanceof Error ? err.message : '时空编译失败'
    } finally {
      loading.value = false
    }
  }

  async function reorderNodes(newOrderedPois: PoiItem[]) {
    if (!compiled.value) return
    compiled.value = {
      ...compiled.value,
      nodes: newOrderedPois.map((poi, idx) => ({
        ...compiled.value!.nodes[idx]!,
        poi,
      })),
    }
    await compileCurrent(true)
  }

  async function updateNodeDuration(poiId: string, durationMin: number) {
    durationOverrides.value = {
      ...durationOverrides.value,
      [poiId]: Math.max(15, Math.min(240, Math.round(durationMin))),
    }
    await compileCurrent(true)
  }

  async function toggleIslandInclusion(poiId: string) {
    const exists = includeIslandIds.value.includes(poiId)
    includeIslandIds.value = exists
      ? includeIslandIds.value.filter(id => id !== poiId)
      : [...includeIslandIds.value, poiId]
    await compileCurrent(false)
  }

  async function triggerChaos(event: ChaosEvent) {
    if (!compiled.value) return
    loading.value = true
    errorMsg.value = ''
    try {
      const res = await $fetch<RecompileResult>('/api/recompile', {
        method: 'POST',
        body: {
          compiled: compiled.value,
          event: {
            ...event,
            activeNodeIndex: event.activeNodeIndex ?? activeNodeIndex.value,
          },
        },
      })
      compiled.value = res.compiled
      lastChaosSummary.value = res.summary
      affectedNodes.value = res.affectedNodes
      insertedPlanBs.value = res.insertedPlanBs
      activeChaosType.value = event.type
    } catch (err) {
      errorMsg.value = err instanceof Error ? err.message : '突发重编译失败'
    } finally {
      loading.value = false
    }
  }

  return {
    presets,
    activePresetId,
    city,
    startTime,
    pace,
    rawInputText,
    rawPois,
    compiled,
    includeIslandIds,
    durationOverrides,
    compareMode,
    deviceView,
    activeNodeIndex,
    lastChaosSummary,
    affectedNodes,
    insertedPlanBs,
    activeChaosType,
    parserSource,
    amapSource,
    loading,
    errorMsg,
    fetchPresets,
    loadPreset,
    parseFromInput,
    compileCurrent,
    reorderNodes,
    updateNodeDuration,
    toggleIslandInclusion,
    triggerChaos,
    resetChaosState,
  }
})
