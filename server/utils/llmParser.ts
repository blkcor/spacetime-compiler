import OpenAI from 'openai'
import type {
  ClarifyGroup,
  ClarifyRequest,
  ClarifyResult,
  ParseRequest,
  ParseResult,
  PoiItem,
  RefineRequest,
  RefineResult,
} from '../../shared/types/itinerary'
import { getAllKnownPois, getPresetById, PRESET_SCENARIOS } from '../data/presets'
import { batchSearchPoisWithFallback, type AmapMcpOptions } from './amapMcp'
import { compileItinerary } from './compiler'

export interface LlmParserOptions {
  openaiApiKey?: string
  openaiBaseUrl?: string
  openaiModel?: string
  amap?: AmapMcpOptions
}

export interface ParseStreamCallbacks {
  onStage?: (stage: 'intent' | 'align', message: string, progress: number) => void
  onIntent?: (info: {
    city: string
    days: number
    startTime: string
    pace: number
    candidateCount: number
    candidateNames: string[]
    parserSource: ParseResult['parserSource']
  }) => void
  onPoiAligned?: (index: number, total: number, poi: PoiItem, source: 'amap_mcp' | 'local_dataset') => void
  onPoiMissed?: (index: number, total: number, name: string) => void
}

interface ExtractedIntent {
  city: string
  days: number
  startTime: string
  pace: number
  candidates: Array<{
    name: string
    mustVisit?: boolean
    note?: string
  }>
}

const CITY_PATTERNS: Array<{ city: string; pattern: RegExp }> = [
  { city: '成都', pattern: /成都|宽窄巷子|武侯祠|锦里|熊猫基地|大熊猫|都江堰|青城山|春熙路|太古里|玉林路|东郊记忆|杜甫草堂|三星堆/ },
  { city: '杭州', pattern: /杭州|西湖|灵隐|良渚|天目里|湖滨|雷峰塔|宋城/ },
  { city: '北京', pattern: /北京|国贸|望京|亦庄|三里屯|芳草地|故宫|长城|颐和园|环球影城|南锣鼓巷/ },
  { city: '上海', pattern: /上海|武康|外滩|安福路|浦东|静安|迪士尼|广富林|陆家嘴|豫园|田子坊/ },
  { city: '重庆', pattern: /重庆|洪崖洞|解放碑|李子坝|磁器口|鹅岭|南山一棵树|观音桥/ },
  { city: '西安', pattern: /西安|兵马俑|大雁塔|大唐不夜城|回民街|华清宫|城墙|陕历博/ },
  { city: '南京', pattern: /南京|夫子庙|中山陵|玄武湖|新街口|老门东|鸡鸣寺|总统府/ },
  { city: '苏州', pattern: /苏州|拙政园|平江路|金鸡湖|虎丘|寒山寺|山塘街/ },
  { city: '广州', pattern: /广州|小蛮腰|广州塔|沙面|永庆坊|长隆|珠江新城/ },
  { city: '深圳', pattern: /深圳|南山|世界之窗|大梅沙|深圳湾|华侨城/ },
  { city: '厦门', pattern: /厦门|鼓浪屿|曾厝垵|沙坡尾|南普陀|环岛路/ },
  { city: '青岛', pattern: /青岛|栈桥|八大关|崂山|五四广场|信号山/ },
  { city: '长沙', pattern: /长沙|橘子洲|岳麓山|五一广场|茶颜悦色|太平老街/ },
  { city: '武汉', pattern: /武汉|黄鹤楼|东湖|户部巷|江汉路|昙华林/ },
  { city: '大理', pattern: /大理|洱海|苍山|双廊|喜洲/ },
  { city: '丽江', pattern: /丽江|玉龙雪山|束河|泸沽湖/ },
  { city: '三亚', pattern: /三亚|亚龙湾|蜈支洲|海棠湾|天涯海角/ },
  { city: '昆明', pattern: /昆明|滇池|石林|翠湖/ },
  { city: '天津', pattern: /天津|五大道|意式风情|天津之眼/ },
  { city: '哈尔滨', pattern: /哈尔滨|中央大街|冰雪大世界|索菲亚/ },
  { city: '阿勒泰', pattern: /阿勒泰|喀纳斯|禾木|白哈巴|五彩滩|可可托海/ },
  { city: '新疆', pattern: /新疆|乌鲁木齐|伊犁|赛里木湖|吐鲁番|喀什/ },
]

export function detectCityFromText(text: string, cityHint?: string): string {
  for (const item of CITY_PATTERNS) {
    if (item.pattern.test(text)) return item.city
  }
  const explicitMatch = text.match(/(?:去|到|在|逛|游)\s*([\u4e00-\u9fa5]{2,4}?)(?:市|省|自治区|玩|旅|逛|出差|呆|待|\d|一|二|两|三|四|五|六|七)/)
  if (explicitMatch && explicitMatch[1] && !/周末|假期|附近|市区|周边/.test(explicitMatch[1])) {
    return explicitMatch[1].replace(/[玩游逛市省]+$/, '') || explicitMatch[1]
  }
  if (cityHint) return cityHint
  return '上海'
}

const CN_NUM_MAP: Record<string, number> = {
  一: 1,
  二: 2,
  两: 2,
  俩: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
}

export function hasExplicitDays(text: string): boolean {
  return /([1-7]|[一二两俩三四五六七])\s*(?:天|日)|一周|七天|7天|小长假|三天两晚|周末两天|两天一夜|双休/.test(text)
}

