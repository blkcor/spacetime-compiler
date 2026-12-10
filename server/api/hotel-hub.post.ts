import OpenAI from 'openai'
import type { HotelCandidate, PoiItem, TransportStrategy } from '../../shared/types/itinerary'
import { recommendHotelHub } from '../utils/amapMcp'

interface HotelHubBody {
  city: string
  pois: PoiItem[]
  strategy?: TransportStrategy
}

export default defineEventHandler(async (event) => {
  const body = await readBody<HotelHubBody>(event)
  if (!body || !Array.isArray(body.pois) || body.pois.length === 0) {
    return { hub: null }
  }

  const city = body.city || body.pois[0]?.city || '上海'
  const config = useRuntimeConfig()
  const hub = await recommendHotelHub(
    body.pois,
    city,
    body.strategy ?? 'balanced',
    {
      webKey: config.amapWebKey as string,
      mcpUrl: config.amapMcpUrl as string,
    },
  )

  // 港澳/境外配额受限导致高德周边酒店为空时，用 OpenAI 推荐真实高口碑酒店补齐
  const apiKey = (config.openaiApiKey as string) || process.env.NUXT_OPENAI_API_KEY || ''
  if (hub && hub.hotels.length === 0 && apiKey) {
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
        temperature: 0.3,
        max_tokens: 320,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: '请推荐 3 家真实位于指定城市核心商圈、交通便利的高口碑酒店，返回严格 JSON：{ "hotels": [{ "name": "酒店名", "address": "简短地址", "rating": "4.7" }] }',
          },
          {
            role: 'user',
            content: `城市：${city}；推荐住店商圈：${hub.district}。`,
          },
        ],
      })
      const raw = completion.choices[0]?.message?.content
      if (raw) {
        const parsed = JSON.parse(raw) as { hotels?: Array<{ name?: string; address?: string; rating?: string }> }
        const list = Array.isArray(parsed.hotels) ? parsed.hotels.filter(h => h?.name) : []
        hub.hotels = list.slice(0, 3).map((h, idx): HotelCandidate => ({
          id: `hotel-llm-${idx}`,
          name: String(h.name),
          district: hub.district,
          address: String(h.address || hub.district),
          location: {
            lng: Number((hub.center.lng + (idx - 1) * 0.002).toFixed(6)),
            lat: Number((hub.center.lat + (idx - 1) * 0.0015).toFixed(6)),
          },
          rating: h.rating ? String(h.rating) : '4.7',
          distanceMeters: 350 + idx * 240,
        }))
      }
    } catch {
      // keep hub center even if LLM fails
    }
  }

  return { hub }
})
