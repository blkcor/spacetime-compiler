import type { GeoPoint, TransportMode } from '../../shared/types/itinerary'

interface RouteSegmentInput {
  key: string
  from: GeoPoint
  to: GeoPoint
  mode: TransportMode
}

interface RouteGeometryBody {
  segments: RouteSegmentInput[]
}

const POLYLINE_CACHE = new Map<string, { path: [number, number][]; taxiCostYuan?: number; expiresAt: number }>()
const CACHE_TTL_MS = 60 * 60 * 1000

function parseAmapPolylineStr(polyline: string): [number, number][] {
  const pts: [number, number][] = []
  for (const pair of polyline.split(';')) {
    const [lngStr, latStr] = pair.split(',')
    const lng = Number(lngStr)
    const lat = Number(latStr)
    if (Number.isFinite(lng) && Number.isFinite(lat)) {
      pts.push([lng, lat])
    }
  }
  return pts
}

/** 对过密道路点做轻度抽稀（保留首尾与关键拐点），兼顾平滑贴路与渲染性能 */
function downsamplePath(pts: [number, number][], maxPoints = 90): [number, number][] {
  if (pts.length <= maxPoints) return pts
  const step = Math.ceil(pts.length / maxPoints)
  const out: [number, number][] = []
  for (let i = 0; i < pts.length; i += step) {
    out.push(pts[i]!)
  }
  const last = pts[pts.length - 1]!
  if (out[out.length - 1] !== last) out.push(last)
  return out
}

async function fetchSingleRoadPolyline(
  seg: RouteSegmentInput,
  webKey: string,
): Promise<{ path: [number, number][]; taxiCostYuan?: number } | null> {
  const cacheKey = `${seg.mode}:${seg.from.lng.toFixed(4)},${seg.from.lat.toFixed(4)}->${seg.to.lng.toFixed(4)},${seg.to.lat.toFixed(4)}`
  const cached = POLYLINE_CACHE.get(cacheKey)
  if (cached && Date.now() < cached.expiresAt) {
    return { path: cached.path, taxiCostYuan: cached.taxiCostYuan }
  }

  const endpoint = seg.mode === 'walk'
    ? 'https://restapi.amap.com/v3/direction/walking'
    : 'https://restapi.amap.com/v3/direction/driving'

  const url = new URL(endpoint)
  url.searchParams.set('key', webKey)
  url.searchParams.set('origin', `${seg.from.lng},${seg.from.lat}`)
  url.searchParams.set('destination', `${seg.to.lng},${seg.to.lat}`)
  if (seg.mode !== 'walk') {
    url.searchParams.set('strategy', '0')
    url.searchParams.set('extensions', 'all')
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 4500)

  try {
    const res = await fetch(url.toString(), { signal: controller.signal })
    if (!res.ok) return null
    const data = await res.json() as {
      status?: string
      route?: {
        taxi_cost?: string | number
        paths?: Array<{
          steps?: Array<{ polyline?: string }>
        }>
      }
    }
    if (data.status !== '1') return null
    const steps = data.route?.paths?.[0]?.steps
    if (!Array.isArray(steps) || steps.length === 0) return null

    const fullPath: [number, number][] = []
    for (const step of steps) {
      if (!step.polyline) continue
      const parsed = parseAmapPolylineStr(step.polyline)
      for (const pt of parsed) {
        const prev = fullPath[fullPath.length - 1]
        if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) {
          fullPath.push(pt)
        }
      }
    }

    if (fullPath.length < 2) return null
    const compact = downsamplePath(fullPath, 90)
    const rawTaxiCost = Number(data.route?.taxi_cost)
    const taxiCostYuan = seg.mode === 'drive' && Number.isFinite(rawTaxiCost) && rawTaxiCost > 0
      ? Math.round(rawTaxiCost)
      : undefined
    POLYLINE_CACHE.set(cacheKey, { path: compact, taxiCostYuan, expiresAt: Date.now() + CACHE_TTL_MS })
    return { path: compact, taxiCostYuan }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export default defineEventHandler(async (event) => {
  const body = await readBody<RouteGeometryBody>(event)
  if (!body || !Array.isArray(body.segments) || body.segments.length === 0) {
    return {
      paths: {} as Record<string, [number, number][]>,
      taxiCosts: {} as Record<string, number>,
    }
  }

  const config = useRuntimeConfig()
  const webKey = config.amapWebKey as string
  if (!webKey) {
    return {
      paths: {} as Record<string, [number, number][]>,
      taxiCosts: {} as Record<string, number>,
    }
  }

  const limited = body.segments.slice(0, 24)
  const paths: Record<string, [number, number][]> = {}
  const taxiCosts: Record<string, number> = {}

  // 2 并发 + 380ms 间隔拉取真实贴路折线与高德打车估价，避免触发高德个人 Key 的 3 QPS 上限
  let cursor = 0
  let nextSlot = 0
  const workers = Array.from({ length: Math.min(2, limited.length) }, async () => {
    while (cursor < limited.length) {
      const seg = limited[cursor++]!
      const now = Date.now()
      const wait = Math.max(0, nextSlot - now)
      nextSlot = Math.max(now, nextSlot) + 380
      if (wait > 0) await new Promise(r => setTimeout(r, wait))
      const result = await fetchSingleRoadPolyline(seg, webKey)
      if (result) {
        paths[seg.key] = result.path
        if (typeof result.taxiCostYuan === 'number') {
          taxiCosts[seg.key] = result.taxiCostYuan
        }
      }
    }
  })
  await Promise.all(workers)

  return { paths, taxiCosts }
})
