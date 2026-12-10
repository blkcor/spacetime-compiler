import OpenAI from 'openai'
import type { ParseRequest, ParseResult, PoiItem } from '../../shared/types/itinerary'
import { getAllKnownPois, getPresetById, PRESET_SCENARIOS } from '../data/presets'
import { searchPoiWithFallback, type AmapMcpOptions } from './amapMcp'

export interface LlmParserOptions {
  openaiApiKey?: string
  openaiBaseUrl?: string
  openaiModel?: string
  amap?: AmapMcpOptions
}

interface ExtractedIntent {
  city: string
  startTime: string
  pace: number
  candidates: Array<{
    name: string
    mustVisit?: boolean
    note?: string
  }>
}

function detectCityFromText(text: string, cityHint?: string): string {
  if (cityHint) return cityHint
  if (/杭州|西湖|灵隐|良渚|天目里|湖滨/.test(text)) return '杭州'
  if (/北京|国贸|望京|亦庄|三里屯|芳草地/.test(text)) return '北京'
  if (/上海|武康|外滩|安福路|浦东|静安|迪士尼|广富林/.test(text)) return '上海'
  return '上海'
}

function detectStartTime(text: string): string {
  const colonMatch = text.match(/(\d{1,2})\s*[:：]\s*(\d{2})/)
  if (colonMatch) {
    const hh = Math.min(22, Math.max(6, Number(colonMatch[1]))).toString().padStart(2, '0')
    const mm = Math.min(59, Math.max(0, Number(colonMatch[2]))).toString().padStart(2, '0')
    return `${hh}:${mm}`
  }
  const hourMatch = text.match(/(?:早上|上午|中午|下午)?\s*(\d{1,2})\s*点(半)?/)
  if (hourMatch) {
    let hour = Number(hourMatch[1])
    if (/下午/.test(hourMatch[0]) && hour < 12) hour += 12
    const hh = Math.min(22, Math.max(6, hour)).toString().padStart(2, '0')
    const mm = hourMatch[2] ? '30' : '00'
    return `${hh}:${mm}`
  }
  return '09:30'
}

function detectPace(text: string): number {
  if (/特种兵|极限|高效|紧凑|多打卡|商务/.test(text)) return 25
  if (/松弛|慢慢|休闲|约会|不赶|躺平/.test(text)) return 70
  return 45
}

/** 本地规则引擎兜底：按文本中出现顺序提取已知 POI，保留原始乱序用于展示“蜘蛛网” */
function parseLocally(text: string, cityHint?: string): {
  city: string
  startTime: string
  pace: number
  pois: PoiItem[]
  unmatchedNames: string[]
} {
  const city = detectCityFromText(text, cityHint)
  const startTime = detectStartTime(text)
  const pace = detectPace(text)

  const knownPois = getAllKnownPois(city)
  const hits: Array<{ index: number; poi: PoiItem }> = []
  const seenIds = new Set<string>()

  for (const poi of knownPois) {
    if (seenIds.has(poi.id)) continue
    const keywords = [poi.name, ...(poi.aliases ?? [])]
    let earliestIdx = Number.POSITIVE_INFINITY
    for (const kw of keywords) {
      const idx = text.indexOf(kw)
      if (idx !== -1 && idx < earliestIdx) {
        earliestIdx = idx
      }
    }
    if (Number.isFinite(earliestIdx)) {
      seenIds.add(poi.id)
      const snippet = text.slice(Math.max(0, earliestIdx - 4), earliestIdx + 24)
      const mustVisit = poi.mustVisit || /必去|必拍|必须/.test(snippet)
      hits.push({
        index: earliestIdx,
        poi: { ...poi, mustVisit },
      })
    }
  }

  hits.sort((a, b) => a.index - b.index)

  // 若用户输入的文本未命中内置词库，尝试按行抽取候选名称供提示
  const unmatchedNames: string[] = []
  if (hits.length === 0) {
    const lines = text
      .split(/[\n,，、;；]+/)
      .map(s => s.replace(/^[\d.\-*•\s]+/, '').trim())
      .filter(s => s.length >= 2 && s.length <= 20)
    unmatchedNames.push(...lines.slice(0, 8))
  }

  return {
    city,
    startTime,
    pace,
    pois: hits.map(h => h.poi),
    unmatchedNames,
  }
}

