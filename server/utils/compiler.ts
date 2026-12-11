import type {
  AffectedNodeRecord,
  CompileRequest,
  CompileResult,
  DayPlan,
  GoldenWindowTag,
  MicroCluster,
  PoiItem,
  RecompileRequest,
  RecompileResult,
  RouteMetrics,
  SpatialIsland,
  TimelineNode,
  TransportStrategy,
  TravelLeg,
} from '../../shared/types/itinerary'
import {
  batchSearchAroundPlanB,
  estimateTravelLeg,
  haversineMeters,
  type AmapMcpOptions,
} from './amapMcp'

const CLUSTER_COLORS = ['#2563EB', '#EA580C', '#059669', '#7C3AED', '#E11D48']
const DAY_COLORS = ['#2563EB', '#EA580C', '#059669', '#7C3AED', '#E11D48', '#0D9488', '#D97706']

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
  // 0(紧凑打卡)=0.75x，50(均衡)=1.05x，100(松弛慢游)=1.35x，让节奏变化在时间轴宽度和排期上清晰可感
  const factor = 0.75 + (Math.min(100, Math.max(0, pace)) / 100) * 0.6
  return Math.max(20, Math.round((poi.durationMin * factor) / 5) * 5)
}

function buildTravelMatrix(
  pois: PoiItem[],
  pace: number,
  strategy: TransportStrategy = 'balanced',
): Map<string, TravelLeg> {
  const matrix = new Map<string, TravelLeg>()
  for (let i = 0; i < pois.length; i++) {
    for (let j = 0; j < pois.length; j++) {
      if (i === j) continue
      const from = pois[i]!
      const to = pois[j]!
      matrix.set(`${from.id}->${to.id}`, estimateTravelLeg(from, to, pace, strategy))
    }
  }
  return matrix
}

function getLeg(
  matrix: Map<string, TravelLeg>,
  from: PoiItem,
  to: PoiItem,
  pace: number,
  strategy: TransportStrategy = 'balanced',
): TravelLeg {
  return matrix.get(`${from.id}->${to.id}`) ?? estimateTravelLeg(from, to, pace, strategy)
}

/** 黄金时间窗评估（日落/夜景/饭点/晨间），温和引导排序且绝不破坏营业时间硬约束 */
function evaluateGoldenWindow(
  poi: PoiItem,
  playStartMin: number,
  endMin: number,
): { tag?: GoldenWindowTag; scoreDelta: number } {
  if (poi.isAnchor) return { scoreDelta: 0 }
  const text = `${poi.name} ${poi.tags.join(' ')} ${poi.note || ''}`

  if (/日落|夕阳|江景|滨江|外滩|观景|天际线|维多利亚港|西湖/.test(text)) {
    if (endMin >= 990 && playStartMin <= 1170) {
      return { tag: { kind: 'sunset', label: '日落黄金窗' }, scoreDelta: -16 }
    }
  }

  if (poi.category === 'nightlife' || /夜市|夜景|灯光|洪崖洞|九眼桥|酒吧/.test(text)) {
    if (playStartMin >= 1065) {
      return { tag: { kind: 'night', label: '夜景绝佳' }, scoreDelta: -14 }
    }
    if (endMin <= 900) {
      return { scoreDelta: 18 }
    }
  }

  if (poi.category === 'food') {
    const inLunch = endMin >= 690 && playStartMin <= 825
    const inDinner = endMin >= 1035 && playStartMin <= 1200
    if (inLunch || inDinner) {
      return { tag: { kind: 'meal', label: inLunch ? '午餐正好' : '晚餐正好' }, scoreDelta: -12 }
    }
  }

  if ((poi.category === 'cafe' || /早茶|公园|寺|植物园|胡同/.test(text)) && playStartMin <= 660) {
    return { tag: { kind: 'morning', label: '晨间舒爽' }, scoreDelta: -6 }
  }

  return { scoreDelta: 0 }
}

/**
 * 识别连通空间分量：最大连通分量作为主城核心圈，其余远离主城的连通分量识别为远郊组/孤岛组
 * 支持单点远郊（如广富林、迪士尼、良渚）以及远郊双点/多点组（如都江堰+灌县古城）
 */
function findSpatialComponents(
  pois: PoiItem[],
  matrix: Map<string, TravelLeg>,
  pace: number,
): { mainCore: PoiItem[]; suburbanGroups: PoiItem[][] } {
  if (pois.length < 3) {
    return { mainCore: [...pois], suburbanGroups: [] }
  }

  const thresholdMin = pace >= 70 ? 32 : 36
  const visited = new Set<string>()
  const components: PoiItem[][] = []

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
        if (leg.durationMin < thresholdMin) {
          visited.add(other.id)
          queue.push(other)
        }
      }
    }
    components.push(group)
  }

  if (components.length <= 1) {
    return { mainCore: [...pois], suburbanGroups: [] }
  }

  // 最大连通分量作为主城核心圈；若大小相同则取平均内部耗时更小者
  components.sort((a, b) => b.length - a.length)
  const mainCore = components[0]!
  const suburbanGroups = components.slice(1)

  return { mainCore, suburbanGroups }
}

