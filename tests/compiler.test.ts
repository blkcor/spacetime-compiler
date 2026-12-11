import test from 'node:test'
import assert from 'node:assert/strict'
import { PRESET_SCENARIOS } from '../server/data/presets'
import { compileItinerary, recompileItinerary } from '../server/utils/compiler'
import {
  clarifyItineraryIntent,
  detectCityFromText,
  detectDaysFromText,
  hasExplicitDays,
  parseItineraryIntent,
  refineItineraryIntent,
} from '../server/utils/llmParser'

test('上海单日魔鬼场景：非暴力保留远郊点并输出空间诊断，主动暂存备选后大幅节省耗时', () => {
  const shanghai = PRESET_SCENARIOS.find(s => s.id === 'shanghai-devil-citywalk')!

  // 1. 默认编译：不暴力丢弃用户点位，保留 8 站并对松江广富林、川沙迪士尼给出诊断警告
  const retained = compileItinerary({
    city: shanghai.city,
    days: 1,
    pois: shanghai.pois,
    startTime: shanghai.startTime,
    pace: shanghai.pace,
  })
  assert.equal(retained.nodes.length, 8, '非暴力诊断模式下默认保留全部 8 个站点')
  const retainedIds = new Set(retained.islands.filter(i => i.status === 'retained').map(i => i.poi.id))
  assert.ok(retainedIds.has('sh-guangfulin'), '应诊断出松江广富林为远郊跨区点')
  assert.ok(retainedIds.has('sh-disneytown'), '应诊断出川沙迪士尼小镇为远郊跨区点')
  assert.ok(
    retained.compiledMetrics.totalTravelMin < retained.rawMetrics.totalTravelMin,
    '即使保留全部 8 站，重排后在途时间也应显著低于原始蜘蛛网',
  )

  // 2. 用户主动点“暂存备选池”后，移出远郊 2 点并大幅节省通勤
  const parked = compileItinerary({
    city: shanghai.city,
    days: 1,
    pois: shanghai.pois,
    startTime: shanghai.startTime,
    pace: shanghai.pace,
    parkedIslandIds: ['sh-guangfulin', 'sh-disneytown'],
  })
  assert.equal(parked.nodes.length, 6, '用户主动暂存 2 个远郊点后主线应保留 6 个核心站点')
  assert.ok(parked.savedTravelMin >= 100, `暂存远郊点后应至少节省 100 分钟，实际节省 ${parked.savedTravelMin} 分钟`)
  assert.ok(parked.compiledMetrics.totalTransportCostYuan >= 0, '应输出非负交通费用合计')
  assert.ok(parked.savedTransportCostYuan > 0, `暂存远郊点后应显著节省交通费用，实际节省 ¥${parked.savedTransportCostYuan}`)
  assert.equal(parked.compiledMetrics.closedConflicts, 0, '核心 6 站不应存在闭馆冲突')

  // 3. 用户点“拆分为 2 天”后，远郊点自动独立到新一天
  const split2Days = compileItinerary({
    city: shanghai.city,
    days: 2,
    pois: shanghai.pois,
    startTime: shanghai.startTime,
    pace: shanghai.pace,
  })
  assert.equal(split2Days.days, 2, '拆日后应生成 2 天行程')
  assert.equal(split2Days.dayPlans.length, 2, 'dayPlans 应包含 2 天')
  assert.equal(split2Days.nodes.length, 8, '拆日后全部 8 站无丢失')
})

test('成都 3 日多日编译：按微商圈分日并将都江堰+灌县古城编译为独立远郊专线日', () => {
  const chengdu = PRESET_SCENARIOS.find(s => s.id === 'chengdu-3day-classic')!
  const result = compileItinerary({
    city: chengdu.city,
    days: 3,
    pois: chengdu.pois,
    startTime: chengdu.startTime,
    pace: chengdu.pace,
  })

  assert.equal(result.days, 3, '成都 3 日行程应准确生成 3 天')
  assert.equal(result.dayPlans.length, 3)
  assert.equal(result.nodes.length, chengdu.pois.length, '全部 11 个站点均应保留在 3 天中')

  const excursionDay = result.dayPlans.find(dp => dp.isExcursionDay)
  assert.ok(excursionDay, '应将远郊的都江堰+灌县古城独立为远郊专线日')
  const excursionIds = new Set(excursionDay!.nodes.map(n => n.poi.id))
  assert.ok(excursionIds.has('cd-dujiangyan'), '远郊专线日应包含都江堰景区')
  assert.ok(excursionIds.has('cd-guanxian'), '远郊专线日应自动聚合顺路的灌县古城')
  assert.ok(
    result.dayPlans.every(dp => dp.nodes.length <= 6),
    `多日分圈后单日站点数应均衡（≤6站），实际各天为 ${result.dayPlans.map(d => d.nodes.length).join('/')}`,
  )
  assert.ok(result.savedTravelMin > 60, `多日分圈后应大幅节省跨城通勤，实际省 ${result.savedTravelMin}m`)
})

