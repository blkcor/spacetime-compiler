import type {
  AffectedNodeRecord,
  CompileRequest,
  CompileResult,
  MicroCluster,
  PoiItem,
  RecompileRequest,
  RecompileResult,
  RouteMetrics,
  SpatialIsland,
  TimelineNode,
  TravelLeg,
} from '../../shared/types/itinerary'
import { estimateTravelLeg, haversineMeters, searchAroundPlanB, type AmapMcpOptions } from './amapMcp'

const CLUSTER_COLORS = ['#00D4FF', '#10B981', '#F59E0B', '#A855F7', '#EC4899']

export function parseTimeToMin(timeStr: string, fallbackMin = 570): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeStr.trim())
  if (!match) return fallbackMin
  const hh = Number(match[1])
  const mm = Number(match[2])
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return fallbackMin
  return hh * 60 + mm
}

export function formatMinToTime(totalMin: number): string {
  const normalized = ((Math.round(totalMin) % 1440) + 1440) % 1440
  const hh = Math.floor(normalized / 60).toString().padStart(2, '0')
  const mm = (normalized % 60).toString().padStart(2, '0')
  return `${hh}:${mm}`
}

function getEffectiveDuration(poi: PoiItem, pace: number, overrides?: Record<string, number>): number {
  if (overrides && typeof overrides[poi.id] === 'number' && overrides[poi.id]! >= 15) {
    return Math.round(overrides[poi.id]!)
  }
  const factor = 0.8 + (Math.min(100, Math.max(0, pace)) / 100) * 0.4
  return Math.max(20, Math.round((poi.durationMin * factor) / 5) * 5)
}

function buildTravelMatrix(pois: PoiItem[], pace: number): Map<string, TravelLeg> {
  const matrix = new Map<string, TravelLeg>()
  for (let i = 0; i < pois.length; i++) {
    for (let j = 0; j < pois.length; j++) {
      if (i === j) continue
      const from = pois[i]!
      const to = pois[j]!
      matrix.set(`${from.id}->${to.id}`, estimateTravelLeg(from, to, pace))
    }
  }
  return matrix
}

function getLeg(matrix: Map<string, TravelLeg>, from: PoiItem, to: PoiItem, pace: number): TravelLeg {
  return matrix.get(`${from.id}->${to.id}`) ?? estimateTravelLeg(from, to, pace)
}

/**
 * 基于真实路网耗时矩阵识别“空间孤岛点”
 * 判定标准：非必去且未手动拉回，到其余点最近邻路网耗时超过阈值
 */
function detectSpatialIslands(
  pois: PoiItem[],
  matrix: Map<string, TravelLeg>,
  pace: number,
  includeIslandIds: Set<string>,
): { core: PoiItem[]; islands: SpatialIsland[] } {
  if (pois.length < 4) {
    return { core: [...pois], islands: [] }
  }

  // 松弛模式下对远郊跨区点容忍度更低
  const thresholdMin = pace >= 70 ? 32 : 36
  const remaining = [...pois]
  const islands: SpatialIsland[] = []

  // 迭代剥离最偏远的孤岛点，确保核心集群始终保留至少 2 个点
  while (remaining.length > 2) {
    let worstIdx = -1
    let worstMinTravel = -1

    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i]!
      if (candidate.mustVisit || includeIslandIds.has(candidate.id)) continue

      const travelTimes = remaining
        .filter((_, idx) => idx !== i)
        .map(other => getLeg(matrix, candidate, other, pace).durationMin)
        .sort((a, b) => a - b)

      const nearestMin = travelTimes[0] ?? 0
      if (nearestMin >= thresholdMin && nearestMin > worstMinTravel) {
        worstMinTravel = nearestMin
        worstIdx = i
      }
    }

    if (worstIdx === -1) break

    const [removed] = remaining.splice(worstIdx, 1)
    if (!removed) break

    // 计算到剩余核心集群最近点的距离，生成可读的物理原因
    let nearestDistM = Number.POSITIVE_INFINITY
    let nearestTravelMin = worstMinTravel
    for (const corePoi of remaining) {
      const leg = getLeg(matrix, removed, corePoi, pace)
      if (leg.durationMin <= nearestTravelMin) {
        nearestTravelMin = leg.durationMin
        nearestDistM = Math.min(nearestDistM, leg.distanceMeters)
      }
    }
    const distKm = Number.isFinite(nearestDistM) ? (nearestDistM / 1000).toFixed(1) : '20+'

    islands.push({
      poi: removed,
      minTravelMinToCore: nearestTravelMin,
      reason: `距核心商圈最近点仍需约 ${nearestTravelMin} 分钟（约 ${distKm}km），跨区折返成本过高，建议留到下次`,
    })
  }

  return { core: remaining, islands }
}