function buildIslandDiagnostic(
  poi: PoiItem,
  referencePois: PoiItem[],
  matrix: Map<string, TravelLeg>,
  pace: number,
  status: 'retained' | 'parked',
): SpatialIsland {
  let nearestTravelMin = 40
  let nearestDistM = 20_000
  const refs = referencePois.filter(r => r.id !== poi.id)
  if (refs.length > 0) {
    nearestTravelMin = Number.POSITIVE_INFINITY
    nearestDistM = Number.POSITIVE_INFINITY
    for (const ref of refs) {
      const leg = getLeg(matrix, poi, ref, pace)
      if (leg.durationMin < nearestTravelMin) {
        nearestTravelMin = leg.durationMin
        nearestDistM = leg.distanceMeters
      }
    }
  }
  const distKm = Number.isFinite(nearestDistM) ? (nearestDistM / 1000).toFixed(1) : '20+'
  const extraRoundTripMin = Math.round(nearestTravelMin * 1.8)
  return {
    poi,
    minTravelMinToCore: nearestTravelMin,
    extraRoundTripMin,
    status,
    recommendedAction: status === 'parked' ? 'park' : 'split_day',
    reason: status === 'parked'
      ? `已暂存备选池（距核心圈约 ${nearestTravelMin} 分钟 / ${distKm}km），随时可一键放回`
      : `距主城核心圈约 ${nearestTravelMin} 分钟（约 ${distKm}km），同日往返多耗约 ${extraRoundTripMin} 分钟，建议拆成独立一天或暂存备选`,
  }
}

/**
 * 将城市核心点位按地理方位与紧凑度均衡拆分为多天（每组对应一天顺路区域）
 */
function partitionUrbanPoisIntoDays(
  urbanPois: PoiItem[],
  dayCount: number,
  matrix: Map<string, TravelLeg>,
  pace: number,
): PoiItem[][] {
  if (dayCount <= 1 || urbanPois.length === 0) {
    return urbanPois.length > 0 ? [urbanPois] : []
  }

  const actualDays = Math.min(dayCount, urbanPois.length)
  const centroidLng = urbanPois.reduce((s, p) => s + p.location.lng, 0) / urbanPois.length
  const centroidLat = urbanPois.reduce((s, p) => s + p.location.lat, 0) / urbanPois.length

  // 按相对质心的极角排序，确保地理相邻的片区自然聚合在同一天
  const sorted = [...urbanPois].sort((a, b) => {
    const angA = Math.atan2(a.location.lat - centroidLat, a.location.lng - centroidLng)
    const angB = Math.atan2(b.location.lat - centroidLat, b.location.lng - centroidLng)
    return angA - angB
  })

  // 计算每组均衡大小
  const baseSize = Math.floor(sorted.length / actualDays)
  const remainder = sorted.length % actualDays
  const sizes = Array.from({ length: actualDays }, (_, idx) => baseSize + (idx < remainder ? 1 : 0))

  const evalBuckets = (buckets: PoiItem[][]) => {
    let cost = 0
    for (const bucket of buckets) {
      for (let i = 0; i < bucket.length; i++) {
        for (let j = i + 1; j < bucket.length; j++) {
          cost += getLeg(matrix, bucket[i]!, bucket[j]!, pace).durationMin
        }
      }
    }
    return cost
  }

  // 枚举环形切分起点，选出天内紧凑度最高的地理切分方案
  let bestBuckets: PoiItem[][] = []
  let bestCost = Number.POSITIVE_INFINITY

  for (let shift = 0; shift < sorted.length; shift++) {
    const rotated = [...sorted.slice(shift), ...sorted.slice(0, shift)]
    const buckets: PoiItem[][] = []
    let cursor = 0
    for (const size of sizes) {
      buckets.push(rotated.slice(cursor, cursor + size))
      cursor += size
    }
    const cost = evalBuckets(buckets)
    if (cost < bestCost) {
      bestCost = cost
      bestBuckets = buckets
    }
  }

  // 1 轮跨天交换精修：若交换任意两个点能进一步降低天内跨度则交换
  let improved = true
  let guard = 0
  while (improved && guard < 20) {
    improved = false
    guard++
    for (let d1 = 0; d1 < bestBuckets.length; d1++) {
      for (let d2 = d1 + 1; d2 < bestBuckets.length; d2++) {
        const b1 = bestBuckets[d1]!
        const b2 = bestBuckets[d2]!
        for (let i = 0; i < b1.length; i++) {
          for (let j = 0; j < b2.length; j++) {
            const p1 = b1[i]!
            const p2 = b2[j]!
            b1[i] = p2
            b2[j] = p1
            const nextCost = evalBuckets(bestBuckets)
            if (nextCost + 0.1 < bestCost) {
              bestCost = nextCost
              improved = true
            } else {
              b1[i] = p1
              b2[j] = p2
            }
          }
        }
      }
    }
  }

  return bestBuckets
}

/**
 * 基于路网耗时连通分量划分顺路微商圈
 */
