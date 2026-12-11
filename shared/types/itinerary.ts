export interface GeoPoint {
  lng: number
  lat: number
}

export type PoiCategory =
  | 'culture'
  | 'food'
  | 'cafe'
  | 'landmark'
  | 'shopping'
  | 'nature'
  | 'business'
  | 'nightlife'

export interface PoiReviewHighlight {
  author: string
  tag: string
  text: string
  tone?: 'praise' | 'tip'
}

export interface PoiInsightResponse {
  poiId: string
  photos: string[]
  rating?: string
  cost?: string
  openTimeDesc?: string
  atmosphere: string
  timeSlotTip: string
  reviews: PoiReviewHighlight[]
  source: 'amap_llm' | 'amap_local' | 'local'
}

export interface PoiItem {
  id: string
  name: string
  city: string
  district: string
  address: string
  location: GeoPoint
  category: PoiCategory
  indoor: boolean
  /** 营业开始时间，格式 HH:MM */
  openTime: string
  /** 营业结束时间，格式 HH:MM */
  closeTime: string
  /** 建议停留时长（分钟） */
  durationMin: number
  tags: string[]
  mustVisit?: boolean
  note?: string
  aliases?: string[]
  /** 高德实景图片 URL 列表 */
  photos?: string[]
  /** 高德评分（如 "4.8"） */
  rating?: string
  /** 人均消费（如 "68"） */
  cost?: string
  /** 营业时间详细说明 */
  openTimeDesc?: string
  /** 是否为行程起终点硬约束锚点 */
  isAnchor?: 'start' | 'end'
  /** 锚点作用域：daily=每日早出晚归（如酒店），trip=仅首日起点/末日终点（如机场/高铁站） */
  anchorScope?: 'trip' | 'daily'
  source?: 'preset' | 'amap_mcp' | 'llm_fallback' | 'plan_b'
  isPlanB?: boolean
  replacesPoiId?: string
  planBReason?: string
}

export type TransportMode = 'walk' | 'transit' | 'drive'
export type TransportStrategy = 'budget' | 'balanced' | 'comfort'
export type SeverityLevel = 'smooth' | 'moderate' | 'congested'

export interface DayWeatherForecast {
  date: string
  dayWeather: string
  nightWeather: string
  dayTemp: string
  nightTemp: string
  isRainy: boolean
}

export interface GoldenWindowTag {
  kind: 'sunset' | 'meal' | 'night' | 'morning'
  label: string
}

export interface HotelCandidate {
  id: string
  name: string
  district: string
  address: string
  location: GeoPoint
  rating?: string
  cost?: string
  distanceMeters: number
}

export interface HotelHubRecommendation {
  center: GeoPoint
  district: string
  radiusMeters: number
  avgCommuteMin: number
  estimatedDailySavedMin: number
  estimatedDailySavedYuan: number
  baselineLabel?: string
  hotels: HotelCandidate[]
  source: 'amap' | 'estimated'
}

export interface CorridorPlaceCandidate extends PoiItem {
  detourMeters: number
  extraMin: number
}

export interface TravelLeg {
  fromId: string
  toId: string
  distanceMeters: number
  durationMin: number
  mode: TransportMode
  severity: SeverityLevel
  crossDistrict: boolean
  /** 预估交通费用（人民币元）：步行 0，地铁按阶梯票价，打车优先使用高德 taxi_cost */
  costYuan?: number
  /** 费用来源：amap=高德真实打车估价，estimated=本地路网计价模型 */
  costSource?: 'amap' | 'estimated'
}

export interface MicroCluster {
  id: string
  name: string
  color: string
  poiIds: string[]
  center: GeoPoint
}

export interface SpatialIsland {
  poi: PoiItem
  minTravelMinToCore: number
  reason: string
  /** 非暴力诊断状态：retained=保留在行程中并高亮提示，parked=用户主动暂存备选池 */
  status: 'retained' | 'parked'
  /** 同日强行绕行的估算额外往返耗时（分钟） */
  extraRoundTripMin: number
  recommendedAction: 'split_day' | 'keep_today' | 'park'
}

