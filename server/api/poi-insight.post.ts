import OpenAI from 'openai'
import type { PoiInsightResponse, PoiItem, PoiReviewHighlight } from '../../shared/types/itinerary'
import { fetchAmapPoiVisuals } from '../utils/amapMcp'

interface PoiInsightRequest {
  poi: PoiItem
  arrivalText?: string
}

const INSIGHT_CACHE_TTL_MS = 30 * 60 * 1000
const insightCache = new Map<string, { data: PoiInsightResponse; expiresAt: number }>()

function getTimeSlotBucket(arrivalText?: string): { bucket: string; label: string } {
  if (!arrivalText) return { bucket: 'day', label: '日间到访' }
  const match = arrivalText.match(/^(\d{1,2}):(\d{2})/)
  if (!match) return { bucket: 'day', label: `${arrivalText} 到访` }
  const hour = Number(match[1])
  if (hour < 11) return { bucket: 'morning', label: `${arrivalText} 上午时段` }
  if (hour < 14) return { bucket: 'noon', label: `${arrivalText} 午间时段` }
  if (hour < 16) return { bucket: 'afternoon', label: `${arrivalText} 午后时段` }
  if (hour < 19) return { bucket: 'sunset', label: `${arrivalText} 傍晚日落时段` }
  return { bucket: 'evening', label: `${arrivalText} 夜间时段` }
}

function buildFallbackInsight(
  poi: PoiItem,
  photos: string[],
  rating: string | undefined,
  cost: string | undefined,
  openTimeDesc: string | undefined,
  arrivalText: string | undefined,
  fromAmap: boolean,
): PoiInsightResponse {
  const { bucket, label } = getTimeSlotBucket(arrivalText)
  const categoryVibes: Record<PoiItem['category'], string> = {
    culture: '空间叙事感强，建筑与展陈细节耐看，适合放慢步调细品。',
    food: '烟火气与本地风味兼具，建议避开饭点高峰以获得更舒适的体验。',
    cafe: '街区松弛感拉满，适合点一杯手冲歇脚、顺带观察城市日常。',
    landmark: '辨识度极高的城市地标，周边街景层次丰富，随手拍都很出片。',
    shopping: '独立店铺与设计感橱窗密集，边逛边拍很容易超出预期停留时间。',
    nature: '开阔舒展的户外视野，光线与风感极佳，是切换城市节奏的好去处。',
    business: '动线清晰、交通便利，周边配套成熟，适合作为高效行程锚点。',
    nightlife: '入夜后灯光氛围渐浓，越晚越有松弛的城市夜生活气息。',
  }

  const slotTips: Record<string, string> = {
    morning: `${label}人流相对柔和，光线通透，适合优先打卡核心机位与主展区。`,
    noon: `${label}阳光较强，${poi.indoor ? '室内冷气与遮阴友好，正好避开正午暴晒。' : '建议优先走树荫动线或顺路补充水分。'}`,
    afternoon: `${label}光线斜照柔和，街区与建筑立面质感最好，适合慢逛拍照。`,
    sunset: `${label}临近黄金日落与蓝调时刻，${poi.indoor ? '可留意临窗或露台观景位。' : '户外光影层次极佳，建议预留拍照时间。'}`,
    evening: `${label}夜景灯光亮起，氛围感显著提升，记得留意最晚入场/打烊时间（${poi.closeTime}）。`,
    day: `建议预留约 ${poi.durationMin} 分钟体验，关注营业时间 ${poi.openTime}-${poi.closeTime}。`,
  }

  const tagSummary = poi.tags.slice(0, 3).join(' · ') || '人气打卡'
  const reviews: PoiReviewHighlight[] = [
    {
      author: '高德常客',
      tag: poi.tags[0] || '实景印象',
      text: poi.note
        ? `${poi.note}。整体围绕「${tagSummary}」很有辨识度，实地观感比单纯看地图更有氛围。`
        : `位于${poi.district}，围绕「${tagSummary}」体验感很完整，实地走一圈很有记忆点。`,
      tone: 'praise',
    },
    {
      author: '路线玩家',
      tag: poi.indoor ? '室内友好' : '出片机位',
      text: poi.indoor
        ? `全程室内空间不受天气影响，建议留足 ${poi.durationMin} 分钟慢慢逛，不用赶场。`
        : `户外空间尺度开阔，建议穿舒适步行鞋，顺着周边${poi.district}街区一起逛更顺路。`,
      tone: 'praise',
    },
    {
      author: '避坑贴士',
      tag: '时间提醒',
      text: `营业参考 ${openTimeDesc || `${poi.openTime}-${poi.closeTime}`}，${cost ? `人均约 ¥${cost}，` : ''}建议按行程节奏卡点到达避免排队或吃闭门羹。`,
      tone: 'tip',
    },
  ]

  return {
    poiId: poi.id,
    photos,
    rating,
    cost,
    openTimeDesc,
    atmosphere: categoryVibes[poi.category] || categoryVibes.landmark,
    timeSlotTip: slotTips[bucket] || slotTips.day!,
    reviews,
    source: fromAmap ? 'amap_local' : 'local',
  }
}