function clusterPois(
  pois: PoiItem[],
  matrix: Map<string, TravelLeg>,
  pace: number,
  colorOffset = 0,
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
    const districts = Array.from(new Set(group.map(p => p.district.replace(/(?:新区|区|市)$/, ''))))
    const labelPrefix = districts.slice(0, 2).join('·') || '顺路'
    const center = {
      lng: Number((group.reduce((s, p) => s + p.location.lng, 0) / group.length).toFixed(6)),
      lat: Number((group.reduce((s, p) => s + p.location.lat, 0) / group.length).toFixed(6)),
    }
    return {
      id: `cluster-${colorOffset + idx + 1}`,
      name: `${labelPrefix}微商圈`,
      color: CLUSTER_COLORS[(colorOffset + idx) % CLUSTER_COLORS.length]!,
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
  dayIndex = 1,
  outlierIds?: Set<string>,
): { nodes: TimelineNode[]; metrics: RouteMetrics; penaltyScore: number } {
  const nodes: TimelineNode[] = []
  let currentMin = startMin
  let totalTravelMin = 0
  let totalDistanceMeters = 0
  let totalTransportCostYuan = 0
  let crossDistrictJumps = 0
  let closedConflicts = 0
  let clusterSwitchCount = 0
  let totalWaitMin = 0
  let conflictOverrunMin = 0
  let goldenWindowDelta = 0

  for (let i = 0; i < order.length; i++) {
    const poi = order[i]!
    const cluster = poiClusterMap.get(poi.id) ?? {
      id: `cluster-d${dayIndex}`,
      name: `${poi.district}微商圈`,
      color: DAY_COLORS[(dayIndex - 1) % DAY_COLORS.length]!,
      poiIds: [poi.id],
      center: poi.location,
    }

    const arrivalMin = currentMin
    const openMin = parseTimeToMin(poi.openTime, 0)
    const closeMin = parseTimeToMin(poi.closeTime, 1439)
    const waitMin = arrivalMin < openMin ? openMin - arrivalMin : 0
    const playStartMin = arrivalMin + waitMin
    const durationMin = poi.isAnchor ? 15 : getEffectiveDuration(poi, pace, durationOverrides)
    const endMin = playStartMin + durationMin
    const golden = evaluateGoldenWindow(poi, playStartMin, endMin)
    goldenWindowDelta += golden.scoreDelta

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
      totalTransportCostYuan += legToNext.costYuan ?? 0
      if (legToNext.crossDistrict) crossDistrictJumps++
      const nextCluster = poiClusterMap.get(nextPoi.id)
      if (nextCluster && nextCluster.id !== cluster.id) {
        clusterSwitchCount++
      }
      currentMin = endMin + legToNext.durationMin
    }

    nodes.push({
      poi,
      dayIndex,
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
      isOutlierWarning: Boolean(outlierIds?.has(poi.id)),
      goldenWindow: golden.tag,
    })
  }

  const metrics: RouteMetrics = {
    totalTravelMin,
    totalDistanceKm: Number((totalDistanceMeters / 1000).toFixed(1)),
    totalTransportCostYuan,
    crossDistrictJumps,
    closedConflicts,
    activeStopCount: order.length,
    islandCount: 0,
  }

  const penaltyScore =
    totalTravelMin
    + clusterSwitchCount * 26
    + crossDistrictJumps * 6
    + totalWaitMin * 0.4
    + closedConflicts * 180
    + conflictOverrunMin * 4
    + goldenWindowDelta

  return { nodes, metrics, penaltyScore }
}

/**
 * 带时间窗与微商圈约束的路径优化（多起点贪心 + 2-opt 局部搜索）
 */
function optimizeOrder(
  pois: PoiItem[],
  matrix: Map<string, TravelLeg>,
  poiClusterMap: Map<string, MicroCluster>,
  startMin: number,
  pace: number,
  durationOverrides?: Record<string, number>,
  dayIndex = 1,
  fixedStart?: PoiItem,
  fixedEnd?: PoiItem,
): PoiItem[] {
  const middlePois = pois.filter(p => p.id !== fixedStart?.id && p.id !== fixedEnd?.id)
  const wrap = (seq: PoiItem[]): PoiItem[] => {
    const out: PoiItem[] = []
    if (fixedStart) out.push(fixedStart)
    out.push(...seq)
    if (fixedEnd) out.push(fixedEnd)
    return out
  }

  if (middlePois.length <= 1) return wrap(middlePois)

  const evaluate = (seq: PoiItem[]) =>
    simulateTimeline(wrap(seq), matrix, poiClusterMap, startMin, pace, durationOverrides, dayIndex).penaltyScore

  let bestMiddle = [...middlePois]
  let bestScore = evaluate(bestMiddle)

  for (let startIdx = 0; startIdx < middlePois.length; startIdx++) {
    const startPoi = middlePois[startIdx]!
    const unvisited = middlePois.filter((_, i) => i !== startIdx)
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
      bestMiddle = candidate
    }
  }

  return wrap(bestMiddle)
}

function buildDayTitle(dayIndex: number, pois: PoiItem[], isExcursionDay: boolean): string {
  const districts = Array.from(
    new Set(pois.map(p => p.district.replace(/(?:新区|区|市)$/, '').trim()).filter(Boolean)),
  )
  const areaLabel = districts.slice(0, 2).join('·') || pois[0]?.name || '精选路线'
  if (isExcursionDay) {
    return `Day ${dayIndex} · ${areaLabel}远郊专线`
  }
  return `Day ${dayIndex} · ${areaLabel}微商圈`
}