export interface TimelineNode {
  poi: PoiItem
  /** 所属天数（从 1 开始） */
  dayIndex: number
  clusterId: string
  clusterColor: string
  arrivalMin: number
  startMin: number
  endMin: number
  waitMin: number
  durationMin: number
  arrivalText: string
  endText: string
  closedConflict: boolean
  conflictReason?: string
  legToNext?: TravelLeg
  status: 'active' | 'affected' | 'replaced'
  affectedReason?: string
  /** 是否为当日未剥离的远郊绕行点 */
  isOutlierWarning?: boolean
  /** 命中的黄金时段标签（如日落窗、饭点、夜景） */
  goldenWindow?: GoldenWindowTag
}

export interface DayPlan {
  dayIndex: number
  title: string
  themeColor: string
  isExcursionDay: boolean
  startTime: string
  nodes: TimelineNode[]
  clusters: MicroCluster[]
  metrics: RouteMetrics
  /** 该日高德真实天气预报（若有） */
  weather?: DayWeatherForecast
  /** 天气联动排日说明（如雨天优先室内） */
  weatherNote?: string
}

export interface RouteMetrics {
  totalTravelMin: number
  totalDistanceKm: number
  totalTransportCostYuan: number
  crossDistrictJumps: number
  closedConflicts: number
  activeStopCount: number
  islandCount: number
}

export interface CompileRequest {
  city: string
  pois: PoiItem[]
  /** 行程天数（1~7），默认 1 */
  days?: number
  /** 出发时间 HH:MM，默认 09:30 */
  startTime?: string
  /** 节奏滑块：0 = 特种兵打卡，50 = 均衡，100 = 松弛感慢游 */
  pace?: number
  /** 出行费用/舒适策略：budget=省钱优先地铁步行，balanced=均衡，comfort=省力优先打车 */
  transportStrategy?: TransportStrategy
  /** 每日/行程起点硬锚点（如高铁站/酒店） */
  startAnchor?: PoiItem
  /** 每日/行程终点硬锚点（如机场/酒店） */
  endAnchor?: PoiItem
  /** 按晚指定入住酒店（key=1-based 天数，次日自动继承昨晚酒店作为起点） */
  dayHotels?: Record<number, PoiItem>
  /** 真实天气预报数组（按天对应，用于雨天室内自动匹配） */
  weatherForecasts?: DayWeatherForecast[]
  /** 为 true 时保留传入 pois 顺序（用于前端拖拽调序/改时长后实时重算） */
  preserveOrder?: boolean
  /** 按 poi.id 覆盖停留时长（分钟） */
  durationOverrides?: Record<string, number>
  /** 用户手动锁定必去的 poi.id 列表 */
  mustVisitIds?: string[]
  /** 用户主动移入“下次再去”备选池的 poi.id 列表 */
  parkedIslandIds?: string[]
  /** 兼容旧字段：用户手动从孤岛区强制拉回的 poi.id 列表 */
  includeIslandIds?: string[]
  /** 按 poi.id 指定所属天数（1-based） */
  dayAssignments?: Record<string, number>
}

export interface CompileResult {
  city: string
  days: number
  startTime: string
  pace: number
  transportStrategy: TransportStrategy
  startAnchor?: PoiItem
  endAnchor?: PoiItem
  dayHotels?: Record<number, PoiItem>
  weatherAdjusted?: boolean
  weatherSummary?: string
  rawOrderIds: string[]
  rawLegs: TravelLeg[]
  rawMetrics: RouteMetrics
  compiledMetrics: RouteMetrics
  savedTravelMin: number
  savedTransportCostYuan: number
  clusters: MicroCluster[]
  /** 按天拆分的编译结果（单日时长度为 1，多日时长度为实际天数） */
  dayPlans: DayPlan[]
  /** 所有天数展平后的节点列表，兼容原有调用方 */
  nodes: TimelineNode[]
  islands: SpatialIsland[]
  compileTimeMs: number
  dataSource: 'amap_mcp' | 'local_model'
}

export type ChaosEventType = 'rain' | 'delay' | 'crowded'