export function hasExplicitPace(text: string): boolean {
  return /特种兵|极限|高效|紧凑|多打卡|商务|松弛|慢慢|休闲|约会|不赶|躺平|慢游|轻松|舒缓|别太累/.test(text)
}

export function detectDaysFromText(text: string, daysHint?: number): number {
  const numDayMatch = text.match(/([1-7]|[一二两俩三四五六七])\s*(?:天|日)/)
  if (numDayMatch?.[1]) {
    const raw = numDayMatch[1]
    const parsed = CN_NUM_MAP[raw] ?? Number(raw)
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 7) {
      return parsed
    }
  }
  if (/一周|七天|7天/.test(text)) return 7
  if (/小长假|三天两晚/.test(text)) return 3
  if (/周末两天|两天一夜|双休/.test(text)) return 2
  if (typeof daysHint === 'number' && daysHint >= 1 && daysHint <= 7) {
    return Math.round(daysHint)
  }
  return 1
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
  if (/午后|下午开始|下午出发|夜游为主/.test(text)) return '13:30'
  if (/睡懒觉|松弛|慢慢|休闲|不赶|躺平|慢游|轻松|别太累/.test(text)) return '10:30'
  if (/特种兵|早起|早鸟|赶早|新疆|阿勒泰|川西|自驾|长途/.test(text)) return '08:30'
  return '09:30'
}

function detectPace(text: string): number {
  if (/特种兵|极限|高效|紧凑|多打卡|商务/.test(text)) return 25
  if (/松弛|慢慢|休闲|约会|不赶|躺平|慢游|轻松|舒缓|别太累/.test(text)) return 70
  return 45
}

function createOpenAIClient(options?: LlmParserOptions, timeoutMs = 15_000): { client: OpenAI; model: string } | null {
  const apiKey = options?.openaiApiKey ?? process.env.NUXT_OPENAI_API_KEY ?? ''
  if (!apiKey) return null
  const baseURL = options?.openaiBaseUrl ?? process.env.NUXT_OPENAI_BASE_URL ?? 'https://dashscope.aliyuncs.com/compatible-mode/v1'
  const model = options?.openaiModel ?? process.env.NUXT_OPENAI_MODEL ?? 'qwen4-max'
  return {
    client: new OpenAI({ apiKey, baseURL, timeout: timeoutMs }),
    model,
  }
}

function countConcreteListItems(text: string): number {
  const numbered = text.match(/(?:^|\n)\s*\d+[.、)\s]/g)?.length ?? 0
  if (numbered >= 3) return numbered
  const delimiters = text.split(/[\n、,，;；]+/).map(s => s.trim()).filter(s => s.length >= 2 && s.length <= 24)
  return delimiters.length
}

const CITY_FALLBACK_ANCHORS: Record<string, Array<{ label: string; poiName: string; hint: string }>> = {
  成都: [
    { label: '🐼 大熊猫基地', poiName: '成都大熊猫繁育研究基地', hint: '建议早去' },
    { label: '🌊 都江堰水利', poiName: '都江堰景区', hint: '远郊独立一日' },
    { label: '🍵 人民公园喝茶', poiName: '人民公园 · 鹤鸣茶社', hint: '地道慢生活' },
    { label: '🏮 武侯祠 & 锦里', poiName: '武侯祠博物馆', hint: '红墙人文' },
    { label: '📸 东郊记忆', poiName: '东郊记忆', hint: '工业风出片' },
    { label: '🌶️ 玉林路火锅小酒馆', poiName: '玉林路美食与小酒馆', hint: '夜间烟火' },
  ],
  上海: [
    { label: '🏛️ 浦东美术馆', poiName: '浦东美术馆', hint: '镜厅日落' },
    { label: '🌳 武康大楼 & 安福路', poiName: '武康大楼', hint: '梧桐区漫步' },
    { label: '🌉 外滩源 & 北外滩', poiName: '外滩源 & 乍浦路桥', hint: '三件套机位' },
    { label: '🏰 迪士尼小镇', poiName: '上海迪士尼小镇', hint: '川沙远郊' },
    { label: '🏺 广富林遗址', poiName: '广富林文化遗址', hint: '松江远郊' },
  ],
  杭州: [
    { label: '🛶 西湖 & 断桥', poiName: '断桥残雪 & 北山街', hint: '西湖核心' },
    { label: '🙏 灵隐寺', poiName: '灵隐寺', hint: '早去避人流' },
    { label: '🎨 天目里', poiName: '天目里 OōEli', hint: '设计美学' },
    { label: '🏺 良渚博物院', poiName: '良渚博物院', hint: '余杭远郊' },
  ],
  北京: [
    { label: '🏯 故宫博物院', poiName: '故宫博物院', hint: '中轴线必去' },
    { label: '🧱 慕田峪长城', poiName: '慕田峪长城', hint: '远郊一日专线' },
    { label: '🌿 颐和园', poiName: '颐和园', hint: '皇家园林' },
    { label: '🎨 798 艺术区', poiName: '798艺术区', hint: '当代艺术' },
  ],
  重庆: [
    { label: '🏮 洪崖洞民俗风貌区', poiName: '洪崖洞民俗风貌区', hint: '赛博夜景' },
    { label: '🚝 李子坝轻轨穿楼', poiName: '李子坝轻轨站观景台', hint: '魔幻地标' },
    { label: '🏙️ 解放碑 & 山城步道', poiName: '解放碑步行街', hint: '渝中核心' },
    { label: '🎨 鹅岭二厂文创公园', poiName: '鹅岭二厂文创公园', hint: '江景出片' },
    { label: '⛰️ 武隆天生三桥', poiName: '武隆天生三桥', hint: '远郊专线日' },
    { label: '🏮 磁器口古镇', poiName: '磁器口古镇', hint: '古镇美食' },
  ],
  西安: [
    { label: '🗿 秦始皇兵马俑', poiName: '秦始皇兵马俑博物馆', hint: '临潼远郊专线' },
    { label: '🏮 大雁塔 & 大唐不夜城', poiName: '大唐不夜城', hint: '夜游核心' },
    { label: '🏛️ 陕西历史博物馆', poiName: '陕西历史博物馆', hint: '国宝必看' },
    { label: '🚴 西安城墙', poiName: '西安城墙永宁门', hint: '傍晚骑行' },
    { label: '🍜 回民街 & 洒金桥', poiName: '洒金桥美食街', hint: '地道小吃' },
  ],
  南京: [
    { label: '🌳 中山陵 & 音乐台', poiName: '中山陵景区', hint: '紫金山片区' },
    { label: '🏛️ 南京博物院', poiName: '南京博物院', hint: '民国馆必逛' },
    { label: '🏮 老门东 & 夫子庙', poiName: '老门东历史街区', hint: '秦淮夜景' },
    { label: '🌸 鸡鸣寺 & 玄武湖', poiName: '古鸡鸣寺', hint: '老城漫步' },
  ],
  厦门: [
    { label: '🏝️ 鼓浪屿', poiName: '鼓浪屿', hint: '轮渡一日漫游' },
    { label: '🎨 沙坡尾艺术西区', poiName: '沙坡尾艺术西区', hint: '文艺拍照' },
    { label: '🚲 环岛路骑行', poiName: '厦门环岛路', hint: '海滨日落' },
    { label: '🙏 南普陀寺', poiName: '南普陀寺', hint: '厦大片区' },
  ],
}

