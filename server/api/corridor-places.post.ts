import OpenAI from 'openai'
import type { CorridorPlaceCandidate, PoiItem } from '../../shared/types/itinerary'
import { searchCorridorPlaces } from '../utils/amapMcp'

interface CorridorPlacesBody {
  from: PoiItem
  to: PoiItem
  city: string
  kind?: 'food' | 'cafe'
  excludeIds?: string[]
}

export default defineEventHandler(async (event) => {
  const body = await readBody<CorridorPlacesBody>(event)
  if (!body?.from?.location || !body?.to?.location) {
    throw createError({
      statusCode: 400,
      statusMessage: '缺少起止站点坐标',
    })
  }

  const city = body.city || body.from.city || '上海'
  const kind = body.kind === 'cafe' ? 'cafe' : 'food'
  const config = useRuntimeConfig()
  const result = await searchCorridorPlaces(
    body.from,
    body.to,
    city,
    kind,
    new Set(body.excludeIds ?? []),
    {
      webKey: config.amapWebKey as string,
      mcpUrl: config.amapMcpUrl as string,
    },
  )

  if (result.candidates.length > 0) {
    return result
  }

  // 港澳/境外配额受限或远郊景区无高德周边数据时，用 OpenAI 推荐真实知名顺路餐厅/咖啡馆兜底
  const apiKey = (config.openaiApiKey as string) || process.env.NUXT_OPENAI_API_KEY || ''
  if (!apiKey) return result

  try {
    const client = new OpenAI({
      apiKey,
      baseURL: (config.openaiBaseUrl as string) || process.env.NUXT_OPENAI_BASE_URL || undefined,
      timeout: 5500,
      maxRetries: 0,
    })
    const model = (config.openaiModel as string) || process.env.NUXT_OPENAI_MODEL || 'gpt-4o-mini'
    const completion = await client.chat.completions.create({
      model,
      temperature: 0.35,
      max_tokens: 420,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: [
            '你是本地美食与咖啡向导。请推荐 4 家真实存在于目标区域附近的高口碑餐厅或咖啡/茶室，返回严格 JSON：',
            '{ "places": [{ "name": "店名", "district": "商圈/片区", "address": "简短地址", "rating": "4.6", "cost": "80", "note": "一句话特色" }] }',
            '只推荐真实知名、确实位于两站周边或沿途的店铺。',
          ].join('\n'),
        },
        {
          role: 'user',
          content: `城市：${city}；路线段：从「${body.from.name}（${body.from.district}）」到「${body.to.name}（${body.to.district}）」；需求：${kind === 'cafe' ? '顺路咖啡/茶室/甜品' : '顺路地道美食/特色餐厅'}。`,
        },
      ],
    })
    const raw = completion.choices[0]?.message?.content
    if (raw) {
      const parsed = JSON.parse(raw) as {
        places?: Array<{ name?: string; district?: string; address?: string; rating?: string; cost?: string; note?: string }>
      }
      const places = Array.isArray(parsed.places) ? parsed.places.filter(p => p?.name) : []
      if (places.length > 0) {
        const candidates: CorridorPlaceCandidate[] = places.slice(0, 4).map((p, idx) => {
          const ratio = 0.25 + idx * 0.16
          const lng = Number((body.from.location.lng + (body.to.location.lng - body.from.location.lng) * ratio).toFixed(6))
          const lat = Number((body.from.location.lat + (body.to.location.lat - body.from.location.lat) * ratio).toFixed(6))
          return {
            id: `corridor-llm-${Date.now()}-${idx}`,
            name: String(p.name),
            city,
            district: String(p.district || body.from.district || city),
            address: String(p.address || p.district || body.from.name),
            location: { lng, lat },
            category: kind === 'cafe' ? 'cafe' : 'food',
            indoor: true,
            openTime: '10:00',
            closeTime: '21:30',
            durationMin: kind === 'cafe' ? 40 : 60,
            tags: [kind === 'cafe' ? '咖啡歇脚' : '顺路美食', '高口碑'],
            rating: p.rating ? String(p.rating) : '4.6',
            cost: p.cost ? String(p.cost).replace(/[^\d]/g, '') || undefined : undefined,
            note: p.note ? String(p.note) : undefined,
            source: 'llm_fallback',
            detourMeters: 260 + idx * 120,
            extraMin: 3 + idx * 2,
          }
        })
        return { candidates, source: 'llm' }
      }
    }
  } catch {
    // keep empty fallback
  }

  return result
})
