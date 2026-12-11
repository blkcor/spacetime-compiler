import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type {
  CorridorPlaceCandidate,
  DayWeatherForecast,
  GeoPoint,
  HotelCandidate,
  HotelHubRecommendation,
  PoiCategory,
  PoiItem,
  SeverityLevel,
  TransportMode,
  TransportStrategy,
  TravelLeg,
} from '../../shared/types/itinerary'
import { getAllKnownPois, getPlanBPoolForCity } from '../data/presets'

export interface AmapMcpOptions {
  webKey?: string
  mcpUrl?: string
  timeoutMs?: number
}

type McpCallToolFn = (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown> | null>

/** 进程级 POI 检索缓存（30 分钟 TTL），避免重复查询同一地点浪费网络耗时 */
const POI_CACHE_TTL_MS = 30 * 60 * 1000
const poiCache = new Map<string, { poi: PoiItem; source: 'amap_mcp' | 'local_dataset'; expiresAt: number }>()

function getCachedPoi(city: string, queryName: string): { poi: PoiItem; source: 'amap_mcp' | 'local_dataset' } | null {
  const key = `${city.trim().toLowerCase()}::${queryName.trim().toLowerCase()}`
  const hit = poiCache.get(key)
  if (!hit) return null
  if (Date.now() > hit.expiresAt) {
    poiCache.delete(key)
    return null
  }
  return { poi: { ...hit.poi }, source: hit.source }
}

function setCachedPoi(city: string, queryName: string, poi: PoiItem, source: 'amap_mcp' | 'local_dataset') {
  const key = `${city.trim().toLowerCase()}::${queryName.trim().toLowerCase()}`
  poiCache.set(key, { poi: { ...poi }, source, expiresAt: Date.now() + POI_CACHE_TTL_MS })
}

/** 进程级高德 QPS 节流器（个人/免费 Key 默认上限 3 QPS，控制在 ~2.5 QPS 防止触发限流） */
let nextAmapSlotMs = 0
async function waitAmapQpsSlot(minIntervalMs = 380): Promise<void> {
  const now = Date.now()
  const scheduled = Math.max(now, nextAmapSlotMs)
  nextAmapSlotMs = scheduled + minIntervalMs
  const waitMs = scheduled - now
  if (waitMs > 0) {
    await new Promise(resolve => setTimeout(resolve, waitMs))
  }
}

async function sleep(ms: number): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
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
export function estimateTravelLeg(
  from: PoiItem,
  to: PoiItem,
  pace = 50,
  strategy: TransportStrategy = 'balanced',
): TravelLeg {
  const straightMeters = haversineMeters(from.location, to.location)
  const roadMeters = Math.max(80, Math.round(straightMeters * 1.32))
  const crossDistrict = from.district !== to.district

  // 节奏越慢（pace 越大），可接受步行上限越短（紧凑打卡 1.8km，松弛慢游 0.75km）
  const baseWalkThresholdM = Math.round(1800 - (Math.min(100, Math.max(0, pace)) / 100) * 1050)
  const walkThresholdM = strategy === 'comfort'
    ? 550
    : strategy === 'budget'
      ? Math.max(1200, baseWalkThresholdM + 450)
      : baseWalkThresholdM
  const transitThresholdM = strategy === 'comfort'
    ? 0
    : strategy === 'budget'
      ? 18000
      : 5500

  let mode: TransportMode
  let durationMin: number

  if (roadMeters <= walkThresholdM) {
    mode = 'walk'
    durationMin = Math.max(3, Math.round(roadMeters / 75))
  } else if (roadMeters <= transitThresholdM) {
    mode = 'transit'
    durationMin = Math.max(10, Math.round(roadMeters / 330 + (crossDistrict ? 6 : 3)))
  } else {
    mode = 'drive'
    // 远距离跨区考虑城市干道/拥堵与上落客时间
    const avgMetersPerMin = roadMeters > 15000 ? 480 : 390
    durationMin = Math.max(14, Math.round(roadMeters / avgMetersPerMin + (crossDistrict ? 9 : 4)))
  }

  let severity: SeverityLevel = 'smooth'
  if (durationMin > 30) {
    severity = 'congested'
  } else if (durationMin > 15) {
    severity = 'moderate'
  }

  let costYuan = 0
  if (mode === 'transit') {
    if (roadMeters <= 6000) costYuan = 3
    else if (roadMeters <= 12000) costYuan = 4
    else if (roadMeters <= 22000) costYuan = 5
    else if (roadMeters <= 32000) costYuan = 6
    else costYuan = 7
  } else if (mode === 'drive') {
    // 城市快车/出租车参考计价：3km 起步 14 元 + 超里程 2.7 元/km + 时长费 0.4 元/min
    const extraKm = Math.max(0, (roadMeters - 3000) / 1000)
    costYuan = Math.max(14, Math.round(14 + extraKm * 2.7 + durationMin * 0.4))
  }

  return {
    fromId: from.id,
    toId: to.id,
    distanceMeters: roadMeters,
    durationMin,
    mode,
    severity,
    crossDistrict,
    costYuan,
    costSource: 'estimated',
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
  runner: (callTool: McpCallToolFn) => Promise<T>,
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
    version: '1.1.0',
  })
  const transport = new StreamableHTTPClientTransport(endpoint)

  const timer = new Promise<null>((resolve) => {
    setTimeout(() => resolve(null), timeoutMs)
  })

  try {
    const result = await Promise.race([
      (async () => {
        await client.connect(transport)
        const callTool: McpCallToolFn = async (name: string, args: Record<string, unknown>) => {
          try {
            const raw = await client.callTool({ name, arguments: args })
            return parseMcpJsonPayload(raw)
          } catch {
            return null
          }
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

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIdx = 0
  const poolSize = Math.max(1, Math.min(concurrency, items.length))
  const runners = Array.from({ length: poolSize }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++
      results[idx] = await worker(items[idx]!, idx)
    }
  })
  await Promise.all(runners)
  return results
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

function cleanAmapString(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined
  const trimmed = val.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function extractAmapPhotos(rawPoi: Record<string, unknown>): string[] {
  const rawPhotos = rawPoi.photos
  if (!Array.isArray(rawPhotos)) return []
  const urls: string[] = []
  const seen = new Set<string>()
  for (const item of rawPhotos) {
    const urlStr = typeof item === 'string'
      ? item
      : (item && typeof item === 'object' ? cleanAmapString((item as Record<string, unknown>).url) : undefined)
    if (!urlStr) continue
    const normalized = urlStr.replace(/^http:\/\//i, 'https://')
    if (!seen.has(normalized)) {
      seen.add(normalized)
      urls.push(normalized)
    }
    if (urls.length >= 6) break
  }
  return urls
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
  const bizExt = (rawPoi.biz_ext && typeof rawPoi.biz_ext === 'object')
    ? (rawPoi.biz_ext as Record<string, unknown>)
    : {}
  const rating = cleanAmapString(rawPoi.rating) ?? cleanAmapString(bizExt.rating)
  const cost = cleanAmapString(rawPoi.cost) ?? cleanAmapString(bizExt.cost)
  const openTimeDesc = cleanAmapString(rawPoi.opentime2)
    ?? cleanAmapString(bizExt.opentime2)
    ?? cleanAmapString(rawPoi.open_time)
    ?? cleanAmapString(bizExt.open_time)
  const photos = extractAmapPhotos(rawPoi)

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
    note: rating ? `高德评分 ${rating}` : undefined,
    photos: photos.length > 0 ? photos : undefined,
    rating,
    cost,
    openTimeDesc,
    source,
  }
}

function matchLocalPoi(queryName: string, city: string): PoiItem | null {
  const normalized = queryName.trim().toLowerCase()
  const candidates = getAllKnownPois(city)
  const fallbackPool = candidates.length > 0 ? candidates : getAllKnownPois()
  const matched = fallbackPool.find((item) => {
    const nameMatch = item.name.toLowerCase().includes(normalized) || normalized.includes(item.name.toLowerCase())
    const aliasMatch = item.aliases?.some(
      a => a.toLowerCase().includes(normalized) || normalized.includes(a.toLowerCase()),
    )
    return nameMatch || Boolean(aliasMatch)
  })
  return matched ? { ...matched } : null
}

async function querySinglePoiViaRest(
  queryName: string,
  city: string,
  webKey: string,
): Promise<PoiItem | null> {
  const attemptQueries = [
    { keywords: queryName, city },
    // 若带完整后缀或城市过滤未命中，尝试放宽匹配（如港澳地区或复合名称）
    { keywords: `${city} ${queryName}`, city: '' },
  ]

  for (const q of attemptQueries) {
    for (let attempt = 0; attempt < 2; attempt++) {
      await waitAmapQpsSlot(380)
      const url = new URL('https://restapi.amap.com/v3/place/text')
      url.searchParams.set('key', webKey)
      url.searchParams.set('keywords', q.keywords)
      if (q.city) url.searchParams.set('city', q.city)
      url.searchParams.set('offset', '5')
      url.searchParams.set('page', '1')
      url.searchParams.set('extensions', 'all')

      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 5000)
      try {
        const res = await fetch(url.toString(), { signal: controller.signal })
        if (!res.ok) break
        const data = await res.json() as {
          status?: string
          info?: string
          infocode?: string
          pois?: Record<string, unknown>[]
        }

        // 触发 QPS 限流时自动退避重试
        if (data.status !== '1') {
          if (/QPS|LIMIT/i.test(String(data.info || '')) || data.infocode === '10021') {
            await sleep(650 * (attempt + 1))
            continue
          }
          break
        }

        const pois = Array.isArray(data.pois) ? data.pois : []
        if (pois.length === 0) break

        const candidate = pois.find(p => !/地铁站|公交站|停车场|出入口/.test(String(p.name || ''))) ?? pois[0]!
        const bizExt = (candidate.biz_ext && typeof candidate.biz_ext === 'object')
          ? (candidate.biz_ext as Record<string, unknown>)
          : {}
        const enriched: Record<string, unknown> = {
          ...candidate,
          rating: candidate.rating || bizExt.rating,
          open_time: candidate.open_time || bizExt.open_time,
          opentime2: candidate.opentime2 || bizExt.opentime2,
        }
        const mapped = mapRawAmapPoi(enriched, city, queryName, 'amap_mcp')
        if (mapped) return mapped
        break
      } catch {
        break
      } finally {
        clearTimeout(timer)
      }
    }
  }
  return null
}

async function querySinglePoiViaCallTool(
  callTool: McpCallToolFn,
  queryName: string,
  city: string,
): Promise<PoiItem | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    await waitAmapQpsSlot(380)
    const parsed = await callTool('maps_text_search', { keywords: queryName, city })
    const pois = Array.isArray(parsed?.pois) ? (parsed.pois as Record<string, unknown>[]) : []
    if (pois.length === 0) {
      if (parsed === null && attempt === 0) {
        await sleep(650)
        continue
      }
      return null
    }

    // 优先跳过地铁站/公交站/停车场，取真实目的地 POI
    const candidate = pois.find(p => !/地铁站|公交站|停车场|出入口/.test(String(p.name || ''))) ?? pois[0]!
    let enriched: Record<string, unknown> = candidate
    if (!candidate.location && candidate.id) {
      await waitAmapQpsSlot(380)
      const detail = await callTool('maps_search_detail', { id: String(candidate.id) })
      if (detail) {
        enriched = { ...candidate, ...detail }
      }
    }
    return mapRawAmapPoi(enriched, city, queryName, 'amap_mcp')
  }
  return null
}

/**
 * 批量 POI 对齐：
 * 1. 先命中 30 分钟进程缓存（0ms）
 * 2. 配置高德 Web Key 时，按 2.5 QPS 稳定节流（单次请求直接拿全量坐标与营业时间，自动退避重试防 10021 限流），
 *    并在必要时互补调用高德 MCP，彻底避免免费 Key 并发超 QPS 导致大面积跳过
 * 3. 无 Key 或未命中时回退本地真实城市数据集
 */
export async function batchSearchPoisWithFallback(
  queryNames: string[],
  city: string,
  options?: AmapMcpOptions,
  onItem?: (index: number, queryName: string, poi: PoiItem | null, source: 'amap_mcp' | 'local_dataset') => void,
): Promise<Array<{ queryName: string; poi: PoiItem | null; source: 'amap_mcp' | 'local_dataset' }>> {
  const results = new Array<{ queryName: string; poi: PoiItem | null; source: 'amap_mcp' | 'local_dataset' }>(queryNames.length)
  const pendingIndices: number[] = []

  // 1. 先命中进程缓存，0ms 返回
  for (let i = 0; i < queryNames.length; i++) {
    const name = queryNames[i]!
    const cached = getCachedPoi(city, name)
    if (cached) {
      results[i] = { queryName: name, poi: cached.poi, source: cached.source }
      onItem?.(i, name, cached.poi, cached.source)
    } else {
      pendingIndices.push(i)
    }
  }

  if (pendingIndices.length === 0) {
    return results
  }

  // 2. 配置高德 Key 时：优先使用单请求全量坐标的节流检索（比 MCP 双请求省一半 QPS，绝不触发 3 QPS 限流），
  //    仅当单点未命中时再经 MCP 复查一次
  const { webKey } = resolveOptions(options)
  const mcpRetryIndices: number[] = []

  if (webKey) {
    await runWithConcurrency(pendingIndices, 2, async (origIdx) => {
      const name = queryNames[origIdx]!
      const restPoi = await querySinglePoiViaRest(name, city, webKey)
      if (restPoi) {
        setCachedPoi(city, name, restPoi, 'amap_mcp')
        results[origIdx] = { queryName: name, poi: restPoi, source: 'amap_mcp' }
        onItem?.(origIdx, name, restPoi, 'amap_mcp')
      } else {
        mcpRetryIndices.push(origIdx)
      }
    })

    if (mcpRetryIndices.length > 0) {
      const batchTimeoutMs = Math.max(options?.timeoutMs ?? 8000, 6000 + mcpRetryIndices.length * 1500)
      await withAmapMcpClient(
        async (callTool) => {
          await runWithConcurrency(mcpRetryIndices, 2, async (origIdx) => {
            const name = queryNames[origIdx]!
            const mcpPoi = await querySinglePoiViaCallTool(callTool, name, city)
            if (mcpPoi) {
              setCachedPoi(city, name, mcpPoi, 'amap_mcp')
              results[origIdx] = { queryName: name, poi: mcpPoi, source: 'amap_mcp' }
              onItem?.(origIdx, name, mcpPoi, 'amap_mcp')
            }
          })
          return true
        },
        { ...options, timeoutMs: batchTimeoutMs },
      )
    }
  }

  // 3. 仍未命中的项回退本地数据集补齐，并通知流式回调
  for (const origIdx of pendingIndices) {
    if (results[origIdx]) continue
    const name = queryNames[origIdx]!
    const localPoi = matchLocalPoi(name, city)
    if (localPoi) {
      setCachedPoi(city, name, localPoi, 'local_dataset')
    }
    results[origIdx] = { queryName: name, poi: localPoi, source: 'local_dataset' }
    onItem?.(origIdx, name, localPoi, 'local_dataset')
  }

  return results
}

/**
 * 单个 POI 对齐：优先缓存与高德 MCP，无 Key 或失败时无缝回退本地数据集
 */
export async function searchPoiWithFallback(
  queryName: string,
  city: string,
  options?: AmapMcpOptions,
): Promise<{ poi: PoiItem | null; source: 'amap_mcp' | 'local_dataset' }> {
  const [first] = await batchSearchPoisWithFallback([queryName], city, options)
  return {
    poi: first?.poi ?? null,
    source: first?.source ?? 'local_dataset',
  }
}

/**
 * 仅拉取高德实景图、评分、人均与营业说明（供预设场景或按需详情卡片补全使用，命中缓存 0ms 返回）
 */
export async function fetchAmapPoiVisuals(
  queryName: string,
  city: string,
  options?: AmapMcpOptions,
): Promise<{
  photos: string[]
  rating?: string
  cost?: string
  openTimeDesc?: string
  fromAmap: boolean
}> {
  const cached = getCachedPoi(city, queryName)
  if (cached && cached.source === 'amap_mcp' && (cached.poi.photos?.length || cached.poi.rating)) {
    return {
      photos: cached.poi.photos ?? [],
      rating: cached.poi.rating,
      cost: cached.poi.cost,
      openTimeDesc: cached.poi.openTimeDesc,
      fromAmap: true,
    }
  }

  const { webKey } = resolveOptions(options)
  if (!webKey) {
    return { photos: [], fromAmap: false }
  }

  const restPoi = await querySinglePoiViaRest(queryName, city, webKey)
  if (restPoi) {
    setCachedPoi(city, queryName, restPoi, 'amap_mcp')
    return {
      photos: restPoi.photos ?? [],
      rating: restPoi.rating,
      cost: restPoi.cost,
      openTimeDesc: restPoi.openTimeDesc,
      fromAmap: true,
    }
  }
  return { photos: [], fromAmap: false }
}

function selectLocalPlanB(
  anchor: PoiItem,
  city: string,
  excludeIds: Set<string>,
  requireIndoor: boolean,
): PoiItem | null {
  const pool = getPlanBPoolForCity(city).filter(p => !excludeIds.has(p.id) && (!requireIndoor || p.indoor))
  if (pool.length === 0) return null

  const anchorTags = new Set(anchor.tags)
  let best: PoiItem | null = null
  let bestScore = Number.POSITIVE_INFINITY

  for (const candidate of pool) {
    const distM = haversineMeters(anchor.location, candidate.location)
    const tagOverlap = candidate.tags.filter(t => anchorTags.has(t)).length
    const sameCategoryBonus = candidate.category === anchor.category ? 350 : 0
    const score = distM - tagOverlap * 320 - sameCategoryBonus
    if (score < bestScore) {
      bestScore = score
      best = candidate
    }
  }

  return best
    ? {
        ...best,
        isPlanB: true,
        replacesPoiId: anchor.id,
      }
    : null
}

async function queryAroundPlanBViaCallTool(
  callTool: McpCallToolFn,
  anchor: PoiItem,
  city: string,
  excludeIds: Set<string>,
): Promise<PoiItem | null> {
  const keywords = anchor.category === 'business'
    ? '咖啡厅|商务中心'
    : anchor.category === 'food'
      ? '餐厅|商场'
      : '美术馆|书店|咖啡厅'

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
}

/**
 * 批量并发检索多个受影响站点的顺路 Plan B（复用单次 MCP 连接）
 */
export async function batchSearchAroundPlanB(
  anchors: PoiItem[],
  city: string,
  excludeIds: Set<string>,
  requireIndoor: boolean,
  options?: AmapMcpOptions,
): Promise<Map<string, { planB: PoiItem | null; source: 'amap_mcp' | 'local_dataset' }>> {
  const resultMap = new Map<string, { planB: PoiItem | null; source: 'amap_mcp' | 'local_dataset' }>()
  if (anchors.length === 0) return resultMap

  const localExclude = new Set(excludeIds)
  const { webKey } = resolveOptions(options)

  if (webKey) {
    const timeoutMs = Math.max(options?.timeoutMs ?? 6000, 6000 + anchors.length * 1000)
    await withAmapMcpClient(
      async (callTool) => {
        await runWithConcurrency(anchors, 3, async (anchor) => {
          const found = await queryAroundPlanBViaCallTool(callTool, anchor, city, localExclude)
          if (found) {
            localExclude.add(found.id)
            resultMap.set(anchor.id, { planB: found, source: 'amap_mcp' })
          }
        })
        return true
      },
      { ...options, timeoutMs },
    )
  }

  for (const anchor of anchors) {
    if (resultMap.has(anchor.id)) continue
    const localPlanB = selectLocalPlanB(anchor, city, localExclude, requireIndoor)
    if (localPlanB) localExclude.add(localPlanB.id)
    resultMap.set(anchor.id, { planB: localPlanB, source: 'local_dataset' })
  }

  return resultMap
}

/**
 * 在指定受影响 POI 周边检索顺路室内/错峰 Plan B
 */
export async function searchAroundPlanB(
  anchor: PoiItem,
  city: string,
  excludeIds: Set<string>,
  requireIndoor: boolean,
  options?: AmapMcpOptions,
): Promise<{ planB: PoiItem | null; source: 'amap_mcp' | 'local_dataset' }> {
  const map = await batchSearchAroundPlanB([anchor], city, excludeIds, requireIndoor, options)
  return map.get(anchor.id) ?? { planB: null, source: 'local_dataset' }
}

const WEATHER_CACHE_TTL_MS = 60 * 60 * 1000
const weatherCache = new Map<string, { data: DayWeatherForecast[]; expiresAt: number }>()

/**
 * 拉取目标城市未来 3~4 天真实高德天气预报（60 分钟缓存，无 Key 时安全返回空数组）
 */
export async function fetchCityWeatherForecast(
  city: string,
  options?: AmapMcpOptions,
): Promise<DayWeatherForecast[]> {
  const normalizedCity = city.trim()
  if (!normalizedCity) return []
  const cacheKey = normalizedCity.toLowerCase()
  const hit = weatherCache.get(cacheKey)
  if (hit && Date.now() <= hit.expiresAt) {
    return hit.data
  }

  const { webKey } = resolveOptions(options)
  if (!webKey) return []

  const cityQuery = /市$|特别行政区$|区$/.test(normalizedCity) ? normalizedCity : `${normalizedCity}市`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 4000)

  try {
    await waitAmapQpsSlot(380)
    const url = new URL('https://restapi.amap.com/v3/weather/weatherInfo')
    url.searchParams.set('key', webKey)
    url.searchParams.set('city', cityQuery)
    url.searchParams.set('extensions', 'all')

    const res = await fetch(url.toString(), { signal: controller.signal })
    if (!res.ok) return []
    const data = await res.json() as {
      status?: string
      forecasts?: Array<{
        casts?: Array<{
          date?: string
          dayweather?: string
          nightweather?: string
          daytemp?: string
          nighttemp?: string
        }>
      }>
    }
    const casts = data.forecasts?.[0]?.casts
    if (data.status !== '1' || !Array.isArray(casts) || casts.length === 0) return []

    const list: DayWeatherForecast[] = casts.map((c) => {
      const dayWeather = String(c.dayweather || '晴')
      const nightWeather = String(c.nightweather || dayWeather)
      return {
        date: String(c.date || ''),
        dayWeather,
        nightWeather,
        dayTemp: String(c.daytemp || ''),
        nightTemp: String(c.nighttemp || ''),
        isRainy: /雨|雪|雷/.test(dayWeather),
      }
    })
    weatherCache.set(cacheKey, { data: list, expiresAt: Date.now() + WEATHER_CACHE_TTL_MS })
    return list
  } catch {
    return []
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 顺路走廊找吃喝/歇脚：在两站连线中点 800m~1500m 范围内检索高分餐厅/咖啡馆
 */
export async function searchCorridorPlaces(
  from: PoiItem,
  to: PoiItem,
  city: string,
  kind: 'food' | 'cafe',
  excludeIds: Set<string>,
  options?: AmapMcpOptions,
): Promise<{ candidates: CorridorPlaceCandidate[]; source: 'amap' | 'local' }> {
  const mid: GeoPoint = {
    lng: (from.location.lng + to.location.lng) / 2,
    lat: (from.location.lat + to.location.lat) / 2,
  }
  const directDist = haversineMeters(from.location, to.location)
  const radius = Math.min(1800, Math.max(800, Math.round(directDist * 0.45)))

  const { webKey } = resolveOptions(options)
  if (webKey) {
    const searchCenters: Array<{ pt: GeoPoint; r: number }> = [
      { pt: mid, r: radius },
      { pt: to.location, r: Math.max(radius, 2200) },
    ]
    for (const target of searchCenters) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 4500)
      try {
        await waitAmapQpsSlot(380)
        const url = new URL('https://restapi.amap.com/v3/place/around')
        url.searchParams.set('key', webKey)
        url.searchParams.set('location', `${target.pt.lng.toFixed(6)},${target.pt.lat.toFixed(6)}`)
        url.searchParams.set('types', kind === 'cafe' ? '050500|050600' : '050100|050200|050300')
        url.searchParams.set('radius', String(target.r))
        url.searchParams.set('sortrule', 'weight')
        url.searchParams.set('offset', '12')
        url.searchParams.set('extensions', 'all')

        const res = await fetch(url.toString(), { signal: controller.signal })
        if (!res.ok) break
        const data = await res.json() as { status?: string; info?: string; pois?: Record<string, unknown>[] }
        if (data.status !== '1') {
          // 港澳/境外配额限制或 Key 异常时直接跳出，交由上层兜底
          break
        }
        const rawList = Array.isArray(data.pois) ? data.pois : []
        const mapped: CorridorPlaceCandidate[] = []
        for (const raw of rawList) {
          const rawName = String(raw.name || '')
          if (!rawName || /停车场|入口|出口|洗手间|地铁站|便利店/.test(rawName)) continue
          const poi = mapRawAmapPoi(raw, city, rawName, 'amap_mcp')
          if (!poi || excludeIds.has(poi.id)) continue
          poi.category = kind === 'cafe' ? 'cafe' : 'food'
          poi.indoor = true
          poi.durationMin = kind === 'cafe' ? 40 : 60
          const viaDist = haversineMeters(from.location, poi.location) + haversineMeters(poi.location, to.location)
          const detourMeters = Math.max(0, viaDist - directDist)
          const extraMin = Math.max(2, Math.round((detourMeters * 1.32) / 180))
          mapped.push({
            ...poi,
            detourMeters,
            extraMin,
          })
          if (mapped.length >= 5) break
        }
        if (mapped.length > 0) {
          mapped.sort((a, b) => a.detourMeters - b.detourMeters)
          return { candidates: mapped, source: 'amap' }
        }
      } catch {
        break
      } finally {
        clearTimeout(timer)
      }
    }
  }

  // 无 Key 或周边检索为空时的本地池兜底
  const localPool = [...getAllKnownPois(city), ...getPlanBPoolForCity(city)]
    .filter(p => !excludeIds.has(p.id) && (p.category === 'food' || p.category === 'cafe' || p.indoor))
  const candidates: CorridorPlaceCandidate[] = localPool
    .map((p) => {
      const viaDist = haversineMeters(from.location, p.location) + haversineMeters(p.location, to.location)
      const detourMeters = Math.max(0, viaDist - directDist)
      return {
        ...p,
        detourMeters,
        extraMin: Math.max(3, Math.round((detourMeters * 1.32) / 220)),
      }
    })
    .sort((a, b) => a.detourMeters - b.detourMeters)
    .slice(0, 4)

  return { candidates, source: 'local' }
}

/**
 * Weiszfeld 迭代求加权几何中位数（Geometric Median）：
 * 最小化到全部核心点位的加权欧氏距离之和，比普通算术重心更抗偏斜
 */
function computeWeightedGeometricMedian(pois: PoiItem[]): GeoPoint {
  const weights = pois.map(p => (p.mustVisit ? 1.45 : 1) * Math.min(1.35, Math.max(0.8, p.durationMin / 60)))
  const totalW = weights.reduce((s, w) => s + w, 0) || 1
  let lng = pois.reduce((s, p, i) => s + p.location.lng * weights[i]!, 0) / totalW
  let lat = pois.reduce((s, p, i) => s + p.location.lat * weights[i]!, 0) / totalW

  for (let iter = 0; iter < 25; iter++) {
    let numLng = 0
    let numLat = 0
    let den = 0
    for (let i = 0; i < pois.length; i++) {
      const p = pois[i]!
      const dx = p.location.lng - lng
      const dy = p.location.lat - lat
      const dist = Math.hypot(dx, dy)
      if (dist < 1e-6) {
        // 刚好落在某核心点上时直接返回，避免除零
        return { lng: Number(lng.toFixed(6)), lat: Number(lat.toFixed(6)) }
      }
      const w = weights[i]! / dist
      numLng += p.location.lng * w
      numLat += p.location.lat * w
      den += w
    }
    const nextLng = numLng / den
    const nextLat = numLat / den
    if (Math.hypot(nextLng - lng, nextLat - lat) < 1e-6) {
      lng = nextLng
      lat = nextLat
      break
    }
    lng = nextLng
    lat = nextLat
  }

  return { lng: Number(lng.toFixed(6)), lat: Number(lat.toFixed(6)) }
}

/**
 * 空间几何中位数反推「最优住店热区」：
 * 1. 用中位数过滤极远郊离群点，再通过 Weiszfeld 加权几何中位数求最优住店圆心
 * 2. 以行程中真实最远边界点位作为外围对比基线，实算日均节省的通勤耗时与交通费
 * 3. 调用高德周边检索 1.8km 内高分酒店/商圈
 */
export async function recommendHotelHub(
  pois: PoiItem[],
  city: string,
  strategy: TransportStrategy = 'balanced',
  options?: AmapMcpOptions,
): Promise<HotelHubRecommendation | null> {
  if (pois.length === 0) return null

  // 用坐标中位数抵抗远郊离群点拉偏重心
  const lngs = pois.map(p => p.location.lng).sort((a, b) => a - b)
  const lats = pois.map(p => p.location.lat).sort((a, b) => a - b)
  const midIdx = Math.floor(pois.length / 2)
  const medianCenter: GeoPoint = { lng: lngs[midIdx]!, lat: lats[midIdx]! }

  // 仅保留距中位数 14km 内的主城核心点计算加权几何中位数
  const corePois = pois.filter(p => haversineMeters(p.location, medianCenter) <= 14_000)
  const targetPois = corePois.length >= 2 ? corePois : pois

  const center = computeWeightedGeometricMedian(targetPois)

  // 统计核心点最集中的行政区/商圈名
  const districtCounts = new Map<string, number>()
  for (const p of targetPois) {
    districtCounts.set(p.district, (districtCounts.get(p.district) ?? 0) + 1)
  }
  const topDistrict = [...districtCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || `${city}市中心`

  const dummyHubPoi: PoiItem = {
    id: 'hub-center',
    name: `${topDistrict}住店热区`,
    city,
    district: topDistrict,
    address: topDistrict,
    location: center,
    category: 'business',
    indoor: true,
    openTime: '00:00',
    closeTime: '23:59',
    durationMin: 0,
    tags: [],
  }

  const legs = targetPois.map(p => estimateTravelLeg(dummyHubPoi, p, 50, strategy))
  const avgCommuteMin = Math.max(6, Math.round(legs.reduce((s, l) => s + l.durationMin, 0) / legs.length))
  const avgHubCost = Math.round(legs.reduce((s, l) => s + (l.costYuan ?? 0), 0) / legs.length)

  // 真实对比基线：在主城核心点位中取距几何中位数最远的边界点（避免 50km+ 远郊山地把基线拉到夸张值）；
  // 若核心点整体极紧凑（<4km），则沿最远点方向外推至 7.5km 处作为外围城区参考
  const sortedByDist = [...targetPois]
    .map(p => ({ poi: p, dist: haversineMeters(center, p.location) }))
    .sort((a, b) => b.dist - a.dist)
  const farthest = sortedByDist[0]!
  let baselinePoi: PoiItem
  let baselineLabel: string

  if (farthest.dist >= 4000) {
    baselinePoi = farthest.poi
    baselineLabel = `对比住「${farthest.poi.district || farthest.poi.name}」外围`
  } else {
    const dirLng = farthest.poi.location.lng - center.lng
    const dirLat = farthest.poi.location.lat - center.lat
    const norm = Math.hypot(dirLng, dirLat) || 0.01
    // ~7.5km 外围参考点（约 0.07 度）
    const scale = 0.068 / norm
    baselinePoi = {
      ...dummyHubPoi,
      id: 'hub-outer-baseline',
      district: `${city}外围片区`,
      location: {
        lng: Number((center.lng + dirLng * scale).toFixed(6)),
        lat: Number((center.lat + dirLat * scale).toFixed(6)),
      },
    }
    baselineLabel = '对比住外围城区'
  }

  const baselineLegs = targetPois.map(p => estimateTravelLeg(baselinePoi, p, 50, strategy))
  const baselineAvgMin = Math.round(baselineLegs.reduce((s, l) => s + l.durationMin, 0) / baselineLegs.length)
  const baselineAvgCost = Math.round(baselineLegs.reduce((s, l) => s + (l.costYuan ?? 0), 0) / baselineLegs.length)

  const estimatedDailySavedMin = Math.max(0, (baselineAvgMin - avgCommuteMin) * 2)
  const estimatedDailySavedYuan = Math.max(0, (baselineAvgCost - avgHubCost) * 2)

  const hotels: HotelCandidate[] = []
  let source: 'amap' | 'estimated' = 'estimated'
  const { webKey } = resolveOptions(options)

  if (webKey) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 4500)
    try {
      await waitAmapQpsSlot(380)
      const url = new URL('https://restapi.amap.com/v3/place/around')
      url.searchParams.set('key', webKey)
      url.searchParams.set('location', `${center.lng},${center.lat}`)
      url.searchParams.set('types', '100100|100102|100103|100104')
      url.searchParams.set('radius', '1800')
      url.searchParams.set('sortrule', 'weight')
      url.searchParams.set('offset', '8')
      url.searchParams.set('extensions', 'all')

      const res = await fetch(url.toString(), { signal: controller.signal })
      if (res.ok) {
        const data = await res.json() as { status?: string; pois?: Record<string, unknown>[] }
        const rawList = data.status === '1' && Array.isArray(data.pois) ? data.pois : []
        for (const raw of rawList) {
          const locStr = String(raw.location || '')
          const [lngS, latS] = locStr.split(',')
          const lng = Number(lngS)
          const lat = Number(latS)
          const name = String(raw.name || '')
          if (!name || !Number.isFinite(lng) || !Number.isFinite(lat)) continue
          const bizExt = (raw.biz_ext && typeof raw.biz_ext === 'object')
            ? (raw.biz_ext as Record<string, unknown>)
            : {}
          hotels.push({
            id: `hotel-${String(raw.id || hotels.length)}`,
            name,
            district: String(raw.business_area || raw.adname || topDistrict),
            address: String(raw.address || topDistrict),
            location: { lng, lat },
            rating: cleanAmapString(raw.rating) ?? cleanAmapString(bizExt.rating),
            cost: cleanAmapString(raw.cost) ?? cleanAmapString(bizExt.cost),
            distanceMeters: haversineMeters(center, { lng, lat }),
          })
          if (hotels.length >= 3) break
        }
        if (hotels.length > 0) source = 'amap'
      }
    } catch {
      // keep estimated hub center without failing
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    center,
    district: topDistrict,
    radiusMeters: 1200,
    avgCommuteMin,
    estimatedDailySavedMin,
    estimatedDailySavedYuan,
    baselineLabel,
    hotels,
    source,
  }
}