test('杭州与北京场景包：准确诊断良渚与亦庄远郊点', () => {
  const hz = PRESET_SCENARIOS.find(s => s.id === 'hangzhou-westlake-date')!
  const hzRes = compileItinerary({ city: hz.city, days: 1, pois: hz.pois, startTime: hz.startTime, pace: hz.pace })
  assert.ok(hzRes.islands.some(i => i.poi.id === 'hz-liangzhu' && i.status === 'retained'), '杭州场景应诊断良渚博物院为远郊点')
  assert.ok(hzRes.savedTravelMin > 20, '杭州场景应显著节省在途时间')

  const bj = PRESET_SCENARIOS.find(s => s.id === 'beijing-business-multi')!
  const bjRes = compileItinerary({ city: bj.city, days: 1, pois: bj.pois, startTime: bj.startTime, pace: bj.pace })
  assert.ok(bjRes.islands.some(i => i.poi.id === 'bj-yizhuang' && i.status === 'retained'), '北京商务场景应诊断亦庄为远郊点')
})

test('突发下雨热重编译：支持单日与多日按天置灰室外点并顺路缝合室内 Plan B', async () => {
  const shanghai = PRESET_SCENARIOS.find(s => s.id === 'shanghai-devil-citywalk')!
  const compiled = compileItinerary({
    city: shanghai.city,
    days: 1,
    pois: shanghai.pois,
    startTime: shanghai.startTime,
    pace: shanghai.pace,
    parkedIslandIds: ['sh-guangfulin', 'sh-disneytown'],
  })

  const rainRes = await recompileItinerary({
    compiled,
    event: { type: 'rain', dayIndex: 1, activeNodeIndex: 0 },
  })

  assert.ok(rainRes.affectedNodes.length >= 3, '应置灰多个露天室外站点')
  assert.ok(rainRes.insertedPlanBs.length >= 3, '应顺路缝合多个室内 Plan B')
  assert.ok(
    rainRes.compiled.nodes.every(n => n.poi.indoor),
    '大雨重编译后剩余行程应全部为室内点位',
  )
})

test('突发爆满与延误闭馆重编译：正确替换错峰 Plan B 与处理闭馆冲突', async () => {
  const hz = PRESET_SCENARIOS.find(s => s.id === 'hangzhou-westlake-date')!
  const compiled = compileItinerary({
    city: hz.city,
    days: 1,
    pois: hz.pois,
    startTime: '13:00',
    pace: hz.pace,
    parkedIslandIds: ['hz-liangzhu'],
  })

  const crowdedRes = await recompileItinerary({
    compiled,
    event: { type: 'crowded', dayIndex: 1, activeNodeIndex: 0 },
  })
  assert.equal(crowdedRes.affectedNodes.length, 1, '爆满事件应置灰 1 个目标站点')
  assert.equal(crowdedRes.insertedPlanBs.length, 1, '应为爆满站点匹配 1 个顺路错峰 Plan B')

  const delayRes = await recompileItinerary({
    compiled,
    event: { type: 'delay', dayIndex: 1, activeNodeIndex: 0, delayMin: 180 },
  })
  assert.ok(
    delayRes.affectedNodes.length > 0 || delayRes.compiled.nodes[0]!.durationMin > compiled.nodes[0]!.durationMin,
    '延误重编译应拉长当前站时长并检测/处理后续闭馆冲突',
  )
})

