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
export function estimateTravelLeg(from: PoiItem, to: PoiItem, pace = 50): TravelLeg {
  const straightMeters = haversineMeters(from.location, to.location)
  const roadMeters = Math.max(80, Math.round(straightMeters * 1.32))
  const crossDistrict = from.district !== to.district

  // 节奏越慢（pace 越大），可接受步行上限越短（紧凑打卡 1.8km，松弛慢游 0.75km）
  const walkThresholdM = Math.round(1800 - (Math.min(100, Math.max(0, pace)) / 100) * 1050)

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
