import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type {
  GeoPoint,
  PoiCategory,
  PoiItem,
  SeverityLevel,
  TransportMode,
  TravelLeg,
} from '../../shared/types/itinerary'
import { getAllKnownPois, getPlanBPoolForCity } from '../data/presets'

export interface AmapMcpOptions {
  webKey?: string
  mcpUrl?: string
  timeoutMs?: number
}

const EARTH_RADIUS_M = 6_371_000

/** 计算两个 GCJ-02 坐标点之间的直线距离（米） */
export function haversineMeters(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const sinLat = Math.sin(dLat / 2)
  const sinLng = Math.sin(dLng / 2)
  const h = sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng
  return Math.round(2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h))))
}

/**
 * 真实路网通勤估算模型（无 Key 兜底 / 毫秒级确定性矩阵计算）
 * 考虑城市道路绕行系数（1.32）、跨区切换成本以及节奏偏好对步行上限的影响
 */
export function estimateTravelLeg(from: PoiItem, to: PoiItem, pace = 50): TravelLeg {
  const straightMeters = haversineMeters(from.location, to.location)
  const roadMeters = Math.max(80, Math.round(straightMeters * 1.32))
  const crossDistrict = from.district !== to.district

  // 节奏越慢（pace 越大），可接受步行上限越短（特种兵 1.6km，松弛感 0.9km）
  const walkThresholdM = Math.round(1600 - (Math.min(100, Math.max(0, pace)) / 100) * 700)

  let mode: TransportMode
  let durationMin: number

  if (roadMeters <= walkThresholdM) {
    mode = 'walk'
    durationMin = Math.max(3, Math.round(roadMeters / 75))
  } else if (roadMeters <= 5500) {
    mode = 'transit'
    durationMin = Math.max(10, Math.round(roadMeters / 330 + (crossDistrict ? 6 : 3)))
  } else {
    mode = 'drive'
    // 远距离跨区考虑城市干道/拥堵与上落客时间
    const avgMetersPerMin = roadMeters > 15000 ? 480 : 390
    durationMin = Math.max(16, Math.round(roadMeters / avgMetersPerMin + (crossDistrict ? 10 : 5)))
  }

  let severity: SeverityLevel = 'smooth'
  if (durationMin > 30) {
    severity = 'congested'
  } else if (durationMin > 15) {
    severity = 'moderate'
  }

  return {
    fromId: from.id,
    toId: to.id,
    distanceMeters: roadMeters,
    durationMin,
    mode,
    severity,
    crossDistrict,
  }
}

function resolveOptions(options?: AmapMcpOptions) {
  return {
    webKey: options?.webKey ?? process.env.NUXT_AMAP_WEB_KEY ?? '',
    mcpUrl: options?.mcpUrl ?? process.env.NUXT_AMAP_MCP_URL ?? 'https://mcp.amap.com/mcp',
    timeoutMs: options?.timeoutMs ?? 6000,
  }
}

/**
 * 在单次 MCP 连接生命周期内执行一次或多次高德 MCP 工具调用
 * 仅在配置了 NUXT_AMAP_WEB_KEY 时启用；任何异常均由调用方无缝回退本地数据
 */
async function withAmapMcpClient<T>(
  runner: (callTool: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown> | null>) => Promise<T>,
  options?: AmapMcpOptions,
): Promise<T | null> {
  const { webKey, mcpUrl, timeoutMs } = resolveOptions(options)
  if (!webKey) return null

  const endpoint = new URL(mcpUrl)
  if (!endpoint.searchParams.has('key')) {
    endpoint.searchParams.set('key', webKey)
  }

  const client = new Client({
    name: 'spacetime-compiler',
    version: '1.0.0',
  })
  const transport = new StreamableHTTPClientTransport(endpoint)

  const timer = new Promise<null>((resolve) => {
    setTimeout(() => resolve(null), timeoutMs)
  })

  try {
    const result = await Promise.race([
      (async () => {
        await client.connect(transport)
        const callTool = async (name: string, args: Record<string, unknown>) => {
          const raw = await client.callTool({ name, arguments: args })
          return parseMcpJsonPayload(raw)
        }
        return await runner(callTool)
      })(),
      timer,
    ])
    return result
  } catch {
    return null
  } finally {
    await client.close().catch(() => {})
  }
}

async function callAmapMcpTool(
  toolName: string,
  args: Record<string, unknown>,
  options?: AmapMcpOptions,
): Promise<Record<string, unknown> | null> {
  return await withAmapMcpClient(callTool => callTool(toolName, args), options)
}