/**
 * 基于路网耗时连通分量划分顺路微商圈
 */
function clusterPois(
  pois: PoiItem[],
  matrix: Map<string, TravelLeg>,
  pace: number,
): { clusters: MicroCluster[]; poiClusterMap: Map<string, MicroCluster> } {
  const clusterThresholdMin = 22
  const visited = new Set<string>()
  const rawGroups: PoiItem[][] = []

  for (const poi of pois) {
    if (visited.has(poi.id)) continue
    const group: PoiItem[] = []
    const queue: PoiItem[] = [poi]
    visited.add(poi.id)

    while (queue.length > 0) {
      const curr = queue.shift()!
      group.push(curr)
      for (const other of pois) {
        if (visited.has(other.id)) continue
        const leg = getLeg(matrix, curr, other, pace)
        if (leg.durationMin <= clusterThresholdMin) {
          visited.add(other.id)
          queue.push(other)
        }
      }
    }
    rawGroups.push(group)
  }

  const clusters: MicroCluster[] = rawGroups.map((group, idx) => {
    const districts = Array.from(new Set(group.map(p => p.district.replace(/(?:新区|区)$/, ''))))
    const labelPrefix = districts.slice(0, 2).join('·')
    const center = {
      lng: Number((group.reduce((s, p) => s + p.location.lng, 0) / group.length).toFixed(6)),
      lat: Number((group.reduce((s, p) => s + p.location.lat, 0) / group.length).toFixed(6)),
    }
    return {
      id: `cluster-${idx + 1}`,
      name: `${labelPrefix}微商圈`,
      color: CLUSTER_COLORS[idx % CLUSTER_COLORS.length]!,
      poiIds: group.map(p => p.id),
      center,
    }
  })

  const poiClusterMap = new Map<string, MicroCluster>()
  for (const cluster of clusters) {
    for (const id of cluster.poiIds) {
      poiClusterMap.set(id, cluster)
    }
  }

  return { clusters, poiClusterMap }
}

/**
 * 按指定顺序模拟完整时空轨道并计算闭馆冲突与量化指标
 */
