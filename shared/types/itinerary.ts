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
  source?: 'preset' | 'amap_mcp' | 'llm_fallback' | 'plan_b'
  isPlanB?: boolean
  replacesPoiId?: string
  planBReason?: string
}

export type TransportMode = 'walk' | 'transit' | 'drive'
export type SeverityLevel = 'smooth' | 'moderate' | 'congested'

export interface TravelLeg {
  fromId: string
  toId: string
  distanceMeters: number
  durationMin: number
  mode: TransportMode
  severity: SeverityLevel
  crossDistrict: boolean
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
}

export interface TimelineNode {
  poi: PoiItem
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
}

export interface RouteMetrics {
  totalTravelMin: number
  totalDistanceKm: number
  crossDistrictJumps: number
  closedConflicts: number
  activeStopCount: number
  islandCount: number
}

export interface CompileRequest {
  city: string
  pois: PoiItem[]
  /** 出发时间 HH:MM，默认 09:30 */
  startTime?: string
  /** 节奏滑块：0 = 特种兵打卡，50 = 均衡，100 = 松弛感慢游 */
  pace?: number
  /** 为 true 时保留传入 pois 顺序（用于前端拖拽调序/改时长后实时重算） */
  preserveOrder?: boolean
  /** 按 poi.id 覆盖停留时长（分钟） */
  durationOverrides?: Record<string, number>
  /** 用户手动从孤岛区强制拉回的 poi.id 列表 */
  includeIslandIds?: string[]
}

export interface CompileResult {
  city: string
  startTime: string
  pace: number
  rawOrderIds: string[]
  rawLegs: TravelLeg[]
  rawMetrics: RouteMetrics
  compiledMetrics: RouteMetrics
  savedTravelMin: number
  clusters: MicroCluster[]
  nodes: TimelineNode[]
  islands: SpatialIsland[]
  compileTimeMs: number
  dataSource: 'amap_mcp' | 'local_model'
}

export type ChaosEventType = 'rain' | 'delay' | 'crowded'

export interface ChaosEvent {
  type: ChaosEventType
  /** 当前所处站点索引（从 0 开始），突发事件从此站或之后生效 */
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
  tag: string
  startTime: string
  pace: number
  rawText: string
  pois: PoiItem[]
  planBPool: PoiItem[]
}

export interface ParseRequest {
  text?: string
  /** 截图 DataURL / base64（配置 OpenAI Key 时走 VLM 多模态解析） */
  imageDataUrl?: string
  cityHint?: string
  presetId?: string
}

export interface ParseResult {
  city: string
  startTime: string
  pace: number
  pois: PoiItem[]
  unmatchedNames: string[]
  summary: string
  parserSource: 'openai' | 'preset' | 'local_rules'
  amapSource: 'amap_mcp' | 'local_dataset'
}
