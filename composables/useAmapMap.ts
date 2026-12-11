import type * as LeafletNS from 'leaflet'
import type {
  AffectedNodeRecord,
  CompileResult,
  GeoPoint,
  HotelHubRecommendation,
  PoiItem,
  SeverityLevel,
  TransportMode,
} from '~/shared/types/itinerary'

export interface MapRenderPayload {
  compiled: CompileResult | null
  rawPois: PoiItem[]
  compareMode: 'spiderweb' | 'compiled'
  activeDayIndex: number
  activeNodeIndex: number
  affectedNodes: AffectedNodeRecord[]
  streamingPois?: PoiItem[]
  hotelHub?: HotelHubRecommendation | null
  showHotelHub?: boolean
}

const SEVERITY_COLORS: Record<SeverityLevel, string> = {
  smooth: '#059669',
  moderate: '#D97706',
  congested: '#DC2626',
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function buildMarkerHtml(options: {
  label: string
  name: string
  color: string
  active?: boolean
  isPlanB?: boolean
  conflict?: boolean
  dimmed?: boolean
  island?: boolean
  outlierWarn?: boolean
  mustVisit?: boolean
  hideLabel?: boolean
  hoverOnlyLabel?: boolean
  streaming?: boolean
  photoUrl?: string
  rating?: string
}) {
  const {
    label,
    name,
    color,
    active,
    isPlanB,
    conflict,
    dimmed,
    island,
    outlierWarn,
    mustVisit,
    hideLabel,
    hoverOnlyLabel,
    streaming,
    photoUrl,
    rating,
  } = options

  const ringClass = conflict
    ? 'stc-marker-pulse-red'
    : active || streaming
      ? 'stc-marker-active'
      : ''
  const opacity = dimmed ? 'opacity:0.46;' : ''
  const bg = conflict
    ? '#DC2626'
    : island
      ? '#71717A'
      : isPlanB
        ? '#7C3AED'
        : color

  const badge = isPlanB
    ? '<span style="margin-left:5px;padding:1px 5px;border-radius:999px;background:#7C3AED;color:#fff;font-size:9px;font-weight:700;">Plan B</span>'
    : island
      ? '<span style="margin-left:5px;padding:1px 5px;border-radius:999px;background:#71717A;color:#fff;font-size:9px;font-weight:600;">备选</span>'
      : conflict
        ? '<span style="margin-left:5px;padding:1px 5px;border-radius:999px;background:#DC2626;color:#fff;font-size:9px;font-weight:700;">闭馆</span>'
        : outlierWarn
          ? '<span style="margin-left:5px;padding:1px 5px;border-radius:999px;background:#FEF3C7;border:1px solid #F59E0B;color:#92400E;font-size:9px;font-weight:700;">远郊</span>'
          : mustVisit
            ? '<span style="margin-left:5px;padding:1px 5px;border-radius:999px;background:#EFF6FF;border:1px solid #93C5FD;color:#1D4ED8;font-size:9px;font-weight:700;">必去</span>'
            : dimmed
              ? '<span style="margin-left:5px;padding:1px 5px;border-radius:999px;background:#E4E4E7;color:#52525B;font-size:9px;">已换</span>'
              : ''

  const labelVisibilityClass = hoverOnlyLabel && !active ? 'stc-marker-label-hover' : ''
  const thumbSize = active ? 26 : 20
  const thumbHtml = photoUrl && !dimmed
    ? `<img src="${escapeHtml(photoUrl)}" referrerpolicy="no-referrer" alt="" onerror="this.style.display='none'" style="width:${thumbSize}px;height:${thumbSize}px;border-radius:6px;object-fit:cover;flex-shrink:0;border:1px solid rgba(24,24,27,0.08);" />`
    : ''
  const ratingHtml = active && rating && !dimmed
    ? `<span style="margin-left:4px;color:#D97706;font-size:10px;font-weight:700;">★${escapeHtml(rating)}</span>`
    : ''
  const chipPad = photoUrl && !dimmed ? '3px 9px 3px 4px' : '4px 9px'
  const labelChip = hideLabel
    ? ''
    : `<div class="${labelVisibilityClass}" style="display:flex;align-items:center;gap:6px;padding:${chipPad};border-radius:999px;background:rgba(255,255,255,0.97);border:1px solid ${active || streaming ? color : 'rgba(24,24,27,0.12)'};color:${dimmed ? '#71717A' : '#18181B'};font-size:11px;font-weight:600;box-shadow:0 4px 14px -2px rgba(15,23,42,0.16);${dimmed && !island ? 'text-decoration:line-through;' : ''}">${thumbHtml}<span>${escapeHtml(name)}</span>${ratingHtml}${badge}</div>`

  const fontSize = label.length > 2 ? '10px' : '11px'
  const pillWidth = label.length > 2 ? '34px' : '28px'
  const shadow = active
    ? `0 0 0 4px ${bg}2e, 0 4px 12px rgba(15,23,42,0.28)`
    : '0 3px 10px rgba(15,23,42,0.22)'

  return `
    <div class="stc-marker-wrap ${ringClass}" style="display:flex;align-items:center;gap:6px;transform:translate(-15px,-15px);white-space:nowrap;${opacity}">
      <div style="min-width:${pillWidth};height:28px;padding:0 5px;border-radius:999px;background:${bg};border:2.5px solid #ffffff;box-shadow:${shadow};display:flex;align-items:center;justify-content:center;color:#ffffff;font-weight:700;font-size:${fontSize};flex-shrink:0;letter-spacing:-0.01em;">
        ${escapeHtml(label)}
      </div>
      ${labelChip}
    </div>
  `
}

function buildLegBadgeHtml(text: string, color: string) {
  return `
    <div style="transform:translate(-50%,-50%);padding:2px 7px;border-radius:999px;background:rgba(255,255,255,0.95);border:1px solid ${color}55;color:${color};font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 2px 8px rgba(15,23,42,0.12);">
      ${escapeHtml(text)}
    </div>
  `
}

function buildHotelHubBadgeHtml(hub: HotelHubRecommendation) {
  return `
    <div style="transform:translate(-50%,-50%);display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border-radius:999px;background:rgba(67,56,202,0.94);color:#ffffff;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 6px 18px rgba(67,56,202,0.34);border:1.5px solid rgba(255,255,255,0.85);">
      <span>🏨</span>
      <span>住店热区 · ${escapeHtml(hub.district)}</span>
      <span style="padding:1px 6px;border-radius:999px;background:rgba(255,255,255,0.2);font-size:10px;font-weight:600;">日均省${hub.estimatedDailySavedMin}m</span>
    </div>
  `
}

/** 构造平滑微弧线（真实道路折线返回前或无 Key 时的优雅过渡路径，避免僵硬直线） */
function buildSmoothArc(from: GeoPoint, to: GeoPoint): [number, number][] {
  const dx = to.lng - from.lng
  const dy = to.lat - from.lat
  const dist = Math.hypot(dx, dy)
  if (dist < 0.002) {
    return [[from.lng, from.lat], [to.lng, to.lat]]
  }
  const midLng = (from.lng + to.lng) / 2 - dy * 0.08
  const midLat = (from.lat + to.lat) / 2 + dx * 0.08
  const pts: [number, number][] = []
  const steps = 14
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const inv = 1 - t
    const lng = inv * inv * from.lng + 2 * inv * t * midLng + t * t * to.lng
    const lat = inv * inv * from.lat + 2 * inv * t * midLat + t * t * to.lat
    pts.push([lng, lat])
  }
  return pts
}