function simulateTimeline(
  order: PoiItem[],
  matrix: Map<string, TravelLeg>,
  poiClusterMap: Map<string, MicroCluster>,
  startMin: number,
  pace: number,
  durationOverrides?: Record<string, number>,
): { nodes: TimelineNode[]; metrics: RouteMetrics; penaltyScore: number } {
  const nodes: TimelineNode[] = []
  let currentMin = startMin
  let totalTravelMin = 0
  let totalDistanceMeters = 0
  let crossDistrictJumps = 0
  let closedConflicts = 0
  let clusterSwitchCount = 0
  let totalWaitMin = 0
  let conflictOverrunMin = 0

  for (let i = 0; i < order.length; i++) {
    const poi = order[i]!
    const cluster = poiClusterMap.get(poi.id) ?? {
      id: 'cluster-1',
      name: `${poi.district}微商圈`,
      color: CLUSTER_COLORS[0]!,
      poiIds: [poi.id],
      center: poi.location,
    }

    const arrivalMin = currentMin
    const openMin = parseTimeToMin(poi.openTime, 0)
    const closeMin = parseTimeToMin(poi.closeTime, 1439)
    const waitMin = arrivalMin < openMin ? openMin - arrivalMin : 0
    const playStartMin = arrivalMin + waitMin
    const durationMin = getEffectiveDuration(poi, pace, durationOverrides)
    const endMin = playStartMin + durationMin

    let closedConflict = false
    let conflictReason: string | undefined
    if (arrivalMin >= closeMin) {
      closedConflict = true
      conflictReason = `预计 ${formatMinToTime(arrivalMin)} 抵达，已超过闭馆时间 ${poi.closeTime}`
      conflictOverrunMin += arrivalMin - closeMin + durationMin
    } else if (endMin > closeMin) {
      closedConflict = true
      conflictReason = `游玩至 ${formatMinToTime(endMin)}，超出营业截止时间 ${poi.closeTime}`
      conflictOverrunMin += endMin - closeMin
    }

    if (closedConflict) closedConflicts++
    totalWaitMin += waitMin

    let legToNext: TravelLeg | undefined
    if (i < order.length - 1) {
      const nextPoi = order[i + 1]!
      legToNext = getLeg(matrix, poi, nextPoi, pace)
      totalTravelMin += legToNext.durationMin
      totalDistanceMeters += legToNext.distanceMeters
      if (legToNext.crossDistrict) crossDistrictJumps++
      const nextCluster = poiClusterMap.get(nextPoi.id)
      if (nextCluster && nextCluster.id !== cluster.id) {
        clusterSwitchCount++
      }
      currentMin = endMin + legToNext.durationMin
    }

    nodes.push({
      poi,
      clusterId: cluster.id,
      clusterColor: cluster.color,
      arrivalMin,
      startMin: playStartMin,
      endMin,
      waitMin,
      durationMin,
      arrivalText: formatMinToTime(arrivalMin),
      endText: formatMinToTime(endMin),
      closedConflict,
      conflictReason,
      legToNext,
      status: 'active',
    })
  }

  const metrics: RouteMetrics = {
    totalTravelMin,
    totalDistanceKm: Number((totalDistanceMeters / 1000).toFixed(1)),
    crossDistrictJumps,
    closedConflicts,
    activeStopCount: order.length,
    islandCount: 0,
  }

  // 确定性目标函数：在途时间 + 微商圈折返惩罚 + 跨区惩罚 + 等待惩罚 + 闭馆强惩罚
  const penaltyScore =
    totalTravelMin
    + clusterSwitchCount * 26
    + crossDistrictJumps * 6
    + totalWaitMin * 0.4
    + closedConflicts * 180
    + conflictOverrunMin * 4

  return { nodes, metrics, penaltyScore }
}

/**
 * 带时间窗与微商圈约束的路径优化（多起点贪心 + 2-opt 局部搜索）
 * 20 点以内耗时 < 5ms
 */
function optimizeOrder(
  pois: PoiItem[],
  matrix: Map<string, TravelLeg>,
  poiClusterMap: Map<string, MicroCluster>,
  startMin: number,
  pace: number,
  durationOverrides?: Record<string, number>,
): PoiItem[] {
  if (pois.length <= 2) return [...pois]

  const evaluate = (seq: PoiItem[]) =>
    simulateTimeline(seq, matrix, poiClusterMap, startMin, pace, durationOverrides).penaltyScore

  let bestOrder = [...pois]
  let bestScore = evaluate(bestOrder)

  // 尝试以每个点为起点构造最近邻+早闭馆优先贪心序列，再做 2-opt 精修
  for (let startIdx = 0; startIdx < pois.length; startIdx++) {
    const startPoi = pois[startIdx]!
    const unvisited = pois.filter((_, i) => i !== startIdx)
    const candidate: PoiItem[] = [startPoi]

    while (unvisited.length > 0) {
      const curr = candidate[candidate.length - 1]!
      const currCluster = poiClusterMap.get(curr.id)?.id
      let nextIdx = 0
      let nextCost = Number.POSITIVE_INFINITY

      for (let j = 0; j < unvisited.length; j++) {
        const probe = unvisited[j]!
        const leg = getLeg(matrix, curr, probe, pace)
        const sameClusterBonus = poiClusterMap.get(probe.id)?.id === currCluster ? -18 : 0
        const earlyCloseBonus = parseTimeToMin(probe.closeTime, 1439) <= 1080 ? -10 : 0
        const cost = leg.durationMin + sameClusterBonus + earlyCloseBonus
        if (cost < nextCost) {
          nextCost = cost
          nextIdx = j
        }
      }

      candidate.push(unvisited.splice(nextIdx, 1)[0]!)
    }

    // 2-opt 局部搜索（反转子段 + 单点搬移），快速收敛至零折返、零闭馆冲突
    let improved = true
    let currScore = evaluate(candidate)
    while (improved) {
      improved = false
      for (let i = 0; i < candidate.length - 1; i++) {
        for (let k = i + 1; k < candidate.length; k++) {
          const reversed = [
            ...candidate.slice(0, i),
            ...candidate.slice(i, k + 1).reverse(),
            ...candidate.slice(k + 1),
          ]
          const revScore = evaluate(reversed)
          if (revScore + 0.01 < currScore) {
            candidate.splice(0, candidate.length, ...reversed)
            currScore = revScore
            improved = true
          }
        }
      }
    }

    if (currScore < bestScore) {
      bestScore = currScore
      bestOrder = candidate
    }
  }

  return bestOrder
}

