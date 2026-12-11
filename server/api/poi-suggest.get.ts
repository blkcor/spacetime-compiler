import type { GeoPoint } from '../../shared/types/itinerary'
import { getAllKnownPois } from '../data/presets'

export interface PoiSuggestionItem {
  id: string
  name: string
  district: string
  address: string
  location: GeoPoint
}

const SUGGEST_CACHE_TTL_MS = 5 * 60 * 1000
const suggestCache = new Map<string, { items: PoiSuggestionItem[]; expiresAt: number }>()

function cleanStr(val: unknown): string {
  return typeof val === 'string' ? val.trim() : ''
}

export default defineEventHandler(async (event): Promise<{ items: PoiSuggestionItem[] }> => {
  const query = getQuery(event)
  const q = cleanStr(query.q)
  const city = cleanStr(query.city)
  const kind = cleanStr(query.kind) === 'hotel' ? 'hotel' : 'any'

  if (!q) return { items: [] }

  const cacheKey = `${city.toLowerCase()}::${kind}::${q.toLowerCase()}`
  const hit = suggestCache.get(cacheKey)
  if (hit && Date.now() <= hit.expiresAt) {
    return { items: hit.items }
  }

  const config = useRuntimeConfig()
  const webKey = (config.amapWebKey as string) || process.env.NUXT_AMAP_WEB_KEY || ''

  if (webKey) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 3500)
    try {
      const url = new URL('https://restapi.amap.com/v3/assistant/inputtips')
      url.searchParams.set('key', webKey)
      url.searchParams.set('keywords', q)
      if (city) {
        url.searchParams.set('city', city)
        url.searchParams.set('citylimit', 'true')
      }
      url.searchParams.set('datatype', 'poi')
      if (kind === 'hotel') {
        url.searchParams.set('type', '100100')
      }

      const res = await fetch(url.toString(), { signal: controller.signal })
      if (res.ok) {
        const data = await res.json() as {
          status?: string
          tips?: Array<Record<string, unknown>>
        }
        if (data.status === '1' && Array.isArray(data.tips)) {
          const items: PoiSuggestionItem[] = []
          for (const tip of data.tips) {
            const locStr = cleanStr(tip.location)
            const [lngS, latS] = locStr.split(',')
            const lng = Number(lngS)
            const lat = Number(latS)
            const name = cleanStr(tip.name)
            if (!name || !Number.isFinite(lng) || !Number.isFinite(lat)) continue
            const rawDistrict = cleanStr(tip.district)
            // 精简省市前缀（如 "湖北省武汉市武昌区" -> "武昌区"）
            const shortDistrict = rawDistrict.replace(/^.*?[省市](?=[^省市]+区|[^省市]+县)/, '') || rawDistrict || city
            items.push({
              id: cleanStr(tip.id) || `tip-${lng.toFixed(4)}-${lat.toFixed(4)}`,
              name,
              district: shortDistrict,
              address: cleanStr(tip.address) || shortDistrict,
              location: { lng, lat },
            })
            if (items.length >= 6) break
          }
          suggestCache.set(cacheKey, { items, expiresAt: Date.now() + SUGGEST_CACHE_TTL_MS })
          return { items }
        }
      }
    } catch {
      // fall through to local fallback
    } finally {
      clearTimeout(timer)
    }
  }

  // 无 Key 兜底：从本地预设 POI 池模糊匹配
  const lower = q.toLowerCase()
  const localItems: PoiSuggestionItem[] = getAllKnownPois(city || undefined)
    .filter(p => p.name.toLowerCase().includes(lower) || p.address.toLowerCase().includes(lower))
    .slice(0, 6)
    .map(p => ({
      id: p.id,
      name: p.name,
      district: p.district,
      address: p.address,
      location: p.location,
    }))

  return { items: localItems }
})