async function extractWithOpenAI(
  req: ParseRequest,
  options?: LlmParserOptions,
): Promise<ExtractedIntent | null> {
  const apiKey = options?.openaiApiKey ?? process.env.NUXT_OPENAI_API_KEY ?? ''
  if (!apiKey) return null

  const baseURL = options?.openaiBaseUrl ?? process.env.NUXT_OPENAI_BASE_URL ?? 'https://dashscope.aliyuncs.com/compatible-mode/v1'
  const model = options?.openaiModel ?? process.env.NUXT_OPENAI_MODEL ?? 'qwen4-max'

  const client = new OpenAI({ apiKey, baseURL, timeout: 15_000 })

  const systemPrompt = [
    '你是“物理时空编译器”的意图解析器。请从用户的非结构化文案或截图中提取目标城市、出发时间、节奏偏好以及按原文顺序排列的候选地点列表。',
    '如果用户仅给出模糊出行意图或目标城市而未列出具体景点（例如“我想去成都玩三天”“周末去西安逛逛”），请主动为该城市规划推荐 6~8 个真实、具体、高德地图可检索的代表性地点（尽量包含市区热门点与 1~2 个距离较远的特色景点，便于编译器展示微商圈聚类与空间孤岛剔除），严禁返回空数组。',
    '仅输出合法 JSON，不要包含 Markdown 代码块或多余说明，结构如下：',
    '{"city":"成都","startTime":"09:30","pace":50,"candidates":[{"name":"宽窄巷子","mustVisit":false,"note":"特色街区"}]}',
    '仅当用户原文明确要求“必去/必拍/必须”时才将 mustVisit 设为 true，其余一律设为 false。pace 范围 0-100（0=特种兵打卡，50=均衡，100=松弛慢游）。',
  ].join('\n')

  const userContent: OpenAI.Chat.Completions.ChatCompletionContentPart[] = []
  if (req.text?.trim()) {
    userContent.push({ type: 'text', text: req.text.trim() })
  }
  if (req.imageDataUrl) {
    userContent.push({
      type: 'image_url',
      image_url: { url: req.imageDataUrl },
    })
  }
  if (userContent.length === 0) return null

  try {
    const resp = await client.chat.completions.create({
      model,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
    })
    const content = resp.choices[0]?.message?.content?.trim()
    if (!content) return null
    const cleaned = content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
    const parsed = JSON.parse(cleaned) as Partial<ExtractedIntent>
    if (!Array.isArray(parsed.candidates) || parsed.candidates.length === 0) return null
    return {
      city: parsed.city || req.cityHint || '上海',
      startTime: parsed.startTime || '09:30',
      pace: typeof parsed.pace === 'number' ? Math.min(100, Math.max(0, parsed.pace)) : 45,
      candidates: parsed.candidates
        .filter(c => c && typeof c.name === 'string' && c.name.trim().length > 0)
        .map(c => ({
          name: c.name.trim(),
          mustVisit: Boolean(c.mustVisit),
          note: c.note,
        })),
    }
  } catch {
    return null
  }
}

/**
 * 多源意图解析与空间对齐主入口
 */
export async function parseItineraryIntent(
  req: ParseRequest,
  options?: LlmParserOptions,
): Promise<ParseResult> {
  // 1. 直接加载内置魔鬼场景包
  if (req.presetId) {
    const preset = getPresetById(req.presetId) ?? PRESET_SCENARIOS[0]!
    return {
      city: preset.city,
      startTime: preset.startTime,
      pace: preset.pace,
      pois: preset.pois.map(p => ({ ...p })),
      unmatchedNames: [],
      summary: `已加载内置场景「${preset.title}」，共 ${preset.pois.length} 个候选地点`,
      parserSource: 'preset',
      amapSource: 'local_dataset',
    }
  }

  const rawText = req.text?.trim() ?? ''

  // 2. 配置了 OpenAI Key 时走真实 LLM / VLM 解析，再经高德 MCP 对齐
  const extracted = await extractWithOpenAI(req, options)
  if (extracted) {
    const aligned: PoiItem[] = []
    const unmatchedNames: string[] = []
    let usedAmapMcp = false

    for (const candidate of extracted.candidates) {
      const { poi, source } = await searchPoiWithFallback(candidate.name, extracted.city, options?.amap)
      if (source === 'amap_mcp') usedAmapMcp = true
      if (poi) {
        aligned.push({
          ...poi,
          mustVisit: candidate.mustVisit || poi.mustVisit,
          note: candidate.note || poi.note,
        })
      } else {
        unmatchedNames.push(candidate.name)
      }
    }

    if (aligned.length > 0) {
      return {
        city: extracted.city,
        startTime: extracted.startTime,
        pace: extracted.pace,
        pois: aligned,
        unmatchedNames,
        summary: `已通过大模型提取 ${extracted.candidates.length} 个地点并完成空间对齐（成功 ${aligned.length} 个）`,
        parserSource: 'openai',
        amapSource: usedAmapMcp ? 'amap_mcp' : 'local_dataset',
      }
    }
  }

  // 3. 无 OpenAI Key 时的本地规则兜底
  const local = parseLocally(rawText, req.cityHint)
  return {
    city: local.city,
    startTime: local.startTime,
    pace: local.pace,
    pois: local.pois,
    unmatchedNames: local.unmatchedNames,
    summary: local.pois.length > 0
      ? `本地规则引擎已识别 ${local.city} ${local.pois.length} 个地点（出发 ${local.startTime}）`
      : '未解析到具体地点（若刚修改 .env 请重启 pnpm dev 使大模型与高德 Key 生效，或直接输入具体景点/选择内置场景包）',
    parserSource: 'local_rules',
    amapSource: 'local_dataset',
  }
}
