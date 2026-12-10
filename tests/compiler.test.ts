import test from 'node:test'
import assert from 'node:assert/strict'
import { PRESET_SCENARIOS } from '../server/data/presets'
import { compileItinerary, recompileItinerary } from '../server/utils/compiler'
import { parseItineraryIntent } from '../server/utils/llmParser'

test('上海魔鬼场景包：剔除跨区孤岛、微商圈聚类并大幅降低在途耗时', () => {
  const shanghai = PRESET_SCENARIOS.find(s => s.id === 'shanghai-devil-citywalk')!
  const result = compileItinerary({
    city: shanghai.city,
    pois: shanghai.pois,
    startTime: shanghai.startTime,
    pace: shanghai.pace,
  })

  const islandIds = new Set(result.islands.map(i => i.poi.id))
  assert.ok(islandIds.has('sh-guangfulin'), '应识别松江广富林为空间孤岛')
  assert.ok(islandIds.has('sh-disneytown'), '应识别川沙迪士尼小镇为空间孤岛')
  assert.equal(result.nodes.length, 6, '剔除 2 个孤岛后应保留 6 个核心站点')
  assert.ok(result.clusters.length >= 2, '应自动划分为至少 2 个顺路微商圈')
  assert.ok(
    result.compiledMetrics.totalTravelMin < result.rawMetrics.totalTravelMin,
    '编译后总在途时间应显著低于原始蜘蛛网直连',
  )
  assert.ok(result.savedTravelMin >= 100, `应至少节省 100 分钟在途时间，实际节省 ${result.savedTravelMin} 分钟`)
  assert.equal(result.compiledMetrics.closedConflicts, 0, '编译后不应存在闭馆冲突')
})

test('杭州与北京场景包：准确剔除良渚与亦庄孤岛', () => {
  const hz = PRESET_SCENARIOS.find(s => s.id === 'hangzhou-westlake-date')!
  const hzRes = compileItinerary({ city: hz.city, pois: hz.pois, startTime: hz.startTime, pace: hz.pace })
  assert.ok(hzRes.islands.some(i => i.poi.id === 'hz-liangzhu'), '杭州场景应识别良渚博物院为空间孤岛')
  assert.ok(hzRes.savedTravelMin > 30, '杭州场景应显著节省在途时间')

  const bj = PRESET_SCENARIOS.find(s => s.id === 'beijing-business-multi')!
  const bjRes = compileItinerary({ city: bj.city, pois: bj.pois, startTime: bj.startTime, pace: bj.pace })
  assert.ok(bjRes.islands.some(i => i.poi.id === 'bj-yizhuang'), '北京商务场景应识别亦庄为空间孤岛')
  assert.ok(bjRes.savedTravelMin > 20, '北京商务场景应显著节省在途时间')
})

test('突发下雨热重编译：置灰室外点并顺路缝合室内 Plan B', async () => {
  const shanghai = PRESET_SCENARIOS.find(s => s.id === 'shanghai-devil-citywalk')!
  const compiled = compileItinerary({
    city: shanghai.city,
    pois: shanghai.pois,
    startTime: shanghai.startTime,
    pace: shanghai.pace,
  })

  const rainRes = await recompileItinerary({
    compiled,
    event: { type: 'rain', activeNodeIndex: 0 },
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
    pois: hz.pois,
    startTime: '13:00',
    pace: hz.pace,
  })

  const crowdedRes = await recompileItinerary({
    compiled,
    event: { type: 'crowded', activeNodeIndex: 0 },
  })
  assert.equal(crowdedRes.affectedNodes.length, 1, '爆满事件应置灰 1 个目标站点')
  assert.ok(crowdedRes.insertedPlanBs.length === 1, '应为爆满站点匹配 1 个顺路错峰 Plan B')

  const delayRes = await recompileItinerary({
    compiled,
    event: { type: 'delay', activeNodeIndex: 0, delayMin: 180 },
  })
  assert.ok(
    delayRes.affectedNodes.length > 0 || delayRes.compiled.nodes[0]!.durationMin > compiled.nodes[0]!.durationMin,
    '延误重编译应拉长当前站时长并检测/处理后续闭馆冲突',
  )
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