export interface ChaosEvent {
  type: ChaosEventType
  /** 指定突发事件作用于哪一天（1-based），默认第 1 天 */
  dayIndex?: number
  /** 当前所处站点索引（在该天内从 0 开始），突发事件从此站或之后生效 */
  activeNodeIndex?: number
  /** 指定受影响的站点 ID（用于爆满或延误指定站点） */
  targetPoiId?: string
  /** 延误分钟数（仅 delay 使用，默认 60） */
  delayMin?: number
}

export interface AffectedNodeRecord {
  poi: PoiItem
  reason: string
  replacedByPoiId?: string
  replacedByName?: string
}

export interface RecompileRequest {
  compiled: CompileResult
  event: ChaosEvent
}

export interface RecompileResult {
  compiled: CompileResult
  event: ChaosEvent
  summary: string
  affectedNodes: AffectedNodeRecord[]
  insertedPlanBs: PoiItem[]
}

export interface PresetScenario {
  id: string
  title: string
  subtitle: string
  city: string
  days?: number
  tag: string
  startTime: string
  pace: number
  rawText: string
  pois: PoiItem[]
  planBPool: PoiItem[]
}

export interface ClarificationSelection {
  days?: number
  pace?: number
  anchors?: string[]
  companion?: string
  preferences?: string[]
  /** 用户在澄清卡中手动补充或纠正的自由文案 */
  extraNote?: string
}

export interface ParseRequest {
  text?: string
  /** 截图 DataURL / base64（配置 OpenAI Key 时走 VLM 多模态解析） */
  imageDataUrl?: string
  cityHint?: string
  daysHint?: number
  presetId?: string
  clarification?: ClarificationSelection
}

export interface ParseResult {
  city: string
  days: number
  startTime: string
  pace: number
  pois: PoiItem[]
  unmatchedNames: string[]
  summary: string
  parserSource: 'openai' | 'preset' | 'local_rules'
  amapSource: 'amap_mcp' | 'local_dataset'
}

export interface ClarifyOption {
  id: string
  label: string
  hint?: string
  poiName?: string
}

export interface ClarifyGroup {
  id: 'companion' | 'anchors' | 'preferences'
  title: string
  multiSelect: boolean
  options: ClarifyOption[]
}

export interface ClarifyRequest {
  text: string
  mode?: 'clarify' | 'rewrite'
}

export interface ClarifyResult {
  needsClarification: boolean
  city: string
  days: number
  /** 用户原话中是否已明确指定天数（为 true 时澄清卡不再重复要求选天数） */
  daysExplicit: boolean
  /** 用户原话中是否已明确指定节奏 */
  paceExplicit: boolean
  startTime: string
  pace: number
  reason: string
  groups: ClarifyGroup[]
  suggestedPrompt: string
  source: 'openai' | 'local_rules'
}

export interface RefineMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  changes?: string[]
}

export interface RefineRequest {
  instruction: string
  city: string
  days: number
  startTime: string
  pace: number
  currentPois: PoiItem[]
  history?: Array<{ role: 'user' | 'assistant'; text: string }>
}

export interface RefineResult {
  reply: string
  changes: string[]
  city: string
  days: number
  startTime: string
  pace: number
  pois: PoiItem[]
  compiled: CompileResult
  amapSource: 'amap_mcp' | 'local_dataset'
  parserSource: 'openai' | 'local_rules'
}

export type CompileStreamEvent =
  | {
    type: 'stage'
    stage: 'intent' | 'align' | 'compile'
    message: string
    progress: number
  }
  | {
    type: 'intent'
    city: string
    days: number
    startTime: string
    pace: number
    candidateCount: number
    candidateNames: string[]
    parserSource: ParseResult['parserSource']
  }
  | {
    type: 'poi_aligned'
    index: number
    total: number
    poi: PoiItem
    source: 'amap_mcp' | 'local_dataset'
  }
  | {
    type: 'poi_missed'
    index: number
    total: number
    name: string
  }
  | {
    type: 'complete'
    parsed: ParseResult
    compiled: CompileResult
  }
  | {
    type: 'error'
    message: string
  }