export default defineEventHandler(async (event): Promise<PoiInsightResponse> => {
  const body = await readBody<PoiInsightRequest>(event)
  if (!body?.poi?.name) {
    throw createError({
      statusCode: 400,
      statusMessage: '缺少地点信息',
    })
  }

  const { poi, arrivalText } = body
  const { bucket, label } = getTimeSlotBucket(arrivalText)
  const cacheKey = `${poi.city.trim().toLowerCase()}::${poi.name.trim().toLowerCase()}::${bucket}`
  const hit = insightCache.get(cacheKey)
  if (hit && Date.now() <= hit.expiresAt) {
    return {
      ...hit.data,
      poiId: poi.id,
    }
  }

  // 1. 若当前 POI 尚无高德实景图，按需补全真实高德 photos / rating / cost / opentime2
  let photos = Array.isArray(poi.photos) ? poi.photos.filter(Boolean) : []
  let rating = poi.rating
  let cost = poi.cost
  let openTimeDesc = poi.openTimeDesc
  let fromAmap = photos.length > 0 || Boolean(rating)

  if (photos.length === 0 || !rating) {
    const config = useRuntimeConfig()
    const visuals = await fetchAmapPoiVisuals(poi.name, poi.city, {
      webKey: config.amapWebKey as string,
      mcpUrl: config.amapMcpUrl as string,
    })
    if (visuals.photos.length > 0) photos = visuals.photos
    if (!rating && visuals.rating) rating = visuals.rating
    if (!cost && visuals.cost) cost = visuals.cost
    if (!openTimeDesc && visuals.openTimeDesc) openTimeDesc = visuals.openTimeDesc
    if (visuals.fromAmap) fromAmap = true
  }

  const fallback = buildFallbackInsight(poi, photos, rating, cost, openTimeDesc, arrivalText, fromAmap)

  // 2. 若配置 OpenAI，则基于真实地点信息生成凝练的「高德口碑式游客印象 + 时段贴士」
  const config = useRuntimeConfig()
  const apiKey = (config.openaiApiKey as string) || process.env.NUXT_OPENAI_API_KEY || ''
  if (!apiKey) {
    insightCache.set(cacheKey, { data: fallback, expiresAt: Date.now() + INSIGHT_CACHE_TTL_MS })
    return fallback
  }

  try {
    const client = new OpenAI({
      apiKey,
      baseURL: (config.openaiBaseUrl as string) || process.env.NUXT_OPENAI_BASE_URL || undefined,
      timeout: 4500,
      maxRetries: 0,
    })
    const model = (config.openaiModel as string) || process.env.NUXT_OPENAI_MODEL || 'gpt-4o-mini'

    const completion = await client.chat.completions.create({
      model,
      temperature: 0.45,
      max_tokens: 420,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: [
            '你是高德地图口碑摘要编辑。请基于给定的真实中国城市地点信息，输出简洁、接地气、像真实游客评价摘要的 JSON，帮助用户直观感受这个地方。',
            '严格输出 JSON 对象，字段如下：',
            '{',
            '  "atmosphere": "一句话画面感描述（20~36字，描述建筑/街景/味觉或空间氛围，不要空泛套话）",',
            '  "timeSlotTip": "结合用户预计抵达时段的一句实用贴士（20~38字，如光线/排队/最晚入馆/避晒）",',
            '  "reviews": [',
            '    { "author": "4字内游客身份如街拍达人/本地老饕/亲子出游/避坑提醒", "tag": "2~4字标签", "text": "24~44字真实感短评或具体看点", "tone": "praise 或 tip" }',
            '  ]',
            '}',
            '要求：reviews 固定返回 3 条（2 条 praise 讲真实看点与氛围，1 条 tip 讲排队/预约/动线/避坑）；不得编造不存在的门票价格或虚假数据。',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({
            city: poi.city,
            name: poi.name,
            district: poi.district,
            address: poi.address,
            category: poi.category,
            indoor: poi.indoor,
            tags: poi.tags,
            note: poi.note,
            rating,
            cost,
            openTime: openTimeDesc || `${poi.openTime}-${poi.closeTime}`,
            plannedDurationMin: poi.durationMin,
            arrivalContext: label,
          }),
        },
      ],
    })

    const rawContent = completion.choices[0]?.message?.content
    if (rawContent) {
      const parsed = JSON.parse(rawContent) as Partial<PoiInsightResponse>
      const validReviews = Array.isArray(parsed.reviews)
        ? parsed.reviews
            .filter(r => r && typeof r.text === 'string' && r.text.trim().length > 0)
            .slice(0, 3)
            .map((r): PoiReviewHighlight => ({
              author: String(r.author || '高德游客').slice(0, 8),
              tag: String(r.tag || '大家都在说').slice(0, 8),
              text: String(r.text).trim(),
              tone: r.tone === 'tip' ? 'tip' : 'praise',
            }))
        : []

      const result: PoiInsightResponse = {
        poiId: poi.id,
        photos,
        rating,
        cost,
        openTimeDesc,
        atmosphere: typeof parsed.atmosphere === 'string' && parsed.atmosphere.trim()
          ? parsed.atmosphere.trim()
          : fallback.atmosphere,
        timeSlotTip: typeof parsed.timeSlotTip === 'string' && parsed.timeSlotTip.trim()
          ? parsed.timeSlotTip.trim()
          : fallback.timeSlotTip,
        reviews: validReviews.length >= 2 ? validReviews : fallback.reviews,
        source: 'amap_llm',
      }
      insightCache.set(cacheKey, { data: result, expiresAt: Date.now() + INSIGHT_CACHE_TTL_MS })
      return result
    }
  } catch {
    // 静默降级至本地口碑摘要，绝不阻塞卡片展示
  }

  insightCache.set(cacheKey, { data: fallback, expiresAt: Date.now() + INSIGHT_CACHE_TTL_MS })
  return fallback
})