function countMentionedKnownPois(text: string, city: string): number {
  const knownPois = getAllKnownPois(city)
  let count = 0
  for (const poi of knownPois) {
    const keywords = [poi.name, ...(poi.aliases ?? [])]
    if (keywords.some(kw => text.includes(kw))) {
      count++
    }
  }
  return count
}

function buildLocalClarifyResult(text: string, mode: 'clarify' | 'rewrite'): ClarifyResult {
  const city = detectCityFromText(text)
  const days = detectDaysFromText(text)
  const daysExplicit = hasExplicitDays(text)
  const paceExplicit = hasExplicitPace(text)
  const startTime = detectStartTime(text)
  const pace = detectPace(text)
  const concreteCount = countConcreteListItems(text)
  const mentionedHits = countMentionedKnownPois(text, city)
  const needsClarification = mode === 'clarify'
    ? concreteCount < 3 && mentionedHits < 3
    : true

  const mustMatch = text.match(/([\u4e00-\u9fa5]{2,10}?)(?:是我必须去的|是必去的|必须去|一定要去|必去)/)
  const userMustPlace = mustMatch?.[1]?.replace(/^(?:其中|尤其|特别是|并且|而且|还有)/, '').trim()

  const cityAnchors = CITY_FALLBACK_ANCHORS[city] ?? (
    city === '阿勒泰' || city === '新疆'
      ? [
          { label: '🏔️ 喀纳斯景区', poiName: '喀纳斯景区', hint: '阿勒泰核心风光' },
          { label: '🏡 禾木村', poiName: '禾木村', hint: '晨雾木屋与日落' },
          { label: '🌅 五彩滩', poiName: '五彩滩景区', hint: '雅丹日落机位' },
          { label: '🌲 可可托海', poiName: '可可托海景区', hint: '峡谷秘境' },
        ]
      : [
          { label: `🏛️ ${city}地标人文`, poiName: `${city}博物馆`, hint: '文化核心' },
          { label: `🏮 ${city}老街烟火`, poiName: `${city}步行街`, hint: 'Citywalk' },
          { label: `🌿 ${city}自然风光`, poiName: `${city}风景区`, hint: '经典打卡' },
          { label: `🍜 ${city}本地美食街`, poiName: `${city}美食街`, hint: '地道风味' },
        ]
  )

  const groups: ClarifyGroup[] = [
    {
      id: 'anchors',
      title: `${city}最心动的锚点（勾选将锁定为 🔒 必去）`,
      multiSelect: true,
      options: cityAnchors.map((a, idx) => ({
        id: `anchor-${idx}`,
        label: a.label,
        hint: a.hint,
        poiName: a.poiName,
      })),
    },
    {
      id: 'companion',
      title: '同行人群与氛围',
      multiSelect: false,
      options: [
        { id: 'solo', label: '独行漫游' },
        { id: 'couple', label: '情侣约会' },
        { id: 'friends', label: '朋友结伴' },
        { id: 'family', label: '亲子 / 带爸妈' },
      ],
    },
    {
      id: 'preferences',
      title: '偏好与避坑约束',
      multiSelect: true,
      options: [
        { id: 'food', label: '重地道美食' },
        { id: 'photo', label: '爱拍照出片' },
        { id: 'no-rush', label: '少走回头路' },
        { id: 'culture', label: '深度人文展览' },
        { id: 'indoor-safe', label: '尽量室内舒适' },
      ],
    },
  ]

  const anchorNames = cityAnchors.slice(0, Math.min(4, Math.max(2, days + 1))).map(a => a.poiName)
  if (userMustPlace && !anchorNames.some(n => n.includes(userMustPlace) || userMustPlace.includes(n))) {
    anchorNames.unshift(userMustPlace)
  }
  const anchorSample = anchorNames.join('、')
  const paceText = pace <= 30 ? '偏紧凑特种兵节奏' : pace >= 65 ? '松弛感慢游节奏' : '张弛有度的均衡节奏'
  const suggestedPrompt = `计划去${city}玩 ${days} 天，每天约 ${startTime} 出发，偏好${paceText}。必去清单包含：${anchorSample}；希望按片区顺路串联、减少跨区折返，如果包含远郊景点请单独安排成专线日，穿插本地特色美食。`

  return {
    needsClarification,
    city,
    days,
    daysExplicit,
    paceExplicit,
    startTime,
    pace,
    reason: needsClarification
      ? daysExplicit
        ? `已锁定「${city} · ${days} 天」，只需补充心动锚点或偏好（有其他要求也可以直接打字纠正）：`
        : `识别到目的地「${city}」，请确认天数并点选心动锚点，编译器将为你精准生成多日动线：`
      : '你的输入已经包含清晰地点清单，可直接编译。',
    groups,
    suggestedPrompt,
    source: 'local_rules',
  }
}