test('模糊意图识别、城市/天数提取与 AI 澄清卡兜底', async () => {
  assert.equal(detectCityFromText('我想去成都玩三天', '上海'), '成都', '文本中的目标城市应优先于旧 cityHint')
  assert.equal(detectCityFromText('我想去新疆玩5天 阿勒泰是我必须去的'), '阿勒泰', '应准确锁定阿勒泰而不是贪婪匹配出“新疆玩”')
  assert.equal(detectCityFromText('我想去大理玩3天'), '大理', '通用正则非贪婪提取不应吃掉“玩”字')
  assert.equal(detectDaysFromText('我想去成都玩三天'), 3, '应识别中文“三天”为 3 天')
  assert.equal(detectDaysFromText('周末两天去杭州'), 2, '应识别“两天”为 2 天')

  const clarify = await clarifyItineraryIntent({ text: '我想去成都玩三天', mode: 'clarify' })
  assert.equal(clarify.needsClarification, true, '短模糊输入应触发意图澄清卡')
  assert.equal(clarify.city, '成都')
  assert.equal(clarify.days, 3)
  assert.equal(clarify.daysExplicit, true, '明确说了三天时应标记 daysExplicit=true，避免重复问天数')
  assert.ok(clarify.groups.length >= 3, '应返回锚点、同行与偏好澄清芯片组')
  assert.ok(clarify.suggestedPrompt.includes('成都'), 'AI 帮写建议应包含成都')

  const cqClarify = await clarifyItineraryIntent({ text: '我想去重庆玩一周', mode: 'clarify' })
  assert.equal(cqClarify.city, '重庆')
  assert.equal(cqClarify.days, 7)
  assert.equal(cqClarify.daysExplicit, true, '“一周”应标记 daysExplicit=true')
  assert.equal(hasExplicitDays('想去重庆逛逛'), false, '未指定天数时应为 false')
  assert.ok(
    cqClarify.groups[0]!.options.some(o => o.poiName?.includes('洪崖洞')),
    '重庆兜底锚点应为真实具体景点（如洪崖洞）而非泛称',
  )

  const parsedVague = await parseItineraryIntent({ text: '我想去成都玩三天' })
  assert.equal(parsedVague.city, '成都')
  assert.equal(parsedVague.days, 3)
  assert.ok(parsedVague.pois.length >= 8, `模糊“成都玩三天”应生成多日体量地点池，实际 ${parsedVague.pois.length} 个`)
})

test('对话式增量微调：支持自然语言删减站点与修改天数节奏', async () => {
  const chengdu = PRESET_SCENARIOS.find(s => s.id === 'chengdu-3day-classic')!
  const refined = await refineItineraryIntent({
    instruction: '去掉锦里，改成2天更轻松一点',
    city: chengdu.city,
    days: 3,
    startTime: chengdu.startTime,
    pace: 50,
    currentPois: chengdu.pois,
  })
  assert.equal(refined.days, 2, '应按用户纠偏将行程改为 2 天')
  assert.equal(refined.pace, 70, '应将节奏调整为松弛慢游')
  assert.ok(!refined.pois.some(p => p.id === 'cd-jinli'), '应从当前点位池中移除锦里')
  assert.ok(refined.changes.length >= 2, '应返回清晰的变更摘要列表')
})

test('无 Key 本地规则解析兜底：按原文顺序提取 POI 与出发时间', async () => {
  const shanghai = PRESET_SCENARIOS.find(s => s.id === 'shanghai-devil-citywalk')!
  const parsed = await parseItineraryIntent({ text: shanghai.rawText })
  assert.equal(parsed.city, '上海')
  assert.equal(parsed.startTime, '09:30')
  assert.equal(parsed.parserSource, 'local_rules')
  assert.ok(parsed.pois.length >= 6, `应从自由文本提取至少 6 个上海 POI，实际提取 ${parsed.pois.length} 个`)
  assert.equal(parsed.pois[0]?.id, 'sh-wukang', '应保留原文中首次出现的顺序以便展示蜘蛛网')
})