function segKey(from: GeoPoint, to: GeoPoint, mode: TransportMode): string {
  return `${mode}:${from.lng.toFixed(4)},${from.lat.toFixed(4)}->${to.lng.toFixed(4)},${to.lat.toFixed(4)}`
}

const MODE_LABELS: Record<string, string> = {
  walk: '步行',
  transit: '地铁',
  drive: '打车',
}

export function useAmapMap(
  containerRef: Ref<HTMLElement | null>,
  onSelectNode?: (index: number, dayIndex?: number) => void,
  options?: {
    compact?: boolean
    onHydrateTaxiCosts?: (costsByEdgeId: Record<string, number>) => void
  },
) {
  const config = useRuntimeConfig()
  const engineMode = ref<'amap' | 'leaflet'>('leaflet')
  const mapReady = ref(false)

  let L: typeof LeafletNS | null = null
  let leafletMap: LeafletNS.Map | null = null
  let leafletLayerGroup: LeafletNS.LayerGroup | null = null

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let AMapNS: any = null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let amapInstance: any = null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let amapOverlays: any[] = []

  // 客户端真实道路折线与高德打车费缓存（异步拉取高德道路轨迹，0ms 阻塞编译）
  const roadPathCache = new Map<string, [number, number][]>()
  const taxiCostCache = new Map<string, number>()
  const pendingSegKeys = new Set<string>()
  let lastPayload: MapRenderPayload | null = null
  let lastFitSignature = ''

  async function initMap() {
    if (!import.meta.client || !containerRef.value) return

    const jsKey = config.public.amapJsKey as string
    const securityCode = config.public.amapSecurityCode as string

    if (jsKey) {
      try {
        if (securityCode) {
          ;(window as unknown as Record<string, unknown>)._AMapSecurityConfig = {
            securityJsCode: securityCode,
          }
        }
        const AMapLoader = (await import('@amap/amap-jsapi-loader')).default
        AMapNS = await AMapLoader.load({
          key: jsKey,
          version: '2.0',
          plugins: ['AMap.Scale'],
        })
        amapInstance = new AMapNS.Map(containerRef.value, {
          zoom: 5,
          center: [108.9402, 34.3416],
          mapStyle: 'amap://styles/whitesmoke',
          viewMode: '2D',
        })
        engineMode.value = 'amap'
        mapReady.value = true
        return
      } catch {
        // 加载真实高德 JS API 失败时自动回退浅色杂志风 Leaflet 降级模式
      }
    }

    L = await import('leaflet')
    leafletMap = L.map(containerRef.value, {
      center: [34.3416, 108.9402],
      zoom: 5,
      zoomControl: false,
      attributionControl: false,
    })

    L.tileLayer(
      'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=2&style=8&x={x}&y={y}&z={z}',
      {
        subdomains: ['1', '2', '3', '4'],
        maxZoom: 18,
        minZoom: 4,
        className: 'amap-editorial-tiles',
      },
    ).addTo(leafletMap)

    leafletLayerGroup = L.layerGroup().addTo(leafletMap)
    engineMode.value = 'leaflet'
    mapReady.value = true
  }

  /** 异步请求当前展示路段的真实高德道路折线，返回后无缝贴路重绘 */
  async function hydrateRoadGeometries(payload: MapRenderPayload) {
    if (!payload.compiled || payload.compareMode !== 'compiled') return
    const isOverview = payload.compiled.days > 1 && payload.activeDayIndex === 0
    const targetPlans = isOverview
      ? payload.compiled.dayPlans
      : payload.compiled.dayPlans.filter(dp => dp.dayIndex === (payload.activeDayIndex || 1))

    const missing: Array<{ key: string; edgeId: string; from: GeoPoint; to: GeoPoint; mode: TransportMode }> = []
    const cachedEdgeCosts: Record<string, number> = {}
    for (const plan of targetPlans) {
      for (let i = 0; i < plan.nodes.length - 1; i++) {
        const curr = plan.nodes[i]!
        const next = plan.nodes[i + 1]!
        const mode: TransportMode = curr.legToNext?.mode ?? 'drive'
        const key = segKey(curr.poi.location, next.poi.location, mode)
        const edgeId = `${curr.poi.id}->${next.poi.id}`
        const cachedCost = taxiCostCache.get(key)
        if (typeof cachedCost === 'number' && curr.legToNext && curr.legToNext.costSource !== 'amap') {
          cachedEdgeCosts[edgeId] = cachedCost
        }
        if (!roadPathCache.has(key) && !pendingSegKeys.has(key)) {
          pendingSegKeys.add(key)
          missing.push({ key, edgeId, from: curr.poi.location, to: next.poi.location, mode })
        }
      }
    }

    if (Object.keys(cachedEdgeCosts).length > 0) {
      options?.onHydrateTaxiCosts?.(cachedEdgeCosts)
    }

    if (missing.length === 0) return

    try {
      const res = await $fetch<{
        paths: Record<string, [number, number][]>
        taxiCosts?: Record<string, number>
      }>('/api/route-geometry', {
        method: 'POST',
        body: { segments: missing.map(({ key, from, to, mode }) => ({ key, from, to, mode })) },
      })
      let updated = false
      for (const [k, path] of Object.entries(res.paths || {})) {
        if (Array.isArray(path) && path.length >= 2) {
          roadPathCache.set(k, path)
          updated = true
        }
      }
      const hydratedCosts: Record<string, number> = {}
      for (const m of missing) {
        const cost = res.taxiCosts?.[m.key]
        if (typeof cost === 'number' && cost > 0) {
          taxiCostCache.set(m.key, cost)
          hydratedCosts[m.edgeId] = cost
        }
      }
      if (Object.keys(hydratedCosts).length > 0) {
        options?.onHydrateTaxiCosts?.(hydratedCosts)
      }
      if (updated && lastPayload && mapReady.value) {
        drawCurrent(lastPayload)
      }
    } catch {
      // 静默保留平滑微弧线
    } finally {
      for (const m of missing) {
        pendingSegKeys.delete(m.key)
      }
    }
  }

  function drawCurrent(payload: MapRenderPayload) {
    if (!mapReady.value) return
    if (engineMode.value === 'amap' && amapInstance && AMapNS) {
      renderOnAmap(payload)
    } else if (leafletMap && leafletLayerGroup && L) {
      renderOnLeaflet(payload)
    }
  }

  function renderMap(payload: MapRenderPayload) {
    lastPayload = payload
    drawCurrent(payload)
    void hydrateRoadGeometries(payload)
  }

  function focusOnPoint(point: GeoPoint, zoom = 13.5) {
    if (!mapReady.value) return
    if (engineMode.value === 'amap' && amapInstance) {
      amapInstance.setZoomAndCenter(zoom, [point.lng, point.lat], false, 450)
    } else if (leafletMap) {
      leafletMap.flyTo([point.lat, point.lng], zoom, {
        duration: 0.45,
      })
    }
  }

  function focusOnPoi(poi: PoiItem) {
    focusOnPoint(poi.location, 14)
  }

  function getLegPathLngLat(from: GeoPoint, to: GeoPoint, mode: TransportMode): [number, number][] {
    const key = segKey(from, to, mode)
    return roadPathCache.get(key) ?? buildSmoothArc(from, to)
  }

  function getPathMidpointLngLat(path: [number, number][]): [number, number] {
    return path[Math.floor(path.length / 2)] ?? path[0]!
  }

  function renderOnLeaflet(payload: MapRenderPayload) {
    if (!L || !leafletMap || !leafletLayerGroup) return
    leafletLayerGroup.clearLayers()

    const { compiled, rawPois, compareMode, activeDayIndex, activeNodeIndex, affectedNodes, streamingPois, hotelHub, showHotelHub } = payload
    const boundsCoords: [number, number][] = []

    // 0. 流式编译实时落点
    if (streamingPois && streamingPois.length > 0) {
      const coords: [number, number][] = streamingPois.map(p => [p.location.lat, p.location.lng])
      coords.forEach(c => boundsCoords.push(c))

      if (coords.length >= 2) {
        L.polyline(coords, {
          color: '#2563EB',
          weight: 2.5,
          opacity: 0.5,
          dashArray: '6 8',
          className: 'stc-spiderweb-line',
        }).addTo(leafletLayerGroup)
      }

      streamingPois.forEach((poi, idx) => {
        const icon = L!.divIcon({
          className: 'stc-leaflet-div-icon',
          html: buildMarkerHtml({
            label: String(idx + 1),
            name: poi.name,
            color: '#2563EB',
            streaming: true,
            mustVisit: poi.mustVisit,
          }),
          iconSize: [0, 0],
        })
        L!.marker([poi.location.lat, poi.location.lng], { icon, zIndexOffset: 200 }).addTo(leafletLayerGroup!)
      })

      const sig = `stream:${streamingPois.map(p => p.id).join(',')}`
      if (boundsCoords.length > 0 && sig !== lastFitSignature) {
        lastFitSignature = sig
        leafletMap.fitBounds(
          L.latLngBounds(boundsCoords),
          options?.compact
            ? { padding: [28, 28], maxZoom: 13 }
            : { paddingTopLeft: [390, 90], paddingBottomRight: [80, 220], maxZoom: 13 },
        )
      }
      return
    }

    if (compareMode === 'spiderweb') {
      const coords: [number, number][] = rawPois.map(p => [p.location.lat, p.location.lng])
      coords.forEach(c => boundsCoords.push(c))

      if (coords.length >= 2) {
        L.polyline(coords, {
          color: '#DC2626',
          weight: 2.5,
          opacity: 0.78,
          dashArray: '7 7',
          className: 'stc-spiderweb-line',
        }).addTo(leafletLayerGroup)
      }

      rawPois.forEach((poi, idx) => {
        const icon = L!.divIcon({
          className: 'stc-leaflet-div-icon',
          html: buildMarkerHtml({
            label: String(idx + 1),
            name: poi.name,
            color: '#DC2626',
            hideLabel: Boolean(options?.compact),
            hoverOnlyLabel: rawPois.length > 6 && idx !== 0 && idx !== rawPois.length - 1,
          }),
          iconSize: [0, 0],
        })
        L!.marker([poi.location.lat, poi.location.lng], { icon }).addTo(leafletLayerGroup!)
      })
    } else if (compiled) {
      const isMultiDay = compiled.days > 1
      const isOverview = isMultiDay && activeDayIndex === 0
      const targetPlans = isOverview
        ? compiled.dayPlans
        : compiled.dayPlans.filter(dp => dp.dayIndex === (activeDayIndex || 1))
      const totalRenderedStops = targetPlans.reduce((s, p) => s + p.nodes.length, 0)

      // 1. 淡化其他天参考点
      if (isMultiDay && !isOverview) {
        for (const otherPlan of compiled.dayPlans) {
          if (otherPlan.dayIndex === activeDayIndex) continue
          otherPlan.nodes.forEach((node, idx) => {
            const icon = L!.divIcon({
              className: 'stc-leaflet-div-icon',
              html: buildMarkerHtml({
                label: `D${otherPlan.dayIndex}`,
                name: node.poi.name,
                color: otherPlan.themeColor,
                dimmed: true,
                hoverOnlyLabel: true,
                hideLabel: Boolean(options?.compact),
              }),
              iconSize: [0, 0],
            })
            const marker = L!.marker([node.poi.location.lat, node.poi.location.lng], {
              icon,
              zIndexOffset: -40,
            }).addTo(leafletLayerGroup!)
            marker.on('click', () => onSelectNode?.(idx, otherPlan.dayIndex))
          })
        }
      }

      // 2. 柔和微商圈范围光晕
      for (const plan of targetPlans) {
        for (const cluster of plan.clusters) {
          const clusterPois = plan.nodes.filter(n => n.clusterId === cluster.id).map(n => n.poi)
          if (clusterPois.length > 1) {
            const ringColor = isOverview ? plan.themeColor : cluster.color
            L.circle([cluster.center.lat, cluster.center.lng], {
              radius: Math.max(1100, clusterPois.length * 600),
              color: ringColor,
              weight: 1,
              opacity: 0.25,
              fillColor: ringColor,
              fillOpacity: 0.06,
              dashArray: '4 6',
            }).addTo(leafletLayerGroup)
          }
        }
      }

      // 3. 暂存备选池站点
      const parkedIslands = compiled.islands.filter(i => i.status === 'parked')
      for (const island of parkedIslands) {
        const p = island.poi
        const icon = L.divIcon({
          className: 'stc-leaflet-div-icon',
          html: buildMarkerHtml({
            label: '备',
            name: p.name,
            color: '#71717A',
            island: true,
            dimmed: true,
            hideLabel: Boolean(options?.compact),
          }),
          iconSize: [0, 0],
        })
        L.marker([p.location.lat, p.location.lng], { icon, zIndexOffset: -20 }).addTo(leafletLayerGroup)
      }

      // 4. 突发置灰节点
      for (const affected of affectedNodes) {
        const p = affected.poi
        const icon = L.divIcon({
          className: 'stc-leaflet-div-icon',
          html: buildMarkerHtml({
            label: '×',
            name: p.name,
            color: '#71717A',
            dimmed: true,
            hideLabel: Boolean(options?.compact),
          }),
          iconSize: [0, 0],
        })
        L.marker([p.location.lat, p.location.lng], { icon, zIndexOffset: -50 }).addTo(leafletLayerGroup)
      }

      // 5. 真实贴路路线（带白色描边外框，Apple Maps 层次感）+ 耗时胶囊 + 精简站点
      for (const plan of targetPlans) {
        for (let i = 0; i < plan.nodes.length - 1; i++) {
          const curr = plan.nodes[i]!
          const next = plan.nodes[i + 1]!
          const leg = curr.legToNext
          const mode: TransportMode = leg?.mode ?? 'drive'
          const color = isOverview
            ? plan.themeColor
            : (leg ? SEVERITY_COLORS[leg.severity] : plan.themeColor)

          const pathLngLat = getLegPathLngLat(curr.poi.location, next.poi.location, mode)
          const pathLatLng: [number, number][] = pathLngLat.map(([lng, lat]) => [lat, lng])

          // 白色外描边（让彩色路线在浅色地图上极度锐利通透）
          L.polyline(pathLatLng, {
            color: '#ffffff',
            weight: leg?.severity === 'congested' ? 8 : 7,
            opacity: 0.92,
            lineCap: 'round',
            lineJoin: 'round',
          }).addTo(leafletLayerGroup)

          L.polyline(pathLatLng, {
            color,
            weight: leg?.severity === 'congested' ? 4.5 : 4,
            opacity: 0.94,
            lineCap: 'round',
            lineJoin: 'round',
          }).addTo(leafletLayerGroup)

          if (leg && leg.distanceMeters >= 650 && !options?.compact && !isOverview) {
            const [midLng, midLat] = getPathMidpointLngLat(pathLngLat)
            const costSuffix = leg.costYuan && leg.costYuan > 0 ? ` · ¥${leg.costYuan}` : ''
            const badgeIcon = L.divIcon({
              className: 'stc-leaflet-div-icon',
              html: buildLegBadgeHtml(`${leg.durationMin}m ${MODE_LABELS[leg.mode] || ''}${costSuffix}`, color),
              iconSize: [0, 0],
            })
            L.marker([midLat, midLng], { icon: badgeIcon, interactive: false }).addTo(leafletLayerGroup)
          }
        }

        const firstNode = plan.nodes[0]
        const lastNode = plan.nodes[plan.nodes.length - 1]
        const hasMergedHotelAnchor = Boolean(
          firstNode && lastNode && firstNode !== lastNode
          && firstNode.poi.isAnchor === 'start'
          && lastNode.poi.isAnchor === 'end'
          && Math.abs(firstNode.poi.location.lng - lastNode.poi.location.lng) < 1e-5
          && Math.abs(firstNode.poi.location.lat - lastNode.poi.location.lat) < 1e-5,
        )

        plan.nodes.forEach((node, idx) => {
          boundsCoords.push([node.poi.location.lat, node.poi.location.lng])
          if (hasMergedHotelAnchor && idx === plan.nodes.length - 1) {
            return
          }
          const isMergedHotel = hasMergedHotelAnchor && idx === 0
          const isCurrentActive = (!isOverview && idx === activeNodeIndex)
            || (isOverview && plan.dayIndex === 1 && idx === activeNodeIndex)
          const markerColor = isMergedHotel
            ? '#4338CA'
            : node.poi.isAnchor
              ? '#0F172A'
              : (isMultiDay ? plan.themeColor : node.clusterColor)
          const label = isMergedHotel
            ? '🏨'
            : node.poi.isAnchor === 'start'
              ? '起'
              : node.poi.isAnchor === 'end'
                ? '终'
                : (isOverview ? `D${plan.dayIndex}-${idx + 1}` : String(idx + 1))
          const displayName = isMergedHotel ? `${node.poi.name} · 住店起终点` : node.poi.name

          // 智能减负：点数较多时非重点站点悬停展开气泡，消除市区标签打架
          const shouldHoverOnly = totalRenderedStops > 6
            && !isCurrentActive
            && !isMergedHotel
            && !node.poi.isPlanB
            && !node.closedConflict
            && !node.isOutlierWarning
            && idx !== 0

          const icon = L!.divIcon({
            className: 'stc-leaflet-div-icon',
            html: buildMarkerHtml({
              label,
              name: displayName,
              color: markerColor,
              active: isCurrentActive || isMergedHotel,
              isPlanB: node.poi.isPlanB,
              conflict: node.closedConflict,
              outlierWarn: node.isOutlierWarning,
              mustVisit: node.poi.mustVisit,
              hideLabel: Boolean(options?.compact && !isCurrentActive),
              hoverOnlyLabel: shouldHoverOnly,
              photoUrl: !options?.compact ? node.poi.photos?.[0] : undefined,
              rating: node.poi.rating,
            }),
            iconSize: [0, 0],
          })
          const marker = L!.marker([node.poi.location.lat, node.poi.location.lng], {
            icon,
            zIndexOffset: isCurrentActive ? 350 : isMergedHotel ? 320 : 100 + plan.dayIndex * 10,
          }).addTo(leafletLayerGroup!)
          marker.on('click', () => onSelectNode?.(idx, plan.dayIndex))
        })
      }

      if (showHotelHub && hotelHub && !options?.compact) {
        L.circle([hotelHub.center.lat, hotelHub.center.lng], {
          radius: hotelHub.radiusMeters,
          color: '#7C3AED',
          weight: 3,
          opacity: 0.9,
          dashArray: '8 6',
          fillColor: '#8B5CF6',
          fillOpacity: 0.22,
        }).addTo(leafletLayerGroup)

        const hubIcon = L.divIcon({
          className: 'stc-leaflet-div-icon',
          html: buildHotelHubBadgeHtml(hotelHub),
          iconSize: [0, 0],
        })
        L.marker([hotelHub.center.lat, hotelHub.center.lng], {
          icon: hubIcon,
          interactive: false,
          zIndexOffset: 280,
        }).addTo(leafletLayerGroup)
      }
    }

    const sig = `${compiled?.city ?? ''}:${compiled?.days ?? 1}:${activeDayIndex}:${compareMode}:${compiled?.nodes.map(n => n.poi.id).join(',') ?? ''}`
    if (boundsCoords.length > 0 && sig !== lastFitSignature) {
      lastFitSignature = sig
      const bounds = L.latLngBounds(boundsCoords)
      leafletMap.fitBounds(
        bounds,
        options?.compact
          ? { padding: [28, 28], maxZoom: 14 }
          : { paddingTopLeft: [390, 96], paddingBottomRight: [140, 235], maxZoom: 14 },
      )
    }
  }

  function renderOnAmap(payload: MapRenderPayload) {
    if (!amapInstance || !AMapNS) return
    if (amapOverlays.length > 0) {
      amapInstance.remove(amapOverlays)
      amapOverlays = []
    }

    const { compiled, rawPois, compareMode, activeDayIndex, activeNodeIndex, affectedNodes, streamingPois, hotelHub, showHotelHub } = payload
    const addOverlay = (ov: unknown) => {
      amapOverlays.push(ov)
      amapInstance.add(ov)
    }

    // 0. 流式编译实时落点
    if (streamingPois && streamingPois.length > 0) {
      const path = streamingPois.map(p => [p.location.lng, p.location.lat])
      if (path.length >= 2) {
        addOverlay(new AMapNS.Polyline({
          path,
          strokeColor: '#2563EB',
          strokeWeight: 2.5,
          strokeOpacity: 0.55,
          strokeStyle: 'dashed',
        }))
      }
      streamingPois.forEach((poi, idx) => {
        addOverlay(new AMapNS.Marker({
          position: [poi.location.lng, poi.location.lat],
          content: buildMarkerHtml({
            label: String(idx + 1),
            name: poi.name,
            color: '#2563EB',
            streaming: true,
            mustVisit: poi.mustVisit,
          }),
          offset: new AMapNS.Pixel(0, 0),
          zIndex: 200,
        }))
      })
      const sig = `stream:${streamingPois.map(p => p.id).join(',')}`
      if (amapOverlays.length > 0 && sig !== lastFitSignature) {
        lastFitSignature = sig
        amapInstance.setFitView(
          amapOverlays,
          false,
          options?.compact ? [28, 28, 28, 28] : [90, 220, 390, 80],
          13,
        )
      }
      return
    }

    if (compareMode === 'spiderweb') {
      const path = rawPois.map(p => [p.location.lng, p.location.lat])
      if (path.length >= 2) {
        addOverlay(new AMapNS.Polyline({
          path,
          strokeColor: '#DC2626',
          strokeWeight: 2.5,
          strokeOpacity: 0.8,
          strokeStyle: 'dashed',
        }))
      }
      rawPois.forEach((poi, idx) => {
        addOverlay(new AMapNS.Marker({
          position: [poi.location.lng, poi.location.lat],
          content: buildMarkerHtml({
            label: String(idx + 1),
            name: poi.name,
            color: '#DC2626',
            hideLabel: Boolean(options?.compact),
            hoverOnlyLabel: rawPois.length > 6 && idx !== 0 && idx !== rawPois.length - 1,
          }),
          offset: new AMapNS.Pixel(0, 0),
        }))
      })
    } else if (compiled) {
      const isMultiDay = compiled.days > 1
      const isOverview = isMultiDay && activeDayIndex === 0
      const targetPlans = isOverview
        ? compiled.dayPlans
        : compiled.dayPlans.filter(dp => dp.dayIndex === (activeDayIndex || 1))
      const totalRenderedStops = targetPlans.reduce((s, p) => s + p.nodes.length, 0)
      const fitOverlays: unknown[] = []

      // 微商圈柔和光晕
      for (const plan of targetPlans) {
        for (const cluster of plan.clusters) {
          const clusterPois = plan.nodes.filter(n => n.clusterId === cluster.id).map(n => n.poi)
          if (clusterPois.length > 1) {
            const ringColor = isOverview ? plan.themeColor : cluster.color
            addOverlay(new AMapNS.Circle({
              center: [cluster.center.lng, cluster.center.lat],
              radius: Math.max(1100, clusterPois.length * 600),
              strokeColor: ringColor,
              strokeWeight: 1,
              strokeOpacity: 0.25,
              strokeStyle: 'dashed',
              fillColor: ringColor,
              fillOpacity: 0.06,
            }))
          }
        }
      }

      // 暂存备选池站点
      const parkedIslands = compiled.islands.filter(i => i.status === 'parked')
      for (const island of parkedIslands) {
        addOverlay(new AMapNS.Marker({
          position: [island.poi.location.lng, island.poi.location.lat],
          content: buildMarkerHtml({
            label: '备',
            name: island.poi.name,
            color: '#71717A',
            island: true,
            dimmed: true,
            hideLabel: Boolean(options?.compact),
          }),
          offset: new AMapNS.Pixel(0, 0),
          zIndex: 40,
        }))
      }

      // 突发置灰节点
      for (const affected of affectedNodes) {
        addOverlay(new AMapNS.Marker({
          position: [affected.poi.location.lng, affected.poi.location.lat],
          content: buildMarkerHtml({
            label: '×',
            name: affected.poi.name,
            color: '#71717A',
            dimmed: true,
            hideLabel: Boolean(options?.compact),
          }),
          offset: new AMapNS.Pixel(0, 0),
          zIndex: 30,
        }))
      }

      // 其他天淡化参考点
      if (isMultiDay && !isOverview) {
        for (const otherPlan of compiled.dayPlans) {
          if (otherPlan.dayIndex === activeDayIndex) continue
          otherPlan.nodes.forEach((node, idx) => {
            const m = new AMapNS.Marker({
              position: [node.poi.location.lng, node.poi.location.lat],
              content: buildMarkerHtml({
                label: `D${otherPlan.dayIndex}`,
                name: node.poi.name,
                color: otherPlan.themeColor,
                dimmed: true,
                hoverOnlyLabel: true,
                hideLabel: Boolean(options?.compact),
              }),
              offset: new AMapNS.Pixel(0, 0),
              zIndex: 20,
            })
            m.on('click', () => onSelectNode?.(idx, otherPlan.dayIndex))
            addOverlay(m)
          })
        }
      }

      // 真实道路轨迹（带白色外描边）+ 耗时胶囊 + 精简站点
      for (const plan of targetPlans) {
        for (let i = 0; i < plan.nodes.length - 1; i++) {
          const curr = plan.nodes[i]!
          const next = plan.nodes[i + 1]!
          const leg = curr.legToNext
          const mode: TransportMode = leg?.mode ?? 'drive'
          const color = isOverview
            ? plan.themeColor
            : (leg ? SEVERITY_COLORS[leg.severity] : plan.themeColor)
          const path = getLegPathLngLat(curr.poi.location, next.poi.location, mode)

          const line = new AMapNS.Polyline({
            path,
            strokeColor: color,
            strokeWeight: leg?.severity === 'congested' ? 5 : 4.5,
            strokeOpacity: 0.94,
            isOutline: true,
            outlineColor: '#ffffff',
            borderWeight: 2,
            lineJoin: 'round',
            lineCap: 'round',
            showDir: true,
          })
          addOverlay(line)
          fitOverlays.push(line)

          if (leg && leg.distanceMeters >= 650 && !options?.compact && !isOverview) {
            const [midLng, midLat] = getPathMidpointLngLat(path)
            const costSuffix = leg.costYuan && leg.costYuan > 0 ? ` · ¥${leg.costYuan}` : ''
            addOverlay(new AMapNS.Marker({
              position: [midLng, midLat],
              content: buildLegBadgeHtml(`${leg.durationMin}m ${MODE_LABELS[leg.mode] || ''}${costSuffix}`, color),
              offset: new AMapNS.Pixel(0, 0),
              zIndex: 80,
              clickable: false,
            }))
          }
        }

        const firstNode = plan.nodes[0]
        const lastNode = plan.nodes[plan.nodes.length - 1]
        const hasMergedHotelAnchor = Boolean(
          firstNode && lastNode && firstNode !== lastNode
          && firstNode.poi.isAnchor === 'start'
          && lastNode.poi.isAnchor === 'end'
          && Math.abs(firstNode.poi.location.lng - lastNode.poi.location.lng) < 1e-5
          && Math.abs(firstNode.poi.location.lat - lastNode.poi.location.lat) < 1e-5,
        )

        plan.nodes.forEach((node, idx) => {
          if (hasMergedHotelAnchor && idx === plan.nodes.length - 1) {
            return
          }
          const isMergedHotel = hasMergedHotelAnchor && idx === 0
          const isCurrentActive = (!isOverview && idx === activeNodeIndex)
            || (isOverview && plan.dayIndex === 1 && idx === activeNodeIndex)
          const markerColor = isMergedHotel
            ? '#4338CA'
            : node.poi.isAnchor
              ? '#0F172A'
              : (isMultiDay ? plan.themeColor : node.clusterColor)
          const label = isMergedHotel
            ? '🏨'
            : node.poi.isAnchor === 'start'
              ? '起'
              : node.poi.isAnchor === 'end'
                ? '终'
                : (isOverview ? `D${plan.dayIndex}-${idx + 1}` : String(idx + 1))
          const displayName = isMergedHotel ? `${node.poi.name} · 住店起终点` : node.poi.name

          const shouldHoverOnly = totalRenderedStops > 6
            && !isCurrentActive
            && !isMergedHotel
            && !node.poi.isPlanB
            && !node.closedConflict
            && !node.isOutlierWarning
            && idx !== 0

          const marker = new AMapNS.Marker({
            position: [node.poi.location.lng, node.poi.location.lat],
            content: buildMarkerHtml({
              label,
              name: displayName,
              color: markerColor,
              active: isCurrentActive || isMergedHotel,
              isPlanB: node.poi.isPlanB,
              conflict: node.closedConflict,
              outlierWarn: node.isOutlierWarning,
              mustVisit: node.poi.mustVisit,
              hideLabel: Boolean(options?.compact && !isCurrentActive),
              hoverOnlyLabel: shouldHoverOnly,
              photoUrl: !options?.compact ? node.poi.photos?.[0] : undefined,
              rating: node.poi.rating,
            }),
            offset: new AMapNS.Pixel(0, 0),
            zIndex: isCurrentActive ? 260 : isMergedHotel ? 245 : 100 + plan.dayIndex * 10,
          })
          marker.on('click', () => onSelectNode?.(idx, plan.dayIndex))
          addOverlay(marker)
          fitOverlays.push(marker)
        })
      }

      if (showHotelHub && hotelHub && !options?.compact) {
        addOverlay(new AMapNS.Circle({
          center: [hotelHub.center.lng, hotelHub.center.lat],
          radius: hotelHub.radiusMeters,
          strokeColor: '#7C3AED',
          strokeWeight: 3,
          strokeOpacity: 0.9,
          strokeStyle: 'dashed',
          fillColor: '#8B5CF6',
          fillOpacity: 0.22,
          zIndex: 180,
        }))
        addOverlay(new AMapNS.Marker({
          position: [hotelHub.center.lng, hotelHub.center.lat],
          content: buildHotelHubBadgeHtml(hotelHub),
          offset: new AMapNS.Pixel(0, 0),
          zIndex: 280,
          clickable: false,
        }))
      }

      const sig = `${compiled.city}:${compiled.days}:${activeDayIndex}:${compareMode}:${compiled.nodes.map(n => n.poi.id).join(',')}`
      const targetFit = fitOverlays.length > 0 ? fitOverlays : amapOverlays
      if (targetFit.length > 0 && sig !== lastFitSignature) {
        lastFitSignature = sig
        amapInstance.setFitView(
          targetFit,
          false,
          options?.compact ? [28, 28, 28, 28] : [96, 235, 390, 140],
          14,
        )
      }
      return
    }

    const sig = `${compiled?.city ?? ''}:${compareMode}:${rawPois.map(p => p.id).join(',')}`
    if (amapOverlays.length > 0 && sig !== lastFitSignature) {
      lastFitSignature = sig
      amapInstance.setFitView(
        amapOverlays,
        false,
        options?.compact ? [28, 28, 28, 28] : [90, 230, 390, 80],
        14,
      )
    }
  }

  function destroyMap() {
    if (leafletMap) {
      leafletMap.remove()
      leafletMap = null
      leafletLayerGroup = null
    }
    if (amapInstance) {
      amapInstance.destroy()
      amapInstance = null
      amapOverlays = []
    }
    mapReady.value = false
  }

  return {
    engineMode,
    mapReady,
    initMap,
    renderMap,
    focusOnPoi,
    focusOnPoint,
    destroyMap,
  }
}