/**
 * AI 意图澄清与“帮我写”需求补全
 */
export async function clarifyItineraryIntent(
  req: ClarifyRequest,
  options?: LlmParserOptions,
): Promise<ClarifyResult> {
  const rawText = req.text?.trim() ?? ''
  const mode = req.mode ?? 'clarify'
  const fallback = buildLocalClarifyResult(rawText, mode)

  if (!rawText) return fallback

  // 如果只是常规触发澄清、且用户已粘贴完整清单（>= 4 个点），无需打断直接走编译
  if (mode === 'clarify' && !fallback.needsClarification) {
    return fallback
  }

  const openai = createOpenAIClient(options, 14_000)
  if (!openai) return fallback

  const systemPrompt = [
    '你是“物理时空编译器”的意图澄清与需求补全助手。',
    '用户往往只输入了一个目的地或简短想法（如“我想去新疆玩5天，阿勒泰是我必须去的”）。',
    '请你根据用户原话，简洁快速地输出 JSON：',
    '1. 判断 city（若用户指定了某地区如“阿勒泰”，优先锁定该具体目的地或主城市）、days(1-7)、startTime(HH:MM)、pace(0-100)。如果用户已说“一周”则 days=7。',
    '2. 必须完整保留用户原话中点名的所有必去地点和硬约束（严禁丢弃用户明确要求的必去地！）。',
    '3. 生成 5~6 个该目的地最真实、有代表性、覆盖核心与经典远郊的“心动地点锚点”（poiName 必须为高德地图可搜到的真实具体地名，严禁编造“某博物馆/某步行街/某核心景区”这类泛称）。',
    '4. 生成一段 70~130 字、自然可直接用于时空编译的完整需求描述 suggestedPrompt（包含用户指定的必去地 + 顺路推荐的真实景点与特色美食）。',
    '严格输出合法 JSON，不含 Markdown 代码块：',
    '{"city":"阿勒泰","days":5,"startTime":"09:30","pace":50,"reason":"...","anchors":[{"label":"🏔️ 喀纳斯景区","poiName":"喀纳斯景区","hint":"核心风光"}],"suggestedPrompt":"..."}',
  ].join('\n')

  try {
    const resp = await openai.client.chat.completions.create({
      model: openai.model,
      temperature: 0.3,
      max_tokens: 1100,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: rawText },
      ],
    })
    const content = resp.choices[0]?.message?.content?.trim()
    if (!content) return fallback
    const cleaned = content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
    const parsed = JSON.parse(cleaned) as {
      city?: string
      days?: number
      startTime?: string
      pace?: number
      reason?: string
      anchors?: Array<{ label?: string; poiName?: string; hint?: string }>
      suggestedPrompt?: string
    }

    const city = parsed.city?.trim().replace(/市$/, '') || fallback.city
    const days = fallback.daysExplicit
      ? fallback.days
      : (typeof parsed.days === 'number'
          ? Math.min(7, Math.max(1, Math.round(parsed.days)))
          : fallback.days)
    const startTime = parsed.startTime?.trim() || fallback.startTime
    const pace = typeof parsed.pace === 'number'
      ? Math.min(100, Math.max(0, Math.round(parsed.pace)))
      : fallback.pace

    const validAnchors = (parsed.anchors ?? [])
      .filter(a => a && typeof a.poiName === 'string' && a.poiName.trim().length > 0)
      .slice(0, 6)

    const groups: ClarifyGroup[] = [
      validAnchors.length >= 3
        ? {
            id: 'anchors',
            title: `${city}最心动的锚点（勾选将锁定为 🔒 必去）`,
            multiSelect: true,
            options: validAnchors.map((a, idx) => ({
              id: `ai-anchor-${idx}`,
              label: a.label?.trim() || a.poiName!.trim(),
              hint: a.hint?.trim(),
              poiName: a.poiName!.trim(),
            })),
          }
        : fallback.groups[0]!,
      fallback.groups[1]!,
      fallback.groups[2]!,
    ]

    return {
      needsClarification: true,
      city,
      days,
      daysExplicit: fallback.daysExplicit,
      paceExplicit: fallback.paceExplicit,
      startTime,
      pace,
      reason: parsed.reason?.trim() || fallback.reason,
      groups,
      suggestedPrompt: parsed.suggestedPrompt?.trim() || fallback.suggestedPrompt,
      source: 'openai',
    }
  } catch {
    return fallback
  }
}