function aggregateMetrics(dayPlans: DayPlan[], islandCount: number): RouteMetrics {
  return {
    totalTravelMin: dayPlans.reduce((s, d) => s + d.metrics.totalTravelMin, 0),
    totalDistanceKm: Number(dayPlans.reduce((s, d) => s + d.metrics.totalDistanceKm, 0).toFixed(1)),
    totalTransportCostYuan: dayPlans.reduce((s, d) => s + (d.metrics.totalTransportCostYuan ?? 0), 0),
    crossDistrictJumps: dayPlans.reduce((s, d) => s + d.metrics.crossDistrictJumps, 0),
    closedConflicts: dayPlans.reduce((s, d) => s + d.metrics.closedConflicts, 0),
    activeStopCount: dayPlans.reduce((s, d) => s + d.metrics.activeStopCount, 0),
    islandCount,
  }
}

/**
 * 物理时空编译主函数（支持单日 + 多日分圈 + 非暴力远郊诊断）：
 * 1. 计算原始顺序“蜘蛛网”指标（Before）
 * 2. 识别主城核心圈与远郊跨区组（绝不静默暴力丢弃！）
 *    - 仅移出用户主动放入 parkedIslandIds 的点位
 *    - 多日模式下，远郊高价值点自动独立成「远郊专线日」
 *    - 单日模式下，未锁定的远郊点保留在行程里并给出显式诊断与一键拆日/锁定/暂存建议
 * 3. 按天进行微商圈聚类 + 带营业时间窗的 2-opt 路径编译（After）
 */
