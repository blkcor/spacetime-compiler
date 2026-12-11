import { defineStore } from 'pinia'
import type {
  AffectedNodeRecord,
  ChaosEvent,
  ClarificationSelection,
  ClarifyResult,
  CompileResult,
  CompileStreamEvent,
  DayPlan,
  HotelCandidate,
  HotelHubRecommendation,
  ParseResult,
  PoiInsightResponse,
  PoiItem,
  RecompileResult,
  RefineMessage,
  RefineResult,
  SpatialIsland,
  TimelineNode,
  TransportStrategy,
} from '~/shared/types/itinerary'

export interface PresetSummary {
  id: string
  title: string
  subtitle: string
  city: string
  days: number
  tag: string
  startTime: string
  pace: number
  rawText: string
  poiCount: number
}

export interface CompileLogEntry {
  id: number
  text: string
  tone: 'info' | 'ok' | 'warn'
}

export interface HistoryRecord {
  id: string
  createdAt: number
  updatedAt: number
  city: string
  days: number
  startTime: string
  pace: number
  rawInputText: string
  rawPois: PoiItem[]
  compiled: CompileResult
  mustVisitIds: string[]
  parkedIslandIds: string[]
  durationOverrides: Record<string, number>
  parserSource: ParseResult['parserSource']
  amapSource: ParseResult['amapSource']
  compileLogs: CompileLogEntry[]
  refineMessages: RefineMessage[]
}

const HISTORY_STORAGE_KEY = 'stc_compile_history_v1'
const MAX_HISTORY_RECORDS = 20