function inferCategoryFromText(text: string): { category: PoiCategory; indoor: boolean } {
  if (/美术馆|博物馆|书店|艺术|展览|剧场/.test(text)) return { category: 'culture', indoor: true }
  if (/咖啡|茶馆|茶室|甜品/.test(text)) return { category: 'cafe', indoor: true }
  if (/餐|菜|火锅|烧烤|美食|面馆/.test(text)) return { category: 'food', indoor: true }
  if (/商场|广场|购物|买手|太古里|银泰/.test(text)) return { category: 'shopping', indoor: true }
  if (/大厦|中心|科技园|SOHO|写字楼|园区/.test(text)) return { category: 'business', indoor: true }
  if (/公园|西湖|山|绿地|滨江|景区|古寺/.test(text)) return { category: 'nature', indoor: false }
  return { category: 'landmark', indoor: false }
}

function parseMcpJsonPayload(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null
  const content = (raw as { content?: Array<{ type?: string; text?: string }> }).content
  const textPart = content?.find(c => c.type === 'text' && typeof c.text === 'string')?.text
  if (!textPart || textPart.startsWith('API 调用失败')) return null
  try {
    return JSON.parse(textPart) as Record<string, unknown>
  } catch {
    return null
  }
}

/** 查询城市实时天气（高德 MCP `maps_weather`），用于判断雨天触发建议 */
export async function fetchCityWeather(
  city: string,
  options?: AmapMcpOptions,
): Promise<{ weather: string; temperature: string; isRainy: boolean; source: 'amap_mcp' | 'fallback' }> {
  const parsed = await callAmapMcpTool('maps_weather', { city }, options)
  const forecasts = Array.isArray(parsed?.forecasts) ? (parsed.forecasts as Array<Record<string, unknown>>) : []
  const today = forecasts[0]
  if (today && typeof today.dayweather === 'string') {
    const weather = String(today.dayweather)
    const temperature = `${String(today.daytemp ?? '--')}°C`
    return {
      weather,
      temperature,
      isRainy: /雨|雷|雪/.test(weather),
      source: 'amap_mcp',
    }
  }
  return {
    weather: '多云',
    temperature: '22°C',
    isRainy: false,
    source: 'fallback',
  }
}

function parseOpenHours(rawPoi: Record<string, unknown>, category: PoiCategory): { openTime: string; closeTime: string } {
  const rawText = `${String(rawPoi.open_time || '')} ${String(rawPoi.opentime2 || '')}`
  if (/24小时|00:00-24:00/.test(rawText)) {
    return { openTime: '00:00', closeTime: '23:59' }
  }
  const match = rawText.match(/(\d{1,2}:\d{2})\s*[-–~]\s*(\d{1,2}:\d{2})/)
  if (match) {
    const open = match[1]!.padStart(5, '0')
    const close = match[2] === '24:00' ? '23:59' : match[2]!.padStart(5, '0')
    return { openTime: open, closeTime: close }
  }
  return {
    openTime: category === 'culture' ? '09:30' : '10:00',
    closeTime: category === 'culture' ? '18:00' : '21:30',
  }
}

function mapRawAmapPoi(rawPoi: Record<string, unknown>, city: string, fallbackName: string, source: 'amap_mcp' | 'plan_b'): PoiItem | null {
  const locStr = String(rawPoi.location ?? '')
  const [lngStr, latStr] = locStr.split(',')
  const lng = Number(lngStr)
  const lat = Number(latStr)
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null

  const name = String(rawPoi.name || fallbackName)
  const typeText = `${String(rawPoi.type || '')} ${name}`
  const { category, indoor } = inferCategoryFromText(typeText)
  const { openTime, closeTime } = parseOpenHours(rawPoi, category)
  const district = String(rawPoi.business_area || rawPoi.adname || `${city}城区`)

  return {
    id: `amap-${String(rawPoi.id || `${lng.toFixed(4)}-${lat.toFixed(4)}`)}`,
    name,
    city: String(rawPoi.city || rawPoi.cityname || city).replace(/市$/, ''),
    district,
    address: String(rawPoi.address || name),
    location: { lng, lat },
    category,
    indoor: source === 'plan_b' ? true : indoor,
    openTime,
    closeTime,
    durationMin: category === 'culture' ? 75 : 60,
    tags: [category === 'culture' ? '艺术展' : '精选', indoor ? '室内' : '地标'],
    note: rawPoi.rating ? `高德评分 ${String(rawPoi.rating)}` : undefined,
    source,
  }
}

/**
 * POI 对齐：优先高德 MCP `maps_text_search` + `maps_search_detail`，无 Key 或失败时无缝回退本地真实城市数据集
 */