/** 本地规则引擎兜底：按文本中出现顺序提取已知 POI，支持模糊多日意图自动匹配该城市真实数据集 */
function parseLocally(text: string, cityHint?: string, daysHint?: number): {
  city: string
  days: number
  startTime: string
  pace: number
  pois: PoiItem[]
  unmatchedNames: string[]
} {
  const city = detectCityFromText(text, cityHint)
  const days = detectDaysFromText(text, daysHint)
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
      const mustVisit = poi.mustVisit || /必去|必拍|必须|一定|冲着/.test(snippet)
      hits.push({
        index: earliestIdx,
        poi: { ...poi, mustVisit },
      })
    }
  }

  hits.sort((a, b) => a.index - b.index)

  // 若用户只输入了模糊城市意图（例如“我想去成都玩三天”），且本地数据集有该城市真实 POI，自动补齐
  const unmatchedNames: string[] = []
  if (hits.length === 0) {
    const cityPreset = PRESET_SCENARIOS.find(s => s.city === city)
    if (cityPreset) {
      const targetCount = Math.min(cityPreset.pois.length, Math.max(5, days * 4))
      return {
        city,
        days,
        startTime,
        pace,
        pois: cityPreset.pois.slice(0, targetCount).map(p => ({ ...p })),
        unmatchedNames: [],
      }
    }

    const lines = text
      .split(/[\n,，、;；]+/)
      .map(s => s.replace(/^[\d.\-*•\s]+/, '').trim())
      .filter(s => s.length >= 2 && s.length <= 20)
    unmatchedNames.push(...lines.slice(0, 8))
  }

  return {
    city,
    days,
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
  const openai = createOpenAIClient(options, 18_000)
  if (!openai) return null

  const clarification = req.clarification
  const hintedDays = clarification?.days ?? (req.text ? detectDaysFromText(req.text, req.daysHint) : (req.daysHint ?? 1))

  const systemPrompt = [
    '你是“物理时空编译器”的意图解析器。请从用户的非结构化文案、截图及澄清选项中，提取目标城市(city)、行程天数(days, 1-7)、出发时间(startTime, HH:MM)、节奏偏好(pace, 0-100)以及候选地点列表(candidates)。',
    '【极其重要 - 多日规模规则】：',
    '- 必须准确识别用户的天数需求（例如“玩三天”→ days: 3，“周末两天”→ days: 2）。',
    '- 如果用户仅给出模糊出行意图或地点数量少于天数所需，请主动围绕目标城市补充真实、具体、高德地图可精准检索的代表性地点：',
    '  * 1 天行程：6~8 个地点；',
    '  * 2 天行程：8~10 个地点（覆盖 2 个不同片区）；',
    '  * 3 天行程：11~13 个地点（覆盖市区 2 个微商圈 + 1 个经典远郊专线，如成都含都江堰+灌县古城，北京含长城等）；',
    '  * 4~7 天行程：每天 3~4 个地点（最多 20 个），按真实片区分布。',
    '- 严禁返回空数组，严禁返回泛称（如“某火锅店”“市区公园”），必须是真实存在的具体 POI 名称。',
    '- 用户在澄清中勾选的必去锚点、或原文明确写“必去/必拍/必须/想看XX”的地点，必须包含在 candidates 中且 mustVisit 设为 true；其余设为 false。',
    '仅输出合法 JSON，不要包含 Markdown 代码块，格式如下：',
    '{"city":"成都","days":3,"startTime":"09:00","pace":50,"candidates":[{"name":"宽窄巷子","mustVisit":false,"note":"青羊区老街"}]}',
  ].join('\n')

  const promptParts: string[] = []
  if (req.text?.trim()) {
    promptParts.push(`用户原始输入：${req.text.trim()}`)
  }
  if (clarification) {
    const details: string[] = []
    if (clarification.days) details.push(`确认天数：${clarification.days} 天`)
    if (typeof clarification.pace === 'number') details.push(`确认节奏值：${clarification.pace}/100`)
    if (clarification.companion) details.push(`同行人群：${clarification.companion}`)
    if (clarification.anchors?.length) details.push(`用户勾选的必去锚点（必须保留且 mustVisit=true）：${clarification.anchors.join('、')}`)
    if (clarification.preferences?.length) details.push(`偏好与约束：${clarification.preferences.join('、')}`)
    if (clarification.extraNote?.trim()) details.push(`用户补充/纠正要求（最高优先级）：${clarification.extraNote.trim()}`)
    if (details.length > 0) {
      promptParts.push(`用户已确认的澄清参数：\n${details.join('\n')}`)
    }
  } else if (hintedDays > 1) {
    promptParts.push(`提示：用户输入明确包含 ${hintedDays} 天行程，请务必输出 days=${hintedDays} 并生成对应多日体量的候选地点。`)
  }

  const userContent: OpenAI.Chat.Completions.ChatCompletionContentPart[] = []
  if (promptParts.length > 0) {
    userContent.push({ type: 'text', text: promptParts.join('\n\n') })
  }
  if (req.imageDataUrl) {
    userContent.push({
      type: 'image_url',
      image_url: { url: req.imageDataUrl },
    })
  }
  if (userContent.length === 0) return null

  try {
    const resp = await openai.client.chat.completions.create({
      model: openai.model,
      temperature: 0.15,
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

    const rawCity = parsed.city?.trim() || detectCityFromText(req.text ?? '', req.cityHint)
    const days = clarification?.days
      ?? (typeof parsed.days === 'number' && parsed.days >= 1 && parsed.days <= 7
        ? Math.round(parsed.days)
        : hintedDays)

    // 确保用户勾选的必去锚点一定被纳入且标记 mustVisit=true
    const anchorSet = new Set((clarification?.anchors ?? []).map(a => a.trim()).filter(Boolean))
    const candidates = parsed.candidates
      .filter(c => c && typeof c.name === 'string' && c.name.trim().length > 0)
      .map(c => {
        const name = c.name.trim()
        const isAnchor = Array.from(anchorSet).some(a => name.includes(a) || a.includes(name))
        return {
          name,
          mustVisit: Boolean(c.mustVisit || isAnchor),
          note: c.note,
        }
      })

    for (const anchor of anchorSet) {
      const exists = candidates.some(c => c.name.includes(anchor) || anchor.includes(c.name))
      if (!exists) {
        candidates.unshift({ name: anchor, mustVisit: true, note: '用户确认必去锚点' })
      }
    }

    return {
      city: rawCity.replace(/市$/, ''),
      days: Math.min(7, Math.max(1, days)),
      startTime: parsed.startTime || '09:30',
      pace: typeof clarification?.pace === 'number'
        ? clarification.pace
        : typeof parsed.pace === 'number'
          ? Math.min(100, Math.max(0, parsed.pace))
          : 45,
      candidates,
    }
  } catch {
    return null
  }
}

/**
 * 多源意图解析与高德空间对齐主入口（支持流式进度回调与单连并发对齐）
 */
export async function parseItineraryIntent(
  req: ParseRequest,
  options?: LlmParserOptions,
  callbacks?: ParseStreamCallbacks,
): Promise<ParseResult> {
  // 1. 直接加载内置魔鬼场景包
  if (req.presetId) {
    const preset = getPresetById(req.presetId) ?? PRESET_SCENARIOS[0]!
    const days = preset.days ?? 1
    callbacks?.onIntent?.({
      city: preset.city,
      days,
      startTime: preset.startTime,
      pace: preset.pace,
      candidateCount: preset.pois.length,
      candidateNames: preset.pois.map(p => p.name),
      parserSource: 'preset',
    })
    preset.pois.forEach((p, idx) => {
      callbacks?.onPoiAligned?.(idx, preset.pois.length, { ...p }, 'local_dataset')
    })
    return {
      city: preset.city,
      days,
      startTime: preset.startTime,
      pace: preset.pace,
      pois: preset.pois.map(p => ({ ...p })),
      unmatchedNames: [],
      summary: `已加载内置场景「${preset.title}」，共 ${preset.pois.length} 个候选地点（${days} 天）`,
      parserSource: 'preset',
      amapSource: 'local_dataset',
    }
  }

  const rawText = req.text?.trim() ?? ''
  callbacks?.onStage?.('intent', '正在解析多源意图、目标城市与天数约束...', 12)

  // 2. 配置了 OpenAI Key 时走真实 LLM / VLM 解析，再经高德 MCP 单连并发对齐
  const extracted = await extractWithOpenAI(req, options)
  if (extracted) {
    callbacks?.onIntent?.({
      city: extracted.city,
      days: extracted.days,
      startTime: extracted.startTime,
      pace: extracted.pace,
      candidateCount: extracted.candidates.length,
      candidateNames: extracted.candidates.map(c => c.name),
      parserSource: 'openai',
    })
    callbacks?.onStage?.(
      'align',
      `已提取 ${extracted.city} · ${extracted.days} 天共 ${extracted.candidates.length} 个地标，正在并发对齐高德空间坐标...`,
      32,
    )

    const total = extracted.candidates.length
    const batchResults = await batchSearchPoisWithFallback(
      extracted.candidates.map(c => c.name),
      extracted.city,
      options?.amap,
      (idx, name, poi, source) => {
        if (poi) {
          const cand = extracted.candidates[idx]
          const enriched: PoiItem = {
            ...poi,
            mustVisit: Boolean(cand?.mustVisit || poi.mustVisit),
            note: cand?.note || poi.note,
          }
          callbacks?.onPoiAligned?.(idx, total, enriched, source)
        } else {
          callbacks?.onPoiMissed?.(idx, total, name)
        }
      },
    )

    const aligned: PoiItem[] = []
    const seenIds = new Set<string>()
    const unmatchedNames: string[] = []
    let usedAmapMcp = false

    batchResults.forEach((res, idx) => {
      const cand = extracted.candidates[idx]!
      if (res.source === 'amap_mcp') usedAmapMcp = true
      if (res.poi && !seenIds.has(res.poi.id)) {
        seenIds.add(res.poi.id)
        aligned.push({
          ...res.poi,
          mustVisit: Boolean(cand.mustVisit || res.poi.mustVisit),
          note: cand.note || res.poi.note,
        })
      } else if (!res.poi) {
        unmatchedNames.push(cand.name)
      }
    })

    if (aligned.length > 0) {
      return {
        city: extracted.city,
        days: extracted.days,
        startTime: extracted.startTime,
        pace: extracted.pace,
        pois: aligned,
        unmatchedNames,
        summary: `已解析 ${extracted.city} ${extracted.days} 天行程，并发对齐 ${aligned.length}/${total} 个真实空间坐标`,
        parserSource: 'openai',
        amapSource: usedAmapMcp ? 'amap_mcp' : 'local_dataset',
      }
    }
  }

  // 3. 无 OpenAI Key 或超时时的本地规则兜底
  const local = parseLocally(rawText, req.cityHint, req.clarification?.days ?? req.daysHint)
  const finalDays = req.clarification?.days ?? local.days
  const finalPace = req.clarification?.pace ?? local.pace

  // 若澄清时勾选了锚点，标记 mustVisit
  const anchorSet = new Set((req.clarification?.anchors ?? []).map(a => a.trim()).filter(Boolean))
  const finalPois = local.pois.map((p) => {
    const matchedAnchor = Array.from(anchorSet).some(a => p.name.includes(a) || a.includes(p.name))
    return matchedAnchor ? { ...p, mustVisit: true } : p
  })

  callbacks?.onIntent?.({
    city: local.city,
    days: finalDays,
    startTime: local.startTime,
    pace: finalPace,
    candidateCount: finalPois.length,
    candidateNames: finalPois.map(p => p.name),
    parserSource: 'local_rules',
  })
  finalPois.forEach((p, idx) => {
    callbacks?.onPoiAligned?.(idx, finalPois.length, p, 'local_dataset')
  })

  return {
    city: local.city,
    days: finalDays,
    startTime: local.startTime,
    pace: finalPace,
    pois: finalPois,
    unmatchedNames: local.unmatchedNames,
    summary: finalPois.length > 0
      ? `本地规则引擎已识别 ${local.city} ${finalDays} 天共 ${finalPois.length} 个地点（出发 ${local.startTime}）`
      : '未解析到具体地点（若刚修改 .env 请重启 pnpm dev 使大模型与高德 Key 生效，或点击「✨ AI 帮我写」生成示例）',
    parserSource: 'local_rules',
    amapSource: 'local_dataset',
  }
}

interface RefinePatch {
  reply?: string
  days?: number
  pace?: number
  startTime?: string
  removeNames?: string[]
  addCandidates?: Array<{ name: string; mustVisit?: boolean; note?: string }>
  mustVisitNames?: string[]
  changes?: string[]
}

/**
 * 编译后对话式增量微调：理解用户对当前行程的纠正/删减/替换/改节奏要求，
 * 增量更新地点池并用高德并发对齐新增点，重新执行确定性时空编译并返回可读回执。
 */
export async function refineItineraryIntent(
  req: RefineRequest,
  options?: LlmParserOptions,
): Promise<RefineResult> {
  const instruction = req.instruction.trim()
  let nextDays = Math.min(7, Math.max(1, Math.round(req.days || 1)))
  let nextPace = Math.min(100, Math.max(0, Math.round(req.pace ?? 45)))
  let nextStartTime = req.startTime || '09:30'
  let pois = req.currentPois.map(p => ({ ...p }))
  const changes: string[] = []
  let reply = ''
  let parserSource: 'openai' | 'local_rules' = 'local_rules'
  let amapSource: 'amap_mcp' | 'local_dataset' = 'local_dataset'

  const openai = createOpenAIClient(options, 16_000)
  let llmPatch: RefinePatch | null = null

  if (openai) {
    const poiListText = pois
      .map((p, i) => `${i + 1}. ${p.name}（${p.district}，${p.indoor ? '室内' : '室外'}${p.mustVisit ? '，必去' : ''}）`)
      .join('\n')

    const systemPrompt = [
      '你是“物理时空编译器”的对话微调助手。用户正在针对一份已编译的多日/单日行程提出修改、纠正或补充意见。',
      '请根据用户指令输出增量修改 JSON（只改用户提到的部分，保留其他好点位）：',
      '- reply：用 1~2 句自然友好的中文回复用户，说明你理解了他的纠正并做了什么调整。',
      '- days：仅当用户明确要求增减天数时给出新的 1~7 整数，否则省略。',
      '- pace：仅当用户要求更轻松/更紧凑时给出 0~100 数值（轻松=75，均衡=50，特种兵=20），否则省略。',
      '- startTime：仅当用户要求改出发时间时给出 HH:MM，否则省略。',
      '- removeNames：要从当前行程中移除的地点名称数组（尽量精确匹配当前清单里的名字）。',
      '- addCandidates：要新增或替换进来的真实、高德地图可搜到的具体 POI 数组：[{"name":"具体地名","mustVisit":true,"note":"简短原因"}]。',
      '- mustVisitNames：用户强调必须保留/必去的现有地点名称数组。',
      '- changes：2~4 条精简变更摘要（例如 ["移除：磁器口", "新增：鹅岭二厂文创公园"]）。',
      '仅输出合法 JSON，不要 Markdown 代码块。',
    ].join('\n')

    const historyMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = (req.history ?? [])
      .slice(-6)
      .map(h => ({ role: h.role, content: h.text }))

    try {
      const resp = await openai.client.chat.completions.create({
        model: openai.model,
        temperature: 0.2,
        max_tokens: 700,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: `当前行程上下文：\n城市：${req.city}\n天数：${nextDays}天\n出发时间：${nextStartTime}\n节奏：${nextPace}/100\n当前地点清单：\n${poiListText}`,
          },
          ...historyMessages,
          { role: 'user', content: `用户新指令：${instruction}` },
        ],
      })
      const content = resp.choices[0]?.message?.content?.trim()
      if (content) {
        const cleaned = content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
        llmPatch = JSON.parse(cleaned) as RefinePatch
        parserSource = 'openai'
      }
    } catch {
      llmPatch = null
    }
  }

  if (llmPatch) {
    if (typeof llmPatch.days === 'number' && llmPatch.days >= 1 && llmPatch.days <= 7 && Math.round(llmPatch.days) !== nextDays) {
      changes.push(`行程天数：${nextDays}天 → ${Math.round(llmPatch.days)}天`)
      nextDays = Math.round(llmPatch.days)
    }
    if (typeof llmPatch.pace === 'number' && llmPatch.pace >= 0 && llmPatch.pace <= 100 && Math.round(llmPatch.pace) !== nextPace) {
      changes.push(`节奏调整：${nextPace} → ${Math.round(llmPatch.pace)}`)
      nextPace = Math.round(llmPatch.pace)
    }
    if (llmPatch.startTime && /^\d{1,2}:\d{2}$/.test(llmPatch.startTime.trim()) && llmPatch.startTime.trim() !== nextStartTime) {
      changes.push(`出发时间：${nextStartTime} → ${llmPatch.startTime.trim()}`)
      nextStartTime = llmPatch.startTime.trim().padStart(5, '0')
    }

    // 1. 移除指定站点（至少保留 1 个点）
    const removeList = (llmPatch.removeNames ?? []).map(s => s.trim()).filter(Boolean)
    if (removeList.length > 0) {
      const removedNames: string[] = []
      const kept = pois.filter((p) => {
        const hit = removeList.some(r => p.name.includes(r) || r.includes(p.name))
        if (hit) removedNames.push(p.name)
        return !hit
      })
      if (kept.length > 0 || (llmPatch.addCandidates?.length ?? 0) > 0) {
        pois = kept
        if (removedNames.length > 0) {
          changes.push(`已移除：${removedNames.join('、')}`)
        }
      }
    }

    // 2. 并发高德对齐新增/替换点
    const addCandidates = (llmPatch.addCandidates ?? [])
      .filter(c => c && typeof c.name === 'string' && c.name.trim().length > 0)
    if (addCandidates.length > 0) {
      const aligned = await batchSearchPoisWithFallback(
        addCandidates.map(c => c.name.trim()),
        req.city,
        options?.amap,
      )
      const existingIds = new Set(pois.map(p => p.id))
      const addedNames: string[] = []
      aligned.forEach((item, idx) => {
        if (item.source === 'amap_mcp') amapSource = 'amap_mcp'
        if (item.poi && !existingIds.has(item.poi.id)) {
          existingIds.add(item.poi.id)
          const spec = addCandidates[idx]!
          pois.push({
            ...item.poi,
            mustVisit: Boolean(spec.mustVisit ?? true),
            note: spec.note || item.poi.note,
          })
          addedNames.push(item.poi.name)
        }
      })
      if (addedNames.length > 0) {
        changes.push(`已新增：${addedNames.join('、')}`)
      }
    }

    // 3. 锁定必去
    const lockNames = (llmPatch.mustVisitNames ?? []).map(s => s.trim()).filter(Boolean)
    if (lockNames.length > 0) {
      pois = pois.map((p) => {
        const hit = lockNames.some(n => p.name.includes(n) || n.includes(p.name))
        return hit ? { ...p, mustVisit: true } : p
      })
    }

    if (changes.length === 0 && Array.isArray(llmPatch.changes)) {
      changes.push(...llmPatch.changes.slice(0, 4))
    }
    reply = llmPatch.reply?.trim()
      || (changes.length > 0
        ? `已按你的要求完成微调并重新编译：${changes.join('；')}。`
        : '已收到你的反馈并为你重新优化当前动线。')
  } else {
    // 本地规则兜底：支持改天数、改节奏、改出发时间、移除/锁定已有站点
    if (hasExplicitDays(instruction)) {
      const d = detectDaysFromText(instruction, nextDays)
      if (d !== nextDays) {
        changes.push(`行程天数：${nextDays}天 → ${d}天`)
        nextDays = d
      }
    }
    if (hasExplicitPace(instruction)) {
      const p = detectPace(instruction)
      if (p !== nextPace) {
        changes.push(`节奏调整：${nextPace} → ${p}`)
        nextPace = p
      }
    }
    if (/(\d{1,2})\s*[:：]\s*(\d{2})|\d{1,2}\s*点/.test(instruction)) {
      const st = detectStartTime(instruction)
      if (st !== nextStartTime) {
        changes.push(`出发时间：${nextStartTime} → ${st}`)
        nextStartTime = st
      }
    }
    if (/去掉|不要|删掉|移除|不去/.test(instruction)) {
      const removed: string[] = []
      const kept = pois.filter((p) => {
        const matched = instruction.includes(p.name) || (p.aliases?.some(a => instruction.includes(a)) ?? false)
        if (matched) removed.push(p.name)
        return !matched
      })
      if (kept.length > 0 && removed.length > 0) {
        pois = kept
        changes.push(`已移除：${removed.join('、')}`)
      }
    }
    if (/必去|一定去|保留/.test(instruction)) {
      const locked: string[] = []
      pois = pois.map((p) => {
        const matched = instruction.includes(p.name) || (p.aliases?.some(a => instruction.includes(a)) ?? false)
        if (matched) {
          locked.push(p.name)
          return { ...p, mustVisit: true }
        }
        return p
      })
      if (locked.length > 0) {
        changes.push(`已锁定必去：${locked.join('、')}`)
      }
    }

    reply = changes.length > 0
      ? `已根据你的要求完成调整并重编译：${changes.join('；')}。`
      : `已记录你的补充意见「${instruction}」，并为你重新执行时空编译。`
  }

  if (pois.length === 0) {
    pois = req.currentPois.map(p => ({ ...p }))
  }

  const compiled = compileItinerary({
    city: req.city,
    days: nextDays,
    pois,
    startTime: nextStartTime,
    pace: nextPace,
  })

  return {
    reply,
    changes,
    city: req.city,
    days: compiled.days,
    startTime: nextStartTime,
    pace: nextPace,
    pois,
    compiled,
    amapSource,
    parserSource,
  }
}