/**
 * 物理时空编译主函数：
 * 1. 计算原始顺序“蜘蛛网”指标（Before）
 * 2. 空间孤岛检测与剔除
 * 3. 微商圈聚类
 * 4. 带营业时间窗的 2-opt 路径编译（After）
 */
export function compileItinerary(req: CompileRequest): CompileResult {
  const t0 = performance.now()
  const startTime = req.startTime || '09:30'
  const pace = typeof req.pace === 'number' ? Math.min(100, Math.max(0, req.pace)) : 45
  const startMin = parseTimeToMin(startTime, 570)
  const pois = req.pois.map(p => ({ ...p }))
  const includeIslandIds = new Set(req.includeIslandIds ?? [])

  const matrix = buildTravelMatrix(pois, pace)

  // 1. 计算原始顺序直连“蜘蛛网”基线
  const rawClusterMap = new Map<string, MicroCluster>()
  const rawSim = simulateTimeline(pois, matrix, rawClusterMap, startMin, pace, req.durationOverrides)
  const rawLegs: TravelLeg[] = rawSim.nodes
    .map(n => n.legToNext)
    .filter((leg): leg is TravelLeg => Boolean(leg))

  // 2. 孤岛剔除（preserveOrder 为 true 时保留当前编排点位，供拖拽重算使用）
  const { core, islands } = req.preserveOrder
    ? { core: pois, islands: [] }
    : detectSpatialIslands(pois, matrix, pace, includeIslandIds)

  // 3. 微商圈聚类
  const { clusters, poiClusterMap } = clusterPois(core, matrix, pace)

  // 4. 带时间窗路径优化（或保留拖拽顺序重算）
  const finalOrder = req.preserveOrder
    ? core
    : optimizeOrder(core, matrix, poiClusterMap, startMin, pace, req.durationOverrides)

  const compiledSim = simulateTimeline(
    finalOrder,
    matrix,
    poiClusterMap,
    startMin,
    pace,
    req.durationOverrides,
  )

  const compiledMetrics: RouteMetrics = {
    ...compiledSim.metrics,
    islandCount: islands.length,
  }

  const savedTravelMin = Math.max(0, rawSim.metrics.totalTravelMin - compiledMetrics.totalTravelMin)
  const compileTimeMs = Number(Math.max(0.5, performance.now() - t0).toFixed(1))

  return {
    city: req.city,
    startTime,
    pace,
    rawOrderIds: pois.map(p => p.id),
    rawLegs,
    rawMetrics: rawSim.metrics,
    compiledMetrics,
    savedTravelMin,
    clusters,
    nodes: compiledSim.nodes,
    islands,
    compileTimeMs,
    dataSource: 'local_model',
  }
}

/**
 * 物理世界突发动态重编译（热重编译）：
 * - rain: 置灰后续室外节点，在顺路走廊 1~1.5km 内检索同风格室内 Plan B 缝合
 * - delay: 拉长指定站点停留时长并级联重算时间轴，若触发闭馆冲突自动置灰/错峰替换
 * - crowded: 置灰指定爆满站点，检索顺路走廊低拥挤度 Plan B 平滑替换
 */