test('组合 A+B：三策略交通费差异、起终点硬锚点锁定与真实天气室内排日', () => {
  const shanghai = PRESET_SCENARIOS.find(s => s.id === 'shanghai-devil-citywalk')!
  const budget = compileItinerary({
    city: shanghai.city,
    days: 1,
    pois: shanghai.pois,
    transportStrategy: 'budget',
  })
  const comfort = compileItinerary({
    city: shanghai.city,
    days: 1,
    pois: shanghai.pois,
    transportStrategy: 'comfort',
  })
  assert.ok(
    budget.compiledMetrics.totalTransportCostYuan < comfort.compiledMetrics.totalTransportCostYuan,
    `省钱模式费用（¥${budget.compiledMetrics.totalTransportCostYuan}）应低于省力打车模式（¥${comfort.compiledMetrics.totalTransportCostYuan}）`,
  )

  const startAnchor = { ...shanghai.pois[0]!, id: 'anchor-start', name: '上海虹桥站', isAnchor: 'start' as const }
  const endAnchor = { ...shanghai.pois[2]!, id: 'anchor-end', name: '浦东国际机场', isAnchor: 'end' as const }
  const anchored = compileItinerary({
    city: shanghai.city,
    days: 1,
    pois: shanghai.pois.slice(0, 5),
    startAnchor,
    endAnchor,
  })
  assert.equal(anchored.nodes[0]?.poi.id, 'anchor-start', '起点锚点应锁定在首站')
  assert.equal(anchored.nodes[anchored.nodes.length - 1]?.poi.id, 'anchor-end', '终点锚点应锁定在末站')

  const chengdu = PRESET_SCENARIOS.find(s => s.id === 'chengdu-3day-classic')!
  const weatherCompiled = compileItinerary({
    city: chengdu.city,
    days: 3,
    pois: chengdu.pois,
    weatherForecasts: [
      { date: '2026-12-11', dayWeather: '晴', nightWeather: '晴', dayTemp: '16', nightTemp: '7', isRainy: false },
      { date: '2026-12-12', dayWeather: '中雨', nightWeather: '小雨', dayTemp: '11', nightTemp: '6', isRainy: true },
      { date: '2026-12-13', dayWeather: '多云', nightWeather: '多云', dayTemp: '15', nightTemp: '8', isRainy: false },
    ],
  })
  assert.equal(weatherCompiled.dayPlans[1]?.weather?.isRainy, true, 'Day 2 应携带真实雨天预报')

  const dailyStart = { ...chengdu.pois[0]!, id: 'anchor-start-hotel', name: '太古里酒店', isAnchor: 'start' as const, anchorScope: 'daily' as const }
  const dailyEnd = { ...chengdu.pois[0]!, id: 'anchor-end-hotel', name: '太古里酒店', isAnchor: 'end' as const, anchorScope: 'daily' as const }
  const dailyAnchored = compileItinerary({
    city: chengdu.city,
    days: 2,
    pois: chengdu.pois.slice(0, 6),
    startAnchor: dailyStart,
    endAnchor: dailyEnd,
  })
  assert.equal(dailyAnchored.dayPlans.length, 2)
  for (const dp of dailyAnchored.dayPlans) {
    assert.equal(dp.nodes[0]?.poi.id, 'anchor-start-hotel', `Day ${dp.dayIndex} 首站应为每日酒店起点`)
    assert.equal(dp.nodes[dp.nodes.length - 1]?.poi.id, 'anchor-end-hotel', `Day ${dp.dayIndex} 末站应为每日酒店终点`)
  }

  // 按晚换酒店自动衔接：D1 晚住酒店 A，D2 晚住酒店 B => Day 2 起点自动继承酒店 A，终点为酒店 B
  const hotelA = { ...chengdu.pois[0]!, id: 'hotel-a', name: '太古里酒店A' }
  const hotelB = { ...chengdu.pois[4]!, id: 'hotel-b', name: '青城山民宿B' }
  const multiHotel = compileItinerary({
    city: chengdu.city,
    days: 2,
    pois: chengdu.pois.slice(0, 6),
    dayHotels: { 1: hotelA, 2: hotelB },
  })
  assert.equal(multiHotel.dayPlans[0]?.nodes[0]?.poi.name, '太古里酒店A', 'Day 1 首站应从酒店 A 出发')
  assert.equal(multiHotel.dayPlans[0]?.nodes[multiHotel.dayPlans[0]!.nodes.length - 1]?.poi.name, '太古里酒店A', 'Day 1 末站应入住酒店 A')
  assert.equal(multiHotel.dayPlans[1]?.nodes[0]?.poi.name, '太古里酒店A', 'Day 2 起点应自动继承昨晚的酒店 A')
  assert.equal(multiHotel.dayPlans[1]?.nodes[multiHotel.dayPlans[1]!.nodes.length - 1]?.poi.name, '青城山民宿B', 'Day 2 终点应入住酒店 B')
})