export const useItineraryStore = defineStore('itinerary', () => {
  const presets = ref<PresetSummary[]>([])
  const activePresetId = ref<string>('')
  const city = ref<string>('')
  const days = ref<number>(1)
  /** 0 = 全部多日总览；1..N = 聚焦第 N 天 */
  const activeDayIndex = ref<number>(1)
  const startTime = ref<string>('09:30')
  const startTimeEditedByUser = ref<boolean>(false)
  const pace = ref<number>(45)
  const transportStrategy = ref<TransportStrategy>('balanced')
  const startAnchor = ref<PoiItem | null>(null)
  const endAnchor = ref<PoiItem | null>(null)
  const dayHotels = ref<Record<number, PoiItem>>({})
  const anchorResolving = ref<boolean>(false)
  const hotelHub = ref<HotelHubRecommendation | null>(null)
  const hotelHubLoading = ref<boolean>(false)
  const showHotelHubOnMap = ref<boolean>(false)
  const rawInputText = ref<string>('')

  const rawPois = ref<PoiItem[]>([])
  const compiled = ref<CompileResult | null>(null)
  const mustVisitIds = ref<string[]>([])
  const parkedIslandIds = ref<string[]>([])
  const durationOverrides = ref<Record<string, number>>({})

  /** Before / After 对比视图模式：spiderweb（蜘蛛网）| compiled（空间编译后） */
  const compareMode = ref<'spiderweb' | 'compiled'>('compiled')
  /** 桌面端 / 手机端预览切换，共享同一套状态机 */
  const deviceView = ref<'desktop' | 'mobile'>('desktop')
  /** 当前选中的时间轴站点索引（相对当前显示天） */
  const activeNodeIndex = ref<number>(0)

  const lastChaosSummary = ref<string>('')
  const affectedNodes = ref<AffectedNodeRecord[]>([])
  const insertedPlanBs = ref<PoiItem[]>([])
  const activeChaosType = ref<ChaosEvent['type'] | null>(null)
  const parserSource = ref<ParseResult['parserSource']>('preset')
  const amapSource = ref<ParseResult['amapSource']>('local_dataset')

  const loading = ref<boolean>(false)
  const errorMsg = ref<string>('')

  // SSE 流式编译现场状态
  const isStreaming = ref<boolean>(false)
  const compileHudOpen = ref<boolean>(false)
  const pinCompileHud = ref<boolean>(false)
  const compileStage = ref<'idle' | 'intent' | 'align' | 'compile' | 'done'>('idle')
  const compileProgress = ref<number>(0)
  const compileStageMessage = ref<string>('')
  const compileLogs = ref<CompileLogEntry[]>([])
  const streamingPois = ref<PoiItem[]>([])
  let logSeq = 0
  let hudAutoCloseTimer: ReturnType<typeof setTimeout> | null = null

  // AI 意图澄清与“帮我写”状态
  const clarifyResult = ref<ClarifyResult | null>(null)
  const clarifying = ref<boolean>(false)
  const rewriting = ref<boolean>(false)

  // 编译后对话式纠错与增量微调状态
  const refineMessages = ref<RefineMessage[]>([])
  const refining = ref<boolean>(false)
  let msgSeq = 0

  // 历史记录（本地持久化，支持一键恢复完整地图/轨道/对话/编译日志）
  const historyRecords = ref<HistoryRecord[]>([])
  const activeHistoryId = ref<string>('')

  // 地点实景图与口碑印象缓存（按 poi.id 缓存）
  const poiInsights = ref<Record<string, PoiInsightResponse>>({})
  const poiInsightLoadingId = ref<string>('')
  const inflightInsights = new Map<string, Promise<PoiInsightResponse | null>>()

  const dayPlans = computed<DayPlan[]>(() => compiled.value?.dayPlans ?? [])

  const effectiveTimelineDayIndex = computed<number>(() => {
    if (dayPlans.value.length <= 1) return 1
    return activeDayIndex.value > 0 ? activeDayIndex.value : 1
  })

  const currentDayPlan = computed<DayPlan | null>(() => {
    if (dayPlans.value.length === 0) return null
    const idx = Math.min(dayPlans.value.length - 1, Math.max(0, effectiveTimelineDayIndex.value - 1))
    return dayPlans.value[idx] ?? null
  })

  const activeDayNodes = computed<TimelineNode[]>(() => {
    return currentDayPlan.value?.nodes ?? compiled.value?.nodes ?? []
  })

  const startTimeSuggestionReason = computed<string>(() => {
    if (startTimeEditedByUser.value) {
      return `已按你指定的 ${startTime.value} 重新排期，可随时微调`
    }
    if (currentDayPlan.value?.isExcursionDay) {
      return '本日含远郊专线车程，建议提早出发留足游览时间'
    }
    if (pace.value >= 65) {
      return '松弛慢游节奏，避开早高峰从容出发'
    }
    if (pace.value <= 30) {
      return '紧凑打卡节奏，早鸟出发可覆盖更多核心站点'
    }
    const firstNonAnchor = activeDayNodes.value.find(n => !n.poi.isAnchor)
    if (firstNonAnchor && firstNonAnchor.poi.openTime && firstNonAnchor.poi.openTime !== '00:00') {
      return `结合首站开门时间（${firstNonAnchor.poi.openTime}）与路网节奏动态建议`
    }
    return '结合当日景点开放时段与通勤节奏动态建议'
  })

  const retainedOutliers = computed<SpatialIsland[]>(() =>
    (compiled.value?.islands ?? []).filter(i => i.status === 'retained'),
  )

  const parkedIslands = computed<SpatialIsland[]>(() =>
    (compiled.value?.islands ?? []).filter(i => i.status === 'parked'),
  )

  function loadHistoryFromStorage() {
    if (!import.meta.client) return
    try {
      const raw = localStorage.getItem(HISTORY_STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        historyRecords.value = parsed.slice(0, MAX_HISTORY_RECORDS)
      }
    } catch {
      // ignore corrupted storage
    }
  }

  function persistHistoryToStorage() {
    if (!import.meta.client) return
    try {
      localStorage.setItem(
        HISTORY_STORAGE_KEY,
        JSON.stringify(historyRecords.value.slice(0, MAX_HISTORY_RECORDS)),
      )
    } catch {
      // ignore quota error
    }
  }

  function saveCurrentToHistory(options?: { updateActive?: boolean }) {
    if (!compiled.value) return
    const now = Date.now()
    const snapshot: HistoryRecord = {
      id: options?.updateActive && activeHistoryId.value
        ? activeHistoryId.value
        : `hist-${now}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: options?.updateActive && activeHistoryId.value
        ? (historyRecords.value.find(h => h.id === activeHistoryId.value)?.createdAt ?? now)
        : now,
      updatedAt: now,
      city: city.value || compiled.value.city,
      days: compiled.value.days,
      startTime: startTime.value,
      pace: pace.value,
      rawInputText: rawInputText.value,
      rawPois: rawPois.value.map(p => ({ ...p })),
      compiled: JSON.parse(JSON.stringify(compiled.value)) as CompileResult,
      mustVisitIds: [...mustVisitIds.value],
      parkedIslandIds: [...parkedIslandIds.value],
      durationOverrides: { ...durationOverrides.value },
      parserSource: parserSource.value,
      amapSource: amapSource.value,
      compileLogs: compileLogs.value.map(l => ({ ...l })),
      refineMessages: refineMessages.value.map(m => ({ ...m, changes: m.changes ? [...m.changes] : undefined })),
    }

    const filtered = historyRecords.value.filter(h => h.id !== snapshot.id)
    historyRecords.value = [snapshot, ...filtered].slice(0, MAX_HISTORY_RECORDS)
    activeHistoryId.value = snapshot.id
    persistHistoryToStorage()
  }

  function restoreFromHistory(recordId: string) {
    const rec = historyRecords.value.find(h => h.id === recordId)
    if (!rec) return
    activeHistoryId.value = rec.id
    activePresetId.value = ''
    clarifyResult.value = null
    errorMsg.value = ''
    city.value = rec.city
    days.value = rec.days
    startTime.value = rec.startTime
    pace.value = rec.pace
    rawInputText.value = rec.rawInputText
    rawPois.value = rec.rawPois.map(p => ({ ...p }))
    compiled.value = JSON.parse(JSON.stringify(rec.compiled)) as CompileResult
    mustVisitIds.value = [...rec.mustVisitIds]
    parkedIslandIds.value = [...rec.parkedIslandIds]
    durationOverrides.value = { ...rec.durationOverrides }
    parserSource.value = rec.parserSource
    amapSource.value = rec.amapSource
    compileLogs.value = rec.compileLogs.map(l => ({ ...l }))
    refineMessages.value = rec.refineMessages.map(m => ({ ...m, changes: m.changes ? [...m.changes] : undefined }))
    compileProgress.value = 100
    compileStage.value = 'done'
    compileStageMessage.value = `已从历史恢复 · ${rec.city} ${rec.days} 天（${rec.compiled.nodes.length} 站）`
    activeDayIndex.value = rec.days > 1 ? 0 : 1
    activeNodeIndex.value = 0
    compareMode.value = 'compiled'
    resetChaosState()
  }

  function deleteHistoryRecord(recordId: string) {
    historyRecords.value = historyRecords.value.filter(h => h.id !== recordId)
    if (activeHistoryId.value === recordId) {
      activeHistoryId.value = ''
    }
    persistHistoryToStorage()
  }

  function exitActiveItinerary() {
    activeHistoryId.value = ''
    activePresetId.value = ''
    city.value = ''
    days.value = 1
    activeDayIndex.value = 1
    activeNodeIndex.value = 0
    startTimeEditedByUser.value = false
    rawInputText.value = ''
    rawPois.value = []
    compiled.value = null
    mustVisitIds.value = []
    parkedIslandIds.value = []
    durationOverrides.value = {}
    clarifyResult.value = null
    compileLogs.value = []
    refineMessages.value = []
    compileHudOpen.value = false
    compileStage.value = 'idle'
    compileProgress.value = 0
    compileStageMessage.value = ''
    startAnchor.value = null
    endAnchor.value = null
    dayHotels.value = {}
    hotelHub.value = null
    showHotelHubOnMap.value = false
    errorMsg.value = ''
    resetChaosState()
  }

  function clearHistory() {
    historyRecords.value = []
    activeHistoryId.value = ''
    persistHistoryToStorage()
  }

  function pushLog(text: string, tone: CompileLogEntry['tone'] = 'info') {
    compileLogs.value = [
      ...compileLogs.value.slice(-11),
      { id: ++logSeq, text, tone },
    ]
  }

  function resetChaosState() {
    lastChaosSummary.value = ''
    affectedNodes.value = []
    insertedPlanBs.value = []
    activeChaosType.value = null
  }

  function applyParsedResult(parsed: ParseResult) {
    city.value = parsed.city
    days.value = parsed.days || 1
    startTime.value = parsed.startTime
    startTimeEditedByUser.value = false
    pace.value = parsed.pace
    rawPois.value = parsed.pois
    parserSource.value = parsed.parserSource
    amapSource.value = parsed.amapSource
    mustVisitIds.value = parsed.pois.filter(p => p.mustVisit).map(p => p.id)
    parkedIslandIds.value = []
    durationOverrides.value = {}
    startAnchor.value = null
    endAnchor.value = null
    dayHotels.value = {}
    hotelHub.value = null
    showHotelHubOnMap.value = false
    resetChaosState()
  }

  async function fetchPresets() {
    const res = await $fetch<{ presets: PresetSummary[] }>('/api/presets')
    presets.value = res.presets
  }

  async function loadPreset(presetId: string) {
    loading.value = true
    errorMsg.value = ''
    clarifyResult.value = null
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
      await compileCurrent(false)
      activeDayIndex.value = (compiled.value?.days ?? 1) > 1 ? 0 : 1
      if (compiled.value) {
        refineMessages.value = [{
          id: `msg-${++msgSeq}`,
          role: 'assistant',
          text: `已载入「${presetMeta?.title || parsed.city}」（${compiled.value.days} 天共 ${compiled.value.nodes.length} 站）。想删减站点、增补美食或调整节奏，直接在下方告诉我即可微调。`,
        }]
        saveCurrentToHistory()
      }
    } catch (err) {
      errorMsg.value = err instanceof Error ? err.message : '加载预设场景失败'
    } finally {
      loading.value = false
    }
  }

  /** 检查是否需要弹出意图澄清卡；forceOpen=true 时无论输入长短都主动打开 */
  async function requestClarify(text: string, forceOpen = false): Promise<boolean> {
    const trimmed = text.trim()
    if (!trimmed) {
      errorMsg.value = '请先输入目的地或初步想法，例如「我想去成都玩三天」'
      return false
    }
    clarifying.value = true
    errorMsg.value = ''
    try {
      const res = await $fetch<ClarifyResult>('/api/clarify', {
        method: 'POST',
        body: { text: trimmed, mode: forceOpen ? 'rewrite' : 'clarify' },
      })
      // 提前同步识别到的城市、天数与出发时间，避免下方控件仍显示上一次的旧值
      city.value = res.city
      days.value = res.days
      startTime.value = res.startTime
      pace.value = res.pace
      if (forceOpen || res.needsClarification) {
        clarifyResult.value = res
        return true
      }
      clarifyResult.value = null
      return false
    } catch {
      return false
    } finally {
      clarifying.value = false
    }
  }

  /** AI 帮我写：必须基于用户已有输入进行扩写，空输入不擅自捏造城市 */
  async function rewritePromptWithAI() {
    const seed = rawInputText.value.trim()
    if (!seed) {
      errorMsg.value = '请先输入目的地或一句话想法（例如「成都三天」），再使用 AI 帮写'
      return
    }
    rewriting.value = true
    errorMsg.value = ''
    try {
      const res = await $fetch<ClarifyResult>('/api/clarify', {
        method: 'POST',
        body: { text: seed, mode: 'rewrite' },
      })
      if (res.suggestedPrompt) {
        rawInputText.value = res.suggestedPrompt
        city.value = res.city
        days.value = res.days
        startTime.value = res.startTime
        pace.value = res.pace
      }
    } catch (err) {
      errorMsg.value = err instanceof Error ? err.message : 'AI 帮写失败，请重试'
    } finally {
      rewriting.value = false
    }
  }

  function dismissClarify() {
    clarifyResult.value = null
  }

  function togglePinCompileHud() {
    pinCompileHud.value = !pinCompileHud.value
    if (pinCompileHud.value && hudAutoCloseTimer) {
      clearTimeout(hudAutoCloseTimer)
      hudAutoCloseTimer = null
    }
  }

  function openCompileHud() {
    if (hudAutoCloseTimer) {
      clearTimeout(hudAutoCloseTimer)
      hudAutoCloseTimer = null
    }
    compileHudOpen.value = true
  }

  function closeCompileHud() {
    if (hudAutoCloseTimer) {
      clearTimeout(hudAutoCloseTimer)
      hudAutoCloseTimer = null
    }
    compileHudOpen.value = false
  }

  function buildBackfilledPrompt(
    originalText: string,
    targetCity: string,
    clarification: ClarificationSelection,
  ): string {
    const parts: string[] = []
    const d = clarification.days ?? days.value
    const p = clarification.pace ?? pace.value
    const paceText = p <= 30 ? '特种兵紧凑节奏' : p >= 65 ? '松弛慢游节奏' : '均衡节奏'
    parts.push(`${targetCity || originalText.trim()} · ${d}天行程（${startTime.value}出发，${paceText}）`)
    if (clarification.companion) parts.push(`同行：${clarification.companion}`)
    if (clarification.anchors?.length) parts.push(`必去锚点：${clarification.anchors.join('、')}`)
    if (clarification.preferences?.length) parts.push(`偏好约束：${clarification.preferences.join('、')}`)
    if (clarification.extraNote?.trim()) parts.push(`补充要求：${clarification.extraNote.trim()}`)
    return parts.join('；')
  }

  /** SSE 流式解析 + 高德并发对齐 + 时空编译 */
  async function streamCompileFromInput(
    text: string,
    imageDataUrl?: string,
    clarification?: ClarificationSelection,
  ) {
    const resolvedCity = clarifyResult.value?.city || city.value
    if (clarification) {
      if (clarification.days) days.value = clarification.days
      if (typeof clarification.pace === 'number') pace.value = clarification.pace
      if (resolvedCity) city.value = resolvedCity
      // 立刻将确认后的澄清参数回填到输入框，让用户清楚看到已生效的编译源码
      rawInputText.value = buildBackfilledPrompt(text, resolvedCity, clarification)
    } else {
      rawInputText.value = text
    }

    if (hudAutoCloseTimer) {
      clearTimeout(hudAutoCloseTimer)
      hudAutoCloseTimer = null
    }
    loading.value = true
    isStreaming.value = true
    compileHudOpen.value = true
    errorMsg.value = ''
    clarifyResult.value = null
    activePresetId.value = ''
    compileStage.value = 'intent'
    compileProgress.value = 8
    compileStageMessage.value = '正在启动时空编译流水线...'
    compileLogs.value = []
    streamingPois.value = []
    pushLog('▶ 启动流式解析与高德空间对齐...', 'info')

    try {
      const response = await fetch('/api/compile-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          imageDataUrl,
          daysHint: clarification?.days,
          clarification,
        }),
      })

      if (!response.ok || !response.body) {
        throw new Error(`流式编译请求失败 (${response.status})`)
      }

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      const handleEvent = (ev: CompileStreamEvent) => {
        if (ev.type === 'stage') {
          compileStage.value = ev.stage
          compileProgress.value = Math.max(compileProgress.value, ev.progress)
          compileStageMessage.value = ev.message
          if (ev.stage === 'compile') {
            pushLog(`⚙ ${ev.message}`, 'info')
          }
        } else if (ev.type === 'intent') {
          city.value = ev.city
          days.value = ev.days
          startTime.value = ev.startTime
          pace.value = ev.pace
          parserSource.value = ev.parserSource
          compileProgress.value = Math.max(compileProgress.value, 28)
          pushLog(
            `✦ 意图锁定：${ev.city} · ${ev.days} 天行程 · 提取 ${ev.candidateCount} 个候选地标`,
            'ok',
          )
        } else if (ev.type === 'poi_aligned') {
          streamingPois.value = [...streamingPois.value, ev.poi]
          amapSource.value = ev.source
          pushLog(
            `✓ 落点 ${streamingPois.value.length}/${ev.total}：${ev.poi.name}（${ev.poi.district}）`,
            'ok',
          )
        } else if (ev.type === 'poi_missed') {
          pushLog(`⚠ 未匹配坐标：${ev.name}（已跳过）`, 'warn')
        } else if (ev.type === 'complete') {
          applyParsedResult(ev.parsed)
          compiled.value = ev.compiled
          days.value = ev.compiled.days
          activeDayIndex.value = ev.compiled.days > 1 ? 0 : 1
          activeNodeIndex.value = 0
          compareMode.value = 'compiled'
          compileStage.value = 'done'
          compileProgress.value = 100
          compileStageMessage.value = `编译完成 · ${ev.compiled.days} 天共 ${ev.compiled.nodes.length} 站（耗时 ${ev.compiled.compileTimeMs}ms）`
          pushLog(
            `★ 编译完成：${ev.compiled.days} 天 ${ev.compiled.nodes.length} 站，节省通勤 ${ev.compiled.savedTravelMin} 分钟`,
            'ok',
          )
          const daySummaries = ev.compiled.dayPlans
            .map(dp => `D${dp.dayIndex}(${dp.nodes.length}站)`)
            .join(' · ')
          refineMessages.value = [{
            id: `msg-${++msgSeq}`,
            role: 'assistant',
            text: `已编译「${ev.compiled.city} · ${ev.compiled.days} 天」共 ${ev.compiled.nodes.length} 站（${daySummaries}），累计节省在途 ${ev.compiled.savedTravelMin} 分钟。如果有写得不准的地方、想增删景点或补充酒店/人群约束，直接在下面告诉我！`,
            changes: ev.compiled.dayPlans.map(dp => `${dp.title}（${dp.nodes.map(n => n.poi.name).slice(0, 3).join('、')}${dp.nodes.length > 3 ? '等' : ''}）`),
          }]
          saveCurrentToHistory()
        } else if (ev.type === 'error') {
          errorMsg.value = ev.message
          pushLog(`✕ ${ev.message}`, 'warn')
        }
      }

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const parts = buffer.split('\n\n')
        buffer = parts.pop() ?? ''
        for (const chunk of parts) {
          const line = chunk.trim()
          if (!line.startsWith('data:')) continue
          const jsonStr = line.slice(5).trim()
          if (!jsonStr) continue
          try {
            handleEvent(JSON.parse(jsonStr) as CompileStreamEvent)
          } catch {
            // ignore malformed chunk
          }
        }
      }
    } catch (err) {
      errorMsg.value = err instanceof Error ? err.message : '流式时空编译失败'
    } finally {
      loading.value = false
      isStreaming.value = false
      streamingPois.value = []
      // 若用户未固定保留解析进度面板，2.5 秒后自动收起到日志入口按钮（随时可再次打开查看）
      if (!pinCompileHud.value) {
        hudAutoCloseTimer = setTimeout(() => {
          if (!pinCompileHud.value && !isStreaming.value) {
            compileHudOpen.value = false
          }
        }, 2500)
      }
    }
  }

  /** 直接流式编译入口（不再隐式拦截进入“澄清中”；澄清卡由用户主动点击触发） */
  async function parseFromInput(
    text: string,
    imageDataUrl?: string,
    options?: { clarification?: ClarificationSelection },
  ) {
    const trimmed = text.trim()
    if (!trimmed && !imageDataUrl) {
      errorMsg.value = '请先输入目的地/行程想法或上传截图后再编译'
      return
    }
    rawInputText.value = text
    await streamCompileFromInput(text, imageDataUrl, options?.clarification)
  }

  async function compileCurrent(
    preserveOrder = false,
    dayAssignments?: Record<string, number>,
  ) {
    if (rawPois.value.length === 0) return
    loading.value = true
    errorMsg.value = ''
    try {
      const targetPois = preserveOrder && compiled.value
        ? compiled.value.nodes.map(n => n.poi)
        : rawPois.value

      let resolvedAssignments = dayAssignments
      if (preserveOrder && !resolvedAssignments && compiled.value) {
        resolvedAssignments = {}
        for (const node of compiled.value.nodes) {
          resolvedAssignments[node.poi.id] = node.dayIndex
        }
      }

      const prevCompiled = compiled.value
      const result = await $fetch<CompileResult>('/api/compile', {
        method: 'POST',
        body: {
          city: city.value,
          days: days.value,
          pois: targetPois,
          startTime: startTime.value,
          pace: pace.value,
          transportStrategy: transportStrategy.value,
          startAnchor: startAnchor.value ?? undefined,
          endAnchor: endAnchor.value ?? undefined,
          dayHotels: Object.keys(dayHotels.value).length > 0 ? dayHotels.value : undefined,
          preserveOrder,
          durationOverrides: durationOverrides.value,
          mustVisitIds: mustVisitIds.value,
          parkedIslandIds: parkedIslandIds.value,
          dayAssignments: resolvedAssignments,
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
        result.savedTransportCostYuan = Math.max(
          0,
          (prevCompiled.rawMetrics.totalTransportCostYuan ?? 0) - (result.compiledMetrics.totalTransportCostYuan ?? 0),
        )
      } else {
        resetChaosState()
      }
      compiled.value = result
      days.value = result.days
      if (result.days <= 1) {
        activeDayIndex.value = 1
      } else if (activeDayIndex.value > result.days) {
        activeDayIndex.value = 0
      }
      if (activeNodeIndex.value >= activeDayNodes.value.length) {
        activeNodeIndex.value = Math.max(0, activeDayNodes.value.length - 1)
      }
    } catch (err) {
      errorMsg.value = err instanceof Error ? err.message : '时空编译失败'
    } finally {
      loading.value = false
    }
  }

  async function setStartTime(nextTime: string) {
    if (!nextTime || startTime.value === nextTime) return
    startTime.value = nextTime
    startTimeEditedByUser.value = true
    if (compiled.value) {
      await compileCurrent(false)
    }
  }

  async function setDays(newDays: number) {
    const clamped = Math.min(14, Math.max(1, Math.round(newDays)))
    if (clamped === days.value) return
    days.value = clamped
    await compileCurrent(false)
    activeDayIndex.value = clamped > 1 ? 0 : 1
  }

  /** 切换出行策略：省钱 / 均衡 / 省力 */
  async function setTransportStrategy(strategy: TransportStrategy) {
    if (transportStrategy.value === strategy) return
    transportStrategy.value = strategy
    if (compiled.value) {
      await compileCurrent(false)
      if (hotelHub.value) {
        void fetchHotelHub()
      }
    }
  }

  /** 解析并设置起点/终点硬锚点（高铁站/机场/酒店） */
  async function setAnchorByQuery(role: 'start' | 'end', query: string) {
    const trimmed = query.trim()
    if (!trimmed) return
    anchorResolving.value = true
    errorMsg.value = ''
    try {
      const res = await $fetch<{ poi: PoiItem }>('/api/anchor-resolve', {
        method: 'POST',
        body: {
          query: trimmed,
          city: city.value || compiled.value?.city || '上海',
          role,
        },
      })
      if (role === 'start') startAnchor.value = res.poi
      else endAnchor.value = res.poi
      if (compiled.value) {
        await compileCurrent(false)
      }
    } catch (err) {
      errorMsg.value = err instanceof Error ? err.message : `未能识别「${trimmed}」`
    } finally {
      anchorResolving.value = false
    }
  }

  const activeHotelAnchorId = computed<string>(() => {
    const totalDays = Math.max(1, days.value)
    const first = dayHotels.value[1]
    if (!first) return ''
    for (let d = 1; d <= totalDays; d++) {
      if (dayHotels.value[d]?.id !== first.id) return ''
    }
    return first.id
  })

  function hotelCandidateToPoi(hotel: HotelCandidate): PoiItem {
    return {
      id: hotel.id,
      name: hotel.name,
      city: city.value || compiled.value?.city || '上海',
      district: hotel.district,
      address: hotel.address,
      location: hotel.location,
      category: 'business',
      indoor: true,
      openTime: '00:00',
      closeTime: '23:59',
      durationMin: 15,
      tags: ['住店锚点'],
      rating: hotel.rating,
      cost: hotel.cost,
      anchorScope: 'daily',
    }
  }

  /** 将推荐酒店设为全程所有晚的住店锚点（再次点击同一酒店则取消），或指定给某一天（targetDay > 0） */
  async function setHotelAsAnchor(hotel: HotelCandidate, targetDay = 0): Promise<'set' | 'cleared'> {
    if (targetDay > 0) {
      const next = { ...dayHotels.value }
      if (next[targetDay]?.id === hotel.id) {
        delete next[targetDay]
        dayHotels.value = next
        if (compiled.value) await compileCurrent(false)
        return 'cleared'
      }
      next[targetDay] = hotelCandidateToPoi(hotel)
      dayHotels.value = next
      if (compiled.value) await compileCurrent(false)
      return 'set'
    }

    if (activeHotelAnchorId.value === hotel.id) {
      dayHotels.value = {}
      if (compiled.value) await compileCurrent(false)
      return 'cleared'
    }

    const totalDays = Math.max(1, days.value)
    const poi = hotelCandidateToPoi(hotel)
    const next: Record<number, PoiItem> = {}
    for (let d = 1; d <= totalDays; d++) {
      next[d] = poi
    }
    dayHotels.value = next
    if (compiled.value) await compileCurrent(false)
    return 'set'
  }

  /** 解析自定义酒店名并绑定到全程（targetDay=0）或指定某晚（targetDay>0） */
  async function setCustomHotelByQuery(query: string, targetDay = 0): Promise<PoiItem | null> {
    const trimmed = query.trim()
    if (!trimmed) return null
    anchorResolving.value = true
    errorMsg.value = ''
    try {
      const res = await $fetch<{ poi: PoiItem }>('/api/anchor-resolve', {
        method: 'POST',
        body: {
          query: trimmed,
          city: city.value || compiled.value?.city || '上海',
          role: 'end',
        },
      })
      const hotelPoi: PoiItem = {
        ...res.poi,
        id: `custom-hotel-${res.poi.id}`,
        tags: ['住店锚点'],
        anchorScope: 'daily',
      }
      const next = { ...dayHotels.value }
      if (targetDay > 0) {
        next[targetDay] = hotelPoi
      } else {
        const totalDays = Math.max(1, days.value)
        for (let d = 1; d <= totalDays; d++) {
          next[d] = hotelPoi
        }
      }
      dayHotels.value = next
      if (compiled.value) await compileCurrent(false)
      return hotelPoi
    } catch (err) {
      errorMsg.value = err instanceof Error ? err.message : `未能识别酒店「${trimmed}」`
      return null
    } finally {
      anchorResolving.value = false
    }
  }

  /** 直接绑定已解析坐标的起点/终点锚点（用于联想下拉即点即用） */
  async function setAnchorPoi(role: 'start' | 'end', poi: PoiItem) {
    const anchorPoi: PoiItem = {
      ...poi,
      id: `anchor-${role}-${poi.id}`,
      isAnchor: role,
      anchorScope: 'trip',
      openTime: '00:00',
      closeTime: '23:59',
      durationMin: 15,
    }
    if (role === 'start') startAnchor.value = anchorPoi
    else endAnchor.value = anchorPoi
    if (compiled.value) {
      await compileCurrent(false)
    }
  }

  /** 直接绑定联想选中的自定义酒店（免二次解析，即点即用） */
  async function setCustomHotelPoi(poi: PoiItem, targetDay = 0): Promise<PoiItem> {
    const hotelPoi: PoiItem = {
      ...poi,
      id: `custom-hotel-${poi.id}`,
      category: 'business',
      indoor: true,
      openTime: '00:00',
      closeTime: '23:59',
      durationMin: 15,
      tags: ['住店锚点'],
      anchorScope: 'daily',
    }
    const next = { ...dayHotels.value }
    if (targetDay > 0) {
      next[targetDay] = hotelPoi
    } else {
      const totalDays = Math.max(1, days.value)
      for (let d = 1; d <= totalDays; d++) {
        next[d] = hotelPoi
      }
    }
    dayHotels.value = next
    if (compiled.value) await compileCurrent(false)
    return hotelPoi
  }

  async function clearDayHotel(dayIndex?: number) {
    if (typeof dayIndex === 'number') {
      const next = { ...dayHotels.value }
      delete next[dayIndex]
      dayHotels.value = next
    } else {
      dayHotels.value = {}
    }
    if (compiled.value) await compileCurrent(false)
  }

  async function clearAnchor(role: 'start' | 'end') {
    if (role === 'start') startAnchor.value = null
    else endAnchor.value = null
    if (compiled.value) {
      await compileCurrent(false)
    }
  }

  /** 在两站之间插入顺路走廊检索到的餐厅/咖啡馆 */
  async function insertCorridorPoi(dayIndex: number, afterIndex: number, poi: PoiItem) {
    if (!compiled.value) return
    const targetPlan = compiled.value.dayPlans.find(dp => dp.dayIndex === dayIndex)
    if (!targetPlan) return
    const dayPois = targetPlan.nodes.map(n => n.poi).filter(p => !p.isAnchor)
    // 计算不含起点锚点时的插入位
    const hasStartAnchor = Boolean(targetPlan.nodes[0]?.poi.isAnchor === 'start')
    const insertIdx = Math.max(0, Math.min(dayPois.length, hasStartAnchor ? afterIndex : afterIndex + 1))
    const nextDayPois = [
      ...dayPois.slice(0, insertIdx),
      poi,
      ...dayPois.slice(insertIdx),
    ]
    if (!rawPois.value.some(p => p.id === poi.id)) {
      rawPois.value = [...rawPois.value, poi]
    }
    await reorderDayNodes(dayIndex, nextDayPois)
  }

  /** 空间重心反推最优住店热区 */
  async function fetchHotelHub() {
    const activePois = (compiled.value?.nodes ?? []).map(n => n.poi).filter(p => !p.isAnchor)
    if (activePois.length === 0) return
    hotelHubLoading.value = true
    try {
      const res = await $fetch<{ hub: HotelHubRecommendation | null }>('/api/hotel-hub', {
        method: 'POST',
        body: {
          city: city.value || compiled.value?.city || '上海',
          pois: activePois,
          strategy: transportStrategy.value,
        },
      })
      hotelHub.value = res.hub
    } catch {
      hotelHub.value = null
    } finally {
      hotelHubLoading.value = false
    }
  }

  async function toggleHotelHubOnMap() {
    if (!hotelHub.value && !hotelHubLoading.value) {
      await fetchHotelHub()
    }
    if (hotelHub.value) {
      showHotelHubOnMap.value = !showHotelHubOnMap.value
    }
  }

  /** 一键将远郊跨区点拆成独立新一天（非暴力解法 1） */
  async function splitOutliersToNewDay() {
    const nextDays = Math.min(14, Math.max(2, days.value + 1))
    if (nextDays === days.value) return
    days.value = nextDays
    await compileCurrent(false)
    activeDayIndex.value = 0
  }

  /** 锁定 / 解锁某站为 🔒 必去锚点（非暴力解法 2） */
  async function toggleMustVisit(poiId: string) {
    const exists = mustVisitIds.value.includes(poiId)
    mustVisitIds.value = exists
      ? mustVisitIds.value.filter(id => id !== poiId)
      : [...mustVisitIds.value, poiId]
    // 锁定必去时若原本在暂存备选池，一并拉回
    if (!exists) {
      parkedIslandIds.value = parkedIslandIds.value.filter(id => id !== poiId)
    }
    rawPois.value = rawPois.value.map(p =>
      p.id === poiId ? { ...p, mustVisit: !exists } : p,
    )
    await compileCurrent(false)
  }

  async function lockAllRetainedOutliers() {
    const ids = retainedOutliers.value.map(i => i.poi.id)
    if (ids.length === 0) return
    mustVisitIds.value = Array.from(new Set([...mustVisitIds.value, ...ids]))
    rawPois.value = rawPois.value.map(p =>
      ids.includes(p.id) ? { ...p, mustVisit: true } : p,
    )
    await compileCurrent(false)
  }

  /** 主动将某远郊点暂存至“下次再去”备选池（非暴力解法 3，可随时放回） */
  async function parkIsland(poiId: string) {
    if (parkedIslandIds.value.includes(poiId)) return
    parkedIslandIds.value = [...parkedIslandIds.value, poiId]
    mustVisitIds.value = mustVisitIds.value.filter(id => id !== poiId)
    rawPois.value = rawPois.value.map(p =>
      p.id === poiId ? { ...p, mustVisit: false } : p,
    )
    await compileCurrent(false)
  }

  async function parkAllRetainedOutliers() {
    const ids = retainedOutliers.value.map(i => i.poi.id)
    if (ids.length === 0) return
    parkedIslandIds.value = Array.from(new Set([...parkedIslandIds.value, ...ids]))
    mustVisitIds.value = mustVisitIds.value.filter(id => !ids.includes(id))
    await compileCurrent(false)
  }

  async function unparkIsland(poiId: string) {
    parkedIslandIds.value = parkedIslandIds.value.filter(id => id !== poiId)
    await compileCurrent(false)
  }

  /** 兼容方法：在备选池与主线间切换 */
  async function toggleIslandInclusion(poiId: string) {
    if (parkedIslandIds.value.includes(poiId)) {
      await unparkIsland(poiId)
    } else {
      await parkIsland(poiId)
    }
  }

  async function reorderDayNodes(dayIndex: number, newOrderedDayPois: PoiItem[]) {
    if (!compiled.value) return
    const dayAssignments: Record<string, number> = {}
    const flattened: PoiItem[] = []

    for (const plan of compiled.value.dayPlans) {
      const list = plan.dayIndex === dayIndex
        ? newOrderedDayPois
        : plan.nodes.map(n => n.poi)
      for (const poi of list) {
        flattened.push(poi)
        dayAssignments[poi.id] = plan.dayIndex
      }
    }

    compiled.value = {
      ...compiled.value,
      nodes: flattened.map((poi, idx) => ({
        ...(compiled.value!.nodes[idx] ?? compiled.value!.nodes[0]!),
        poi,
        dayIndex: dayAssignments[poi.id] ?? 1,
      })),
    }
    await compileCurrent(true, dayAssignments)
  }

  async function updateNodeDuration(poiId: string, durationMin: number) {
    durationOverrides.value = {
      ...durationOverrides.value,
      [poiId]: Math.max(15, Math.min(240, Math.round(durationMin))),
    }
    await compileCurrent(true)
  }

  /** 对话式增量微调：让用户直接纠偏、增删景点、改天数或补充约束 */
  async function refineWithChat(instruction: string) {
    const trimmed = instruction.trim()
    if (!trimmed || !compiled.value) return
    refining.value = true
    errorMsg.value = ''

    refineMessages.value = [
      ...refineMessages.value,
      { id: `msg-${++msgSeq}`, role: 'user', text: trimmed },
    ]

    try {
      const res = await $fetch<RefineResult>('/api/refine', {
        method: 'POST',
        body: {
          instruction: trimmed,
          city: city.value || compiled.value.city,
          days: days.value,
          startTime: startTime.value,
          pace: pace.value,
          currentPois: rawPois.value.length > 0 ? rawPois.value : compiled.value.nodes.map(n => n.poi),
          history: refineMessages.value.slice(-6).map(m => ({ role: m.role, text: m.text })),
        },
      })

      city.value = res.city
      days.value = res.days
      startTime.value = res.startTime
      pace.value = res.pace
      rawPois.value = res.pois
      mustVisitIds.value = res.pois.filter(p => p.mustVisit).map(p => p.id)
      compiled.value = res.compiled
      amapSource.value = res.amapSource
      parserSource.value = res.parserSource
      resetChaosState()
      if (res.compiled.days <= 1) {
        activeDayIndex.value = 1
      } else if (activeDayIndex.value > res.compiled.days) {
        activeDayIndex.value = 0
      }

      // 同步追加变更到需求框，保持所见即所得
      if (rawInputText.value.trim() && !rawInputText.value.includes(trimmed)) {
        rawInputText.value = `${rawInputText.value.trim()}\n补充调整：${trimmed}`
      }

      refineMessages.value = [
        ...refineMessages.value,
        {
          id: `msg-${++msgSeq}`,
          role: 'assistant',
          text: res.reply,
          changes: res.changes,
        },
      ]
      saveCurrentToHistory({ updateActive: true })
    } catch (err) {
      const msg = err instanceof Error ? err.message : '对话微调失败，请重试'
      errorMsg.value = msg
      refineMessages.value = [
        ...refineMessages.value,
        { id: `msg-${++msgSeq}`, role: 'assistant', text: `微调未能完成：${msg}` },
      ]
    } finally {
      refining.value = false
    }
  }

  async function triggerChaos(event: ChaosEvent) {
    if (!compiled.value) return
    loading.value = true
    errorMsg.value = ''
    const targetDayIndex = event.dayIndex ?? effectiveTimelineDayIndex.value
    try {
      const res = await $fetch<RecompileResult>('/api/recompile', {
        method: 'POST',
        body: {
          compiled: compiled.value,
          event: {
            ...event,
            dayIndex: targetDayIndex,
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

  function hydratePoiVisualsInState(poiId: string, insight: PoiInsightResponse) {
    const patchPoi = (p: PoiItem) => {
      if (p.id !== poiId) return
      if (insight.photos.length > 0) p.photos = insight.photos
      if (insight.rating) p.rating = insight.rating
      if (insight.cost) p.cost = insight.cost
      if (insight.openTimeDesc) p.openTimeDesc = insight.openTimeDesc
    }
    rawPois.value.forEach(patchPoi)
    if (compiled.value) {
      compiled.value.nodes.forEach(n => patchPoi(n.poi))
      compiled.value.dayPlans.forEach(dp => dp.nodes.forEach(n => patchPoi(n.poi)))
    }
  }

  async function fetchPoiInsight(node: TimelineNode): Promise<PoiInsightResponse | null> {
    const poiId = node.poi.id
    const cached = poiInsights.value[poiId]
    if (cached) return cached

    const existing = inflightInsights.get(poiId)
    if (existing) return existing

    poiInsightLoadingId.value = poiId
    const promise = $fetch<PoiInsightResponse>('/api/poi-insight', {
      method: 'POST',
      body: {
        poi: node.poi,
        arrivalText: node.arrivalText,
      },
    })
      .then((res) => {
        poiInsights.value = { ...poiInsights.value, [poiId]: res }
        hydratePoiVisualsInState(poiId, res)
        return res
      })
      .catch(() => null)
      .finally(() => {
        inflightInsights.delete(poiId)
        if (poiInsightLoadingId.value === poiId) {
          poiInsightLoadingId.value = ''
        }
      })

    inflightInsights.set(poiId, promise)
    return promise
  }

  /** 将高德真实打车估价（taxi_cost）无缝回填到对应路段，并重算单日与总交通费 */
  function applyAmapTaxiCosts(costsByEdgeId: Record<string, number>) {
    if (!compiled.value) return
    let changed = false

    const patchNodes = (list: TimelineNode[]) => {
      for (const n of list) {
        if (!n.legToNext || n.legToNext.mode !== 'drive') continue
        const edgeId = `${n.legToNext.fromId}->${n.legToNext.toId}`
        const realCost = costsByEdgeId[edgeId]
        if (typeof realCost === 'number' && realCost > 0 && (n.legToNext.costYuan !== realCost || n.legToNext.costSource !== 'amap')) {
          n.legToNext.costYuan = realCost
          n.legToNext.costSource = 'amap'
          changed = true
        }
      }
    }

    for (const dp of compiled.value.dayPlans) {
      patchNodes(dp.nodes)
      dp.metrics.totalTransportCostYuan = dp.nodes.reduce((s, n) => s + (n.legToNext?.costYuan ?? 0), 0)
    }
    patchNodes(compiled.value.nodes)

    if (changed) {
      compiled.value.compiledMetrics.totalTransportCostYuan = compiled.value.dayPlans.reduce(
        (s, dp) => s + (dp.metrics.totalTransportCostYuan ?? 0),
        0,
      )
      compiled.value.savedTransportCostYuan = Math.max(
        0,
        (compiled.value.rawMetrics.totalTransportCostYuan ?? 0) - compiled.value.compiledMetrics.totalTransportCostYuan,
      )
    }
  }

  return {
    presets,
    activePresetId,
    city,
    days,
    activeDayIndex,
    effectiveTimelineDayIndex,
    dayPlans,
    currentDayPlan,
    activeDayNodes,
    retainedOutliers,
    parkedIslands,
    startTime,
    startTimeEditedByUser,
    startTimeSuggestionReason,
    pace,
    transportStrategy,
    startAnchor,
    endAnchor,
    dayHotels,
    activeHotelAnchorId,
    anchorResolving,
    hotelHub,
    hotelHubLoading,
    showHotelHubOnMap,
    rawInputText,
    rawPois,
    compiled,
    mustVisitIds,
    parkedIslandIds,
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
    isStreaming,
    compileHudOpen,
    pinCompileHud,
    compileStage,
    compileProgress,
    compileStageMessage,
    compileLogs,
    streamingPois,
    clarifyResult,
    clarifying,
    rewriting,
    refineMessages,
    refining,
    historyRecords,
    activeHistoryId,
    poiInsights,
    poiInsightLoadingId,
    fetchPoiInsight,
    applyAmapTaxiCosts,
    fetchPresets,
    loadPreset,
    loadHistoryFromStorage,
    restoreFromHistory,
    exitActiveItinerary,
    deleteHistoryRecord,
    clearHistory,
    requestClarify,
    rewritePromptWithAI,
    dismissClarify,
    togglePinCompileHud,
    openCompileHud,
    closeCompileHud,
    streamCompileFromInput,
    parseFromInput,
    refineWithChat,
    compileCurrent,
    setStartTime,
    setDays,
    setTransportStrategy,
    setAnchorByQuery,
    setAnchorPoi,
    setHotelAsAnchor,
    setCustomHotelByQuery,
    setCustomHotelPoi,
    clearDayHotel,
    clearAnchor,
    insertCorridorPoi,
    fetchHotelHub,
    toggleHotelHubOnMap,
    splitOutliersToNewDay,
    toggleMustVisit,
    lockAllRetainedOutliers,
    parkIsland,
    parkAllRetainedOutliers,
    unparkIsland,
    toggleIslandInclusion,
    reorderDayNodes,
    updateNodeDuration,
    triggerChaos,
    resetChaosState,
  }
})