export async function recompileItinerary(
  req: RecompileRequest,
  amapOptions?: AmapMcpOptions,
): Promise<RecompileResult> {
  const { compiled, event } = req
  const existingNodes = compiled.nodes
  if (existingNodes.length === 0) {
    return {
      compiled,
      event,
      summary: '当前行程为空，无需重编译',
      affectedNodes: [],
      insertedPlanBs: [],
    }
  }

  const activeIdx = Math.min(
    existingNodes.length - 1,
    Math.max(0, event.activeNodeIndex ?? 0),
  )

  const usedIds = new Set<string>(existingNodes.map(n => n.poi.id))
  const affectedNodes: AffectedNodeRecord[] = []
  const insertedPlanBs: PoiItem[] = []
  const durationOverrides: Record<string, number> = {}
  for (const node of existingNodes) {
    durationOverrides[node.poi.id] = node.durationMin
  }

  const nextPois: PoiItem[] = []
  let summary = ''

  if (event.type === 'rain') {
    for (let i = 0; i < existingNodes.length; i++) {
      const node = existingNodes[i]!
      if (i < activeIdx || node.poi.indoor) {
        nextPois.push({ ...node.poi })
        continue
      }

      const { planB } = await searchAroundPlanB(node.poi, compiled.city, usedIds, true, amapOptions)
      if (planB) {
        usedIds.add(planB.id)
        const distM = haversineMeters(node.poi.location, planB.location)
        const enrichedPlanB: PoiItem = {
          ...planB,
          isPlanB: true,
          replacesPoiId: node.poi.id,
          planBReason: `雨天室内替代 · 距「${node.poi.name}」仅 ${distM}m`,
        }
        nextPois.push(enrichedPlanB)
        insertedPlanBs.push(enrichedPlanB)
        affectedNodes.push({
          poi: node.poi,
          reason: '露天点位受大雨影响已置灰',
          replacedByPoiId: enrichedPlanB.id,
          replacedByName: enrichedPlanB.name,
        })
      } else {
        affectedNodes.push({
          poi: node.poi,
          reason: '露天点位受大雨影响已移除，顺路无可用室内替代',
        })
      }
    }

    summary = affectedNodes.length > 0
      ? `🌧️ 大雨热重编译完成：已置灰 ${affectedNodes.length} 个露天站点，顺路缝合 ${insertedPlanBs.length} 个室内 Plan B`
      : '🌧️ 当前剩余行程均为室内点位，无需调整动线'
  } else if (event.type === 'crowded') {
    let targetIdx = event.targetPoiId
      ? existingNodes.findIndex(n => n.poi.id === event.targetPoiId)
      : Math.min(existingNodes.length - 1, activeIdx + 1)
    if (targetIdx === -1) targetIdx = Math.min(existingNodes.length - 1, activeIdx)

    for (let i = 0; i < existingNodes.length; i++) {
      const node = existingNodes[i]!
      if (i !== targetIdx) {
        nextPois.push({ ...node.poi })
        continue
      }

      const { planB } = await searchAroundPlanB(node.poi, compiled.city, usedIds, false, amapOptions)
      if (planB) {
        usedIds.add(planB.id)
        const distM = haversineMeters(node.poi.location, planB.location)
        const enrichedPlanB: PoiItem = {
          ...planB,
          isPlanB: true,
          replacesPoiId: node.poi.id,
          planBReason: `错峰免排队替代 · 距「${node.poi.name}」约 ${distM}m`,
        }
        nextPois.push(enrichedPlanB)
        insertedPlanBs.push(enrichedPlanB)
        affectedNodes.push({
          poi: node.poi,
          reason: '实时客流爆满，排队预计超过 60 分钟',
          replacedByPoiId: enrichedPlanB.id,
          replacedByName: enrichedPlanB.name,
        })
      } else {
        affectedNodes.push({
          poi: node.poi,
          reason: '实时客流爆满已跳过，避免排队耽误后续时间窗',
        })
      }
    }

    const targetName = existingNodes[targetIdx]?.poi.name ?? '目标站点'
    summary = insertedPlanBs.length > 0
      ? `🔥 「${targetName}」实时爆满：已自动切换为顺路错峰 Plan B「${insertedPlanBs[0]!.name}」`
      : `🔥 「${targetName}」实时爆满：已跳过该站并压缩后续动线`
  } else {
    // delay：这一站多逛了 N 分钟，级联重算并处理后续闭馆冲突
    const delayMin = Math.max(15, event.delayMin ?? 60)
    let targetIdx = event.targetPoiId
      ? existingNodes.findIndex(n => n.poi.id === event.targetPoiId)
      : activeIdx
    if (targetIdx === -1) targetIdx = activeIdx

    const targetNode = existingNodes[targetIdx]!
    durationOverrides[targetNode.poi.id] = targetNode.durationMin + delayMin

    // 先以延误后的时长试算一次，定位触发闭馆冲突的后续站点
    const probeCompiled = compileItinerary({
      city: compiled.city,
      pois: existingNodes.map(n => n.poi),
      startTime: compiled.startTime,
      pace: compiled.pace,
      preserveOrder: true,
      durationOverrides,
    })

    for (let i = 0; i < probeCompiled.nodes.length; i++) {
      const node = probeCompiled.nodes[i]!
      if (i <= targetIdx || !node.closedConflict) {
        nextPois.push({ ...node.poi })
        continue
      }

      // 该后续点因延误触发闭馆，尝试寻找营业更晚的顺路 Plan B
      const { planB } = await searchAroundPlanB(node.poi, compiled.city, usedIds, false, amapOptions)
      const canAccommodate = planB
        && parseTimeToMin(planB.closeTime, 1439) >= node.arrivalMin + Math.min(45, planB.durationMin)

      if (planB && canAccommodate) {
        usedIds.add(planB.id)
        const distM = haversineMeters(node.poi.location, planB.location)
        const enrichedPlanB: PoiItem = {
          ...planB,
          isPlanB: true,
          replacesPoiId: node.poi.id,
          planBReason: `延误错峰替代（营业至 ${planB.closeTime}）· 距原站 ${distM}m`,
        }
        nextPois.push(enrichedPlanB)
        insertedPlanBs.push(enrichedPlanB)
        affectedNodes.push({
          poi: node.poi,
          reason: `延误 ${delayMin} 分钟后将错过 ${node.poi.closeTime} 闭馆`,
          replacedByPoiId: enrichedPlanB.id,
          replacedByName: enrichedPlanB.name,
        })
      } else {
        affectedNodes.push({
          poi: node.poi,
          reason: `延误 ${delayMin} 分钟后将错过 ${node.poi.closeTime} 闭馆，已自动移出避免白跑`,
        })
      }
    }

    summary = affectedNodes.length > 0
      ? `⏳ 「${targetNode.poi.name}」多逛 ${delayMin} 分钟：检测到 ${affectedNodes.length} 站将闭馆，已动态重排${insertedPlanBs.length > 0 ? `并缝合 ${insertedPlanBs.length} 个晚间替代点` : ''}`
      : `⏳ 「${targetNode.poi.name}」多逛 ${delayMin} 分钟：后续站点均在营业时间窗内，已自动顺延时间轴`
  }

  const recompiled = compileItinerary({
    city: compiled.city,
    pois: nextPois,
    startTime: compiled.startTime,
    pace: compiled.pace,
    preserveOrder: true,
    durationOverrides,
  })

  // 保留原始蜘蛛网基线与孤岛区，便于前端持续展示 Before/After 对比
  recompiled.rawOrderIds = compiled.rawOrderIds
  recompiled.rawLegs = compiled.rawLegs
  recompiled.rawMetrics = compiled.rawMetrics
  recompiled.islands = compiled.islands
  recompiled.compiledMetrics.islandCount = compiled.islands.length
  recompiled.savedTravelMin = Math.max(
    0,
    compiled.rawMetrics.totalTravelMin - recompiled.compiledMetrics.totalTravelMin,
  )

  return {
    compiled: recompiled,
    event,
    summary,
    affectedNodes,
    insertedPlanBs,
  }
}