export function compileItinerary(req: CompileRequest): CompileResult {
  const t0 = performance.now()
  const startTime = req.startTime || '09:30'
  const pace = typeof req.pace === 'number' ? Math.min(100, Math.max(0, req.pace)) : 45
  const transportStrategy: TransportStrategy = req.transportStrategy ?? 'balanced'
  const requestedDays = Math.min(14, Math.max(1, Math.round(req.days ?? 1)))
  const startMin = parseTimeToMin(startTime, 570)

  const startAnchor: PoiItem | undefined = req.startAnchor
    ? { ...req.startAnchor, isAnchor: 'start', openTime: '00:00', closeTime: '23:59', durationMin: 15 }
    : undefined
  const endAnchor: PoiItem | undefined = req.endAnchor
    ? { ...req.endAnchor, isAnchor: 'end', openTime: '00:00', closeTime: '23:59', durationMin: 15 }
    : undefined

  const mustVisitSet = new Set(req.mustVisitIds ?? [])
  const includeSet = new Set(req.includeIslandIds ?? [])
  const parkedSet = new Set(
    (req.parkedIslandIds ?? []).filter(id => !mustVisitSet.has(id) && !includeSet.has(id)),
  )

  const pois = req.pois
    .filter(p => !p.isAnchor)
    .map(p => ({
      ...p,
      mustVisit: Boolean(p.mustVisit || mustVisitSet.has(p.id) || includeSet.has(p.id)),
    }))

  const dayHotels = req.dayHotels ?? {}
  const dayHotelAnchorPois: PoiItem[] = []
  for (const [dayKey, h] of Object.entries(dayHotels)) {
    if (!h?.location) continue
    dayHotelAnchorPois.push(
      { ...h, id: `hotel-start-d${dayKey}-${h.id}`, isAnchor: 'start', openTime: '00:00', closeTime: '23:59', durationMin: 15 },
      { ...h, id: `hotel-end-d${dayKey}-${h.id}`, isAnchor: 'end', openTime: '00:00', closeTime: '23:59', durationMin: 15 },
    )
  }

  const matrixPois = [
    ...pois,
    ...(startAnchor ? [startAnchor] : []),
    ...(endAnchor ? [endAnchor] : []),
    ...dayHotelAnchorPois,
  ]
  const matrix = buildTravelMatrix(matrixPois, pace, transportStrategy)

  // 1. 原始顺序直连“蜘蛛网”基线
  const rawClusterMap = new Map<string, MicroCluster>()
  const rawSim = simulateTimeline(pois, matrix, rawClusterMap, startMin, pace, req.durationOverrides, 1)
  const rawLegs: TravelLeg[] = rawSim.nodes
    .map(n => n.legToNext)
    .filter((leg): leg is TravelLeg => Boolean(leg))

  // 2. 分离用户主动暂存的备选点 vs 保留在行程内的活跃点
  const activePois = req.preserveOrder
    ? pois
    : pois.filter(p => !parkedSet.has(p.id))
  const parkedPois = req.preserveOrder
    ? []
    : pois.filter(p => parkedSet.has(p.id))

  // 3. 识别主城核心圈与远郊组
  const { mainCore, suburbanGroups } = findSpatialComponents(
    activePois.length > 0 ? activePois : pois,
    matrix,
    pace,
  )

  const islands: SpatialIsland[] = parkedPois.map(p =>
    buildIslandDiagnostic(p, mainCore.length > 0 ? mainCore : activePois, matrix, pace, 'parked'),
  )
  const retainedOutlierIds = new Set<string>()

  // 4. 分日编排
  const dayBuckets: Array<{ pois: PoiItem[]; isExcursionDay: boolean }> = []
  const effectiveDays = Math.min(requestedDays, Math.max(1, activePois.length))

  if (req.preserveOrder && req.dayAssignments && Object.keys(req.dayAssignments).length > 0) {
    for (let d = 1; d <= effectiveDays; d++) {
      const list = activePois.filter(p => (req.dayAssignments?.[p.id] ?? 1) === d)
      if (list.length > 0) {
        dayBuckets.push({ pois: list, isExcursionDay: false })
      }
    }
    if (dayBuckets.length === 0 && activePois.length > 0) {
      dayBuckets.push({ pois: activePois, isExcursionDay: false })
    }
  } else if (effectiveDays === 1) {
    // 单日模式：所有活跃点保留在 Day 1，对非必去远郊点做非暴力诊断提示（不丢弃！）
    if (!req.preserveOrder) {
      for (const group of suburbanGroups) {
        for (const p of group) {
          if (!p.mustVisit) {
            retainedOutlierIds.add(p.id)
            islands.push(buildIslandDiagnostic(p, mainCore, matrix, pace, 'retained'))
          }
        }
      }
    }
    dayBuckets.push({ pois: activePois, isExcursionDay: false })
  } else {
    // 多日模式：仅将真正的远郊专线（距主城核心圈 >= 48 分钟，或单日拆 2 日时的远郊组）独立成「远郊专线日」
    // 近郊点（如成都大熊猫基地，距城北约 35~45 分钟）并入城市分日池，避免出现 1 站空闲日 + 10 站爆满日
    const scoredSuburban = suburbanGroups.map((group) => {
      let minToCore = Number.POSITIVE_INFINITY
      for (const p of group) {
        for (const c of mainCore) {
          minToCore = Math.min(minToCore, getLeg(matrix, p, c, pace).durationMin)
        }
      }
      return { group, minToCore }
    }).sort((a, b) => b.minToCore - a.minToCore)

    // 保留足够的主城天数，确保主城日均站点数不超过 6 站
    const minUrbanDaysNeeded = Math.max(1, Math.min(effectiveDays - 1, Math.ceil(mainCore.length / 6)))
    const maxExcursionDays = Math.max(0, effectiveDays - minUrbanDaysNeeded)

    const dedicatedExcursions: PoiItem[][] = []
    const mergeIntoUrban: PoiItem[] = []
    for (const item of scoredSuburban) {
      const isFarExcursion = item.minToCore >= 48 || (effectiveDays === 2 && item.minToCore >= 36)
      if (isFarExcursion && dedicatedExcursions.length < maxExcursionDays) {
        dedicatedExcursions.push(item.group)
      } else {
        mergeIntoUrban.push(...item.group)
      }
    }

    const urbanDayCount = Math.max(1, effectiveDays - dedicatedExcursions.length)
    const urbanPool = [...mainCore, ...mergeIntoUrban]
    const urbanBuckets = partitionUrbanPoisIntoDays(urbanPool, urbanDayCount, matrix, pace)

    for (const b of urbanBuckets) {
      if (b.length > 0) {
        dayBuckets.push({ pois: b, isExcursionDay: false })
      }
    }
    for (const exc of dedicatedExcursions) {
      if (exc.length > 0) {
        dayBuckets.push({ pois: exc, isExcursionDay: true })
      }
    }

    // 仅对因天数不足被迫合入主城日的极远郊（>=48m）非必去点给出非暴力诊断
    for (const p of mergeIntoUrban) {
      const minCore = Math.min(...mainCore.map(c => getLeg(matrix, p, c, pace).durationMin))
      if (!p.mustVisit && minCore >= 48) {
        retainedOutlierIds.add(p.id)
        islands.push(buildIslandDiagnostic(p, mainCore, matrix, pace, 'retained'))
      }
    }
  }

  // 5. 真实天气预报驱动自动排日（多日且有晴雨差异时，将室内占比高的桶优先匹配到雨天）
  let weatherAdjusted = false
  let weatherSummary: string | undefined
  const forecasts = req.weatherForecasts ?? []
  const dayWeatherNotes: Array<string | undefined> = new Array(dayBuckets.length).fill(undefined)

  if (!req.preserveOrder && dayBuckets.length > 1 && forecasts.length >= 2) {
    const relevantForecasts = dayBuckets.map((_, i) => forecasts[i])
    const rainySlots = relevantForecasts
      .map((f, i) => (f?.isRainy ? i : -1))
      .filter(i => i >= 0)
    const drySlots = relevantForecasts
      .map((f, i) => (f && !f.isRainy ? i : -1))
      .filter(i => i >= 0)

    if (rainySlots.length > 0 && drySlots.length > 0) {
      const scoredBuckets = dayBuckets.map((b, origIdx) => {
        const indoorRatio = b.pois.length > 0
          ? b.pois.filter(p => p.indoor).length / b.pois.length
          : 0
        return { bucket: b, origIdx, indoorRatio }
      })
      // 室内占比从高到低排，高室内占比优先分配给雨天，低室内占比（户外）分配给晴天
      const sortedByIndoor = [...scoredBuckets].sort((a, b) => b.indoorRatio - a.indoorRatio)
      const reassigned = new Array<{ pois: PoiItem[]; isExcursionDay: boolean }>(dayBuckets.length)
      const slotOrder = [
        ...rainySlots,
        ...drySlots,
        ...relevantForecasts.map((f, i) => (!f ? i : -1)).filter(i => i >= 0),
      ]
      let swapped = false
      for (let i = 0; i < slotOrder.length; i++) {
        const targetSlot = slotOrder[i]!
        const chosen = sortedByIndoor[i]!
        reassigned[targetSlot] = chosen.bucket
        if (chosen.origIdx !== targetSlot) swapped = true
        if (relevantForecasts[targetSlot]?.isRainy && chosen.indoorRatio >= 0.3) {
          dayWeatherNotes[targetSlot] = `预报${relevantForecasts[targetSlot]!.dayWeather} · 已优先匹配室内行程`
        }
      }
      if (swapped) {
        dayBuckets.splice(0, dayBuckets.length, ...reassigned)
        weatherAdjusted = true
        const rainyDaysLabel = rainySlots.map(i => `D${i + 1}`).join('、')
        weatherSummary = `检测到 ${rainyDaysLabel} 有降雨，已自动将室内占比更高的片区调配至雨天`
      }
    }
  }

  // 6. 逐天聚类 + 时间窗 2-opt 编译（叠加起终点硬锚点与黄金时段窗）
  const dayPlans: DayPlan[] = []
  const allClusters: MicroCluster[] = []
  const allNodes: TimelineNode[] = []
  let clusterColorOffset = 0

  for (let idx = 0; idx < dayBuckets.length; idx++) {
    const dayIndex = idx + 1
    const bucket = dayBuckets[idx]!
    const { clusters, poiClusterMap } = clusterPois(bucket.pois, matrix, pace, clusterColorOffset)
    clusterColorOffset += clusters.length

    const makeDayHotelAnchor = (hotel: PoiItem | undefined, role: 'start' | 'end', refDay: number): PoiItem | undefined => {
      if (!hotel) return undefined
      return {
        ...hotel,
        id: `hotel-${role}-d${refDay}-${hotel.id}`,
        isAnchor: role,
        anchorScope: 'daily',
        openTime: '00:00',
        closeTime: '23:59',
        durationMin: 15,
      }
    }

    const prevNightHotel = dayHotels[dayIndex - 1]
    const tonightHotel = dayHotels[dayIndex]

    // 起点优先级：首日显式交通起点（高铁/机场） > 昨晚入住酒店（自动衔接） > 首日入住酒店 > daily 起点锚点
    const dayFixedStart = (idx === 0 && startAnchor && startAnchor.anchorScope !== 'daily')
      ? startAnchor
      : prevNightHotel
        ? makeDayHotelAnchor(prevNightHotel, 'start', dayIndex - 1)
        : (idx === 0 && tonightHotel)
          ? makeDayHotelAnchor(tonightHotel, 'start', dayIndex)
          : (startAnchor && (startAnchor.anchorScope === 'daily' || idx === 0) ? startAnchor : undefined)

    // 终点优先级：末日显式返程终点（机场/高铁） > 今晚入住酒店 > 末日沿用昨晚酒店 > daily 终点锚点
    const dayFixedEnd = (idx === dayBuckets.length - 1 && endAnchor && endAnchor.anchorScope !== 'daily')
      ? endAnchor
      : tonightHotel
        ? makeDayHotelAnchor(tonightHotel, 'end', dayIndex)
        : (idx === dayBuckets.length - 1 && prevNightHotel)
          ? makeDayHotelAnchor(prevNightHotel, 'end', dayIndex - 1)
          : (endAnchor && (endAnchor.anchorScope === 'daily' || idx === dayBuckets.length - 1) ? endAnchor : undefined)

    const ordered = req.preserveOrder
      ? [
          ...(dayFixedStart ? [dayFixedStart] : []),
          ...bucket.pois.filter(p => p.id !== dayFixedStart?.id && p.id !== dayFixedEnd?.id),
          ...(dayFixedEnd ? [dayFixedEnd] : []),
        ]
      : optimizeOrder(
          bucket.pois,
          matrix,
          poiClusterMap,
          startMin,
          pace,
          req.durationOverrides,
          dayIndex,
          dayFixedStart,
          dayFixedEnd,
        )

    const sim = simulateTimeline(
      ordered,
      matrix,
      poiClusterMap,
      startMin,
      pace,
      req.durationOverrides,
      dayIndex,
      retainedOutlierIds,
    )

    const dayPlan: DayPlan = {
      dayIndex,
      title: buildDayTitle(dayIndex, bucket.pois, bucket.isExcursionDay),
      themeColor: DAY_COLORS[(dayIndex - 1) % DAY_COLORS.length]!,
      isExcursionDay: bucket.isExcursionDay,
      startTime,
      nodes: sim.nodes,
      clusters,
      metrics: sim.metrics,
      weather: forecasts[idx],
      weatherNote: dayWeatherNotes[idx],
    }

    dayPlans.push(dayPlan)
    allClusters.push(...clusters)
    allNodes.push(...sim.nodes)
  }

  const compiledMetrics = aggregateMetrics(dayPlans, islands.length)
  const savedTravelMin = Math.max(0, rawSim.metrics.totalTravelMin - compiledMetrics.totalTravelMin)
  const savedTransportCostYuan = Math.max(
    0,
    (rawSim.metrics.totalTransportCostYuan ?? 0) - (compiledMetrics.totalTransportCostYuan ?? 0),
  )
  const compileTimeMs = Number(Math.max(0.5, performance.now() - t0).toFixed(1))

  return {
    city: req.city,
    days: dayPlans.length,
    startTime,
    pace,
    transportStrategy,
    startAnchor,
    endAnchor,
    dayHotels: Object.keys(dayHotels).length > 0 ? dayHotels : undefined,
    weatherAdjusted,
    weatherSummary,
    rawOrderIds: pois.map(p => p.id),
    rawLegs,
    rawMetrics: rawSim.metrics,
    compiledMetrics,
    savedTravelMin,
    savedTransportCostYuan,
    clusters: allClusters,
    dayPlans,
    nodes: allNodes,
    islands,
    compileTimeMs,
    dataSource: 'local_model',
  }
}