export async function searchPoiWithFallback(
  queryName: string,
  city: string,
  options?: AmapMcpOptions,
): Promise<{ poi: PoiItem | null; source: 'amap_mcp' | 'local_dataset' }> {
  const normalized = queryName.trim().toLowerCase()

  // 1. 尝试高德 MCP（单次连接内完成检索 + 详情坐标/营业时间补齐）
  const mcpPoi = await withAmapMcpClient(async (callTool) => {
    const parsed = await callTool('maps_text_search', { keywords: queryName, city })
    const pois = Array.isArray(parsed?.pois) ? (parsed.pois as Record<string, unknown>[]) : []
    if (pois.length === 0) return null

    // 优先跳过地铁站/公交站，取真实目的地 POI
    const candidate = pois.find(p => !/地铁站|公交站/.test(String(p.name || ''))) ?? pois[0]!
    let enriched: Record<string, unknown> = candidate
    if (!candidate.location && candidate.id) {
      const detail = await callTool('maps_search_detail', { id: String(candidate.id) })
      if (detail) {
        enriched = { ...candidate, ...detail }
      }
    }
    return mapRawAmapPoi(enriched, city, queryName, 'amap_mcp')
  }, options)

  if (mcpPoi) {
    return { poi: mcpPoi, source: 'amap_mcp' }
  }

  // 2. 本地真实数据集兜底匹配
  const candidates = getAllKnownPois(city)
  const fallbackPool = candidates.length > 0 ? candidates : getAllKnownPois()
  const matched = fallbackPool.find((item) => {
    const nameMatch = item.name.toLowerCase().includes(normalized) || normalized.includes(item.name.toLowerCase())
    const aliasMatch = item.aliases?.some(
      a => a.toLowerCase().includes(normalized) || normalized.includes(a.toLowerCase()),
    )
    return nameMatch || Boolean(aliasMatch)
  })

  return {
    poi: matched ? { ...matched } : null,
    source: 'local_dataset',
  }
}

/**
 * 在指定受影响 POI 周边检索顺路室内/错峰 Plan B
 * 优先调用高德 MCP `maps_around_search`，无 Key 或无命中时使用本地顺路候选池确定性打分
 */
export async function searchAroundPlanB(
  anchor: PoiItem,
  city: string,
  excludeIds: Set<string>,
  requireIndoor: boolean,
  options?: AmapMcpOptions,
): Promise<{ planB: PoiItem | null; source: 'amap_mcp' | 'local_dataset' }> {
  // 1. 若配置了高德 MCP Key，尝试周边 1500m 检索室内文化/咖啡空间
  const keywords = anchor.category === 'business'
    ? '咖啡厅|商务中心'
    : anchor.category === 'food'
      ? '餐厅|商场'
      : '美术馆|书店|咖啡厅'

  const mcpPlanB = await withAmapMcpClient(async (callTool) => {
    const parsed = await callTool('maps_around_search', {
      location: `${anchor.location.lng},${anchor.location.lat}`,
      keywords,
      radius: '1500',
    })
    const pois = Array.isArray(parsed?.pois) ? (parsed.pois as Record<string, unknown>[]) : []
    for (const rawPoi of pois.slice(0, 8)) {
      const candidateId = `amap-${String(rawPoi.id || '')}`
      const rawName = String(rawPoi.name || '')
      if (
        excludeIds.has(candidateId)
        || rawName === anchor.name
        || /停车场|入口|出口|洗手间|厕所|地铁站|公交站|ATM|营业厅/.test(rawName)
      ) {
        continue
      }
      let enriched: Record<string, unknown> = rawPoi
      if (!rawPoi.location && rawPoi.id) {
        const detail = await callTool('maps_search_detail', { id: String(rawPoi.id) })
        if (detail) enriched = { ...rawPoi, ...detail }
      }
      const mapped = mapRawAmapPoi(enriched, city, `${anchor.name}周边室内备选`, 'plan_b')
      if (mapped && !excludeIds.has(mapped.id)) {
        return {
          ...mapped,
          indoor: true,
          isPlanB: true,
          replacesPoiId: anchor.id,
        }
      }
    }
    return null
  }, options)

  if (mcpPlanB) {
    return { planB: mcpPlanB, source: 'amap_mcp' }
  }

  // 2. 本地真实顺路候选池确定性打分（距离 + 标签重合 + 室内约束）
  const pool = getPlanBPoolForCity(city).filter(p => !excludeIds.has(p.id) && (!requireIndoor || p.indoor))
  if (pool.length === 0) {
    return { planB: null, source: 'local_dataset' }
  }

  const anchorTags = new Set(anchor.tags)
  let best: PoiItem | null = null
  let bestScore = Number.POSITIVE_INFINITY

  for (const candidate of pool) {
    const distM = haversineMeters(anchor.location, candidate.location)
    const tagOverlap = candidate.tags.filter(t => anchorTags.has(t)).length
    const sameCategoryBonus = candidate.category === anchor.category ? 350 : 0
    // 越近越好，同标签和同类型给予距离抵扣
    const score = distM - tagOverlap * 320 - sameCategoryBonus
    if (score < bestScore) {
      bestScore = score
      best = candidate
    }
  }

  return {
    planB: best
      ? {
          ...best,
          isPlanB: true,
          replacesPoiId: anchor.id,
        }
      : null,
    source: 'local_dataset',
  }
}