/**
 * 物理世界突发动态重编译（热重编译）：
 * - 支持多日场景下仅重编译目标天（event.dayIndex），其余天数不受影响
 * - rain 场景下通过 batchSearchAroundPlanB 单连并发查找所有受影响露天点的顺路室内 Plan B
 */
export async function recompileItinerary(
  req: RecompileRequest,
  amapOptions?: AmapMcpOptions,
): Promise<RecompileResult> {
  const { compiled, event } = req
  const sourcePlans: DayPlan[] = compiled.dayPlans?.length
    ? compiled.dayPlans
    : [{
        dayIndex: 1,
        title: 'Day 1',
        themeColor: DAY_COLORS[0]!,
        isExcursionDay: false,
        startTime: compiled.startTime,
        nodes: compiled.nodes,
        clusters: compiled.clusters,
        metrics: compiled.compiledMetrics,
      }]

  // 定位受影响的 dayPlan
  let targetDayIdx = 0
  if (event.targetPoiId) {
    const foundDay = sourcePlans.findIndex(dp => dp.nodes.some(n => n.poi.id === event.targetPoiId))
    if (foundDay !== -1) targetDayIdx = foundDay
  } else if (typeof event.dayIndex === 'number' && event.dayIndex >= 1 && event.dayIndex <= sourcePlans.length) {
    targetDayIdx = event.dayIndex - 1
  }

  const targetPlan = sourcePlans[targetDayIdx]
  const existingNodes = targetPlan?.nodes ?? []
  if (!targetPlan || existingNodes.length === 0) {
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

  const usedIds = new Set<string>(compiled.nodes.map(n => n.poi.id))
  const affectedNodes: AffectedNodeRecord[] = []
  const insertedPlanBs: PoiItem[] = []
  const durationOverrides: Record<string, number> = {}
  for (const node of compiled.nodes) {
    durationOverrides[node.poi.id] = node.durationMin
  }

  const nextDayPois: PoiItem[] = []
  let summary = ''
  const dayPrefix = sourcePlans.length > 1 ? `Day ${targetPlan.dayIndex} ` : ''

  if (event.type === 'rain') {
    const outdoorAnchors = existingNodes
      .slice(activeIdx)
      .filter(n => !n.poi.indoor)
      .map(n => n.poi)

    const planBMap = await batchSearchAroundPlanB(
      outdoorAnchors,
      compiled.city,
      usedIds,
      true,
      amapOptions,
    )

    for (let i = 0; i < existingNodes.length; i++) {
      const node = existingNodes[i]!
      if (i < activeIdx || node.poi.indoor) {
        nextDayPois.push({ ...node.poi })
        continue
      }

      const planB = planBMap.get(node.poi.id)?.planB ?? null
      if (planB) {
        usedIds.add(planB.id)
        const distM = haversineMeters(node.poi.location, planB.location)
        const enrichedPlanB: PoiItem = {
          ...planB,
          isPlanB: true,
          replacesPoiId: node.poi.id,
          planBReason: `雨天室内替代 · 距「${node.poi.name}」仅 ${distM}m`,
        }
        nextDayPois.push(enrichedPlanB)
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
      ? `🌧️ ${dayPrefix}大雨热重编译完成：已置灰 ${affectedNodes.length} 个露天站点，顺路缝合 ${insertedPlanBs.length} 个室内 Plan B`
      : `🌧️ ${dayPrefix}剩余行程均为室内点位，无需调整动线`
  } else if (event.type === 'crowded') {
    let targetIdx = event.targetPoiId
      ? existingNodes.findIndex(n => n.poi.id === event.targetPoiId)
      : Math.min(existingNodes.length - 1, activeIdx + 1)
    if (targetIdx === -1) targetIdx = Math.min(existingNodes.length - 1, activeIdx)

    const targetNode = existingNodes[targetIdx]!
    const planBMap = await batchSearchAroundPlanB(
      [targetNode.poi],
      compiled.city,
      usedIds,
      false,
      amapOptions,
    )
    const planB = planBMap.get(targetNode.poi.id)?.planB ?? null

    for (let i = 0; i < existingNodes.length; i++) {
      const node = existingNodes[i]!
      if (i !== targetIdx) {
        nextDayPois.push({ ...node.poi })
        continue
      }

      if (planB) {
        usedIds.add(planB.id)
        const distM = haversineMeters(node.poi.location, planB.location)
        const enrichedPlanB: PoiItem = {
          ...planB,
          isPlanB: true,
          replacesPoiId: node.poi.id,
          planBReason: `错峰免排队替代 · 距「${node.poi.name}」约 ${distM}m`,
        }
        nextDayPois.push(enrichedPlanB)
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

    summary = insertedPlanBs.length > 0
      ? `🔥 ${dayPrefix}「${targetNode.poi.name}」实时爆满：已自动切换为顺路错峰 Plan B「${insertedPlanBs[0]!.name}」`
      : `🔥 ${dayPrefix}「${targetNode.poi.name}」实时爆满：已跳过该站并压缩后续动线`
  } else {
    // delay：这一站多逛了 N 分钟，级联重算并处理后续闭馆冲突
    const delayMin = Math.max(15, event.delayMin ?? 60)
    let targetIdx = event.targetPoiId
      ? existingNodes.findIndex(n => n.poi.id === event.targetPoiId)
      : activeIdx
    if (targetIdx === -1) targetIdx = activeIdx

    const targetNode = existingNodes[targetIdx]!
    durationOverrides[targetNode.poi.id] = targetNode.durationMin + delayMin

    const probeCompiled = compileItinerary({
      city: compiled.city,
      days: 1,
      pois: existingNodes.map(n => n.poi),
      startTime: targetPlan.startTime,
      pace: compiled.pace,
      preserveOrder: true,
      durationOverrides,
    })

    const conflictAnchors = probeCompiled.nodes
      .filter((n, idx) => idx > targetIdx && n.closedConflict)
      .map(n => n.poi)
    const planBMap = await batchSearchAroundPlanB(
      conflictAnchors,
      compiled.city,
      usedIds,
      false,
      amapOptions,
    )

    for (let i = 0; i < probeCompiled.nodes.length; i++) {
      const node = probeCompiled.nodes[i]!
      if (i <= targetIdx || !node.closedConflict) {
        nextDayPois.push({ ...node.poi })
        continue
      }

      const planB = planBMap.get(node.poi.id)?.planB ?? null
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
        nextDayPois.push(enrichedPlanB)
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
      ? `⏳ ${dayPrefix}「${targetNode.poi.name}」多逛 ${delayMin} 分钟：检测到 ${affectedNodes.length} 站将闭馆，已动态重排${insertedPlanBs.length > 0 ? `并缝合 ${insertedPlanBs.length} 个晚间替代点` : ''}`
      : `⏳ ${dayPrefix}「${targetNode.poi.name}」多逛 ${delayMin} 分钟：后续站点均在营业时间窗内，已自动顺延时间轴`
  }

  // 重新编译所有天（仅替换 targetDayIdx 的站点列表，其余天原样保留）
  const combinedPois: PoiItem[] = []
  const dayAssignments: Record<string, number> = {}

  sourcePlans.forEach((plan, idx) => {
    const dayPois = idx === targetDayIdx ? nextDayPois : plan.nodes.map(n => n.poi)
    for (const p of dayPois) {
      combinedPois.push(p)
      dayAssignments[p.id] = plan.dayIndex
    }
  })

  const recompiled = compileItinerary({
    city: compiled.city,
    days: sourcePlans.length,
    pois: combinedPois,
    startTime: compiled.startTime,
    pace: compiled.pace,
    preserveOrder: true,
    durationOverrides,
    dayAssignments,
  })

  // 保留原始蜘蛛网基线、远郊专题标记与孤岛诊断状态
  recompiled.rawOrderIds = compiled.rawOrderIds
  recompiled.rawLegs = compiled.rawLegs
  recompiled.rawMetrics = compiled.rawMetrics
  recompiled.islands = compiled.islands
  recompiled.dayPlans.forEach((dp, i) => {
    if (sourcePlans[i]) {
      dp.isExcursionDay = sourcePlans[i]!.isExcursionDay
      dp.title = sourcePlans[i]!.title
    }
  })
  recompiled.compiledMetrics.islandCount = compiled.islands.length
  recompiled.savedTravelMin = Math.max(
    0,
    compiled.rawMetrics.totalTravelMin - recompiled.compiledMetrics.totalTravelMin,
  )
  recompiled.savedTransportCostYuan = Math.max(
    0,
    (compiled.rawMetrics.totalTransportCostYuan ?? 0) - (recompiled.compiledMetrics.totalTransportCostYuan ?? 0),
  )

  return {
    compiled: recompiled,
    event,
    summary,
    affectedNodes,
    insertedPlanBs,
  }
}
