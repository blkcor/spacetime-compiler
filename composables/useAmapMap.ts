import type * as LeafletNS from 'leaflet'
import type {
  AffectedNodeRecord,
  CompileResult,
  PoiItem,
  SeverityLevel,
} from '~/shared/types/itinerary'

export interface MapRenderPayload {
  compiled: CompileResult | null
  rawPois: PoiItem[]
  compareMode: 'spiderweb' | 'compiled'
  activeNodeIndex: number
  affectedNodes: AffectedNodeRecord[]
}

const SEVERITY_COLORS: Record<SeverityLevel, string> = {
  smooth: '#10B981',
  moderate: '#F59E0B',
  congested: '#F43F5E',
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
  hideLabel?: boolean
}) {
  const { label, name, color, active, isPlanB, conflict, dimmed, island, hideLabel } = options
  const ringClass = conflict
    ? 'stc-marker-pulse-red'
    : active
      ? 'stc-marker-active'
      : ''
  const opacity = dimmed ? 'opacity:0.45;' : ''
  const bg = conflict
    ? '#F43F5E'
    : island
      ? '#475569'
      : isPlanB
        ? '#A855F7'
        : color

  const badge = isPlanB
    ? '<span style="margin-left:4px;padding:0 4px;border-radius:4px;background:#A855F7;color:#fff;font-size:9px;font-weight:700;">Plan B</span>'
    : island
      ? '<span style="margin-left:4px;padding:0 4px;border-radius:4px;background:#F43F5E;color:#fff;font-size:9px;font-weight:700;">孤岛</span>'
      : conflict
        ? '<span style="margin-left:4px;padding:0 4px;border-radius:4px;background:#F43F5E;color:#fff;font-size:9px;font-weight:700;">闭馆</span>'
        : dimmed
          ? '<span style="margin-left:4px;padding:0 4px;border-radius:4px;background:#64748B;color:#fff;font-size:9px;">置灰</span>'
          : ''

  const labelChip = hideLabel
    ? ''
    : `<div style="padding:3px 8px;border-radius:8px;background:rgba(7,11,20,0.88);border:1px solid ${active ? color : 'rgba(255,255,255,0.14)'};color:${dimmed ? '#94a3b8' : '#f1f5f9'};font-size:11px;font-weight:600;backdrop-filter:blur(6px);box-shadow:0 4px 12px rgba(0,0,0,0.45);${dimmed ? 'text-decoration:line-through;' : ''}">${escapeHtml(name)}${badge}</div>`

  return `
    <div class="stc-marker-wrap ${ringClass}" style="display:flex;align-items:center;gap:6px;transform:translate(-14px,-14px);white-space:nowrap;${opacity}">
      <div style="width:28px;height:28px;border-radius:999px;background:${bg};border:2px solid #050810;box-shadow:0 0 14px ${bg}88;display:flex;align-items:center;justify-content:center;color:#050810;font-weight:800;font-size:12px;flex-shrink:0;">
        ${escapeHtml(label)}
      </div>
      ${labelChip}
    </div>
  `
}

function buildLegBadgeHtml(text: string, color: string) {
  return `
    <div style="transform:translate(-50%,-50%);padding:2px 6px;border-radius:999px;background:rgba(7,11,20,0.92);border:1px solid ${color}88;color:${color};font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.5);">
      ${escapeHtml(text)}
    </div>
  `
}

const MODE_LABELS: Record<string, string> = {
  walk: '步行',
  transit: '地铁',
  drive: '打车',
}

export function useAmapMap(
  containerRef: Ref<HTMLElement | null>,
  onSelectNode?: (index: number) => void,
  options?: { compact?: boolean },
) {
  const config = useRuntimeConfig()
  const engineMode = ref<'amap' | 'leaflet'>('leaflet')
  const mapReady = ref(false)

  // Leaflet 实例与图层组
  let L: typeof LeafletNS | null = null
  let leafletMap: LeafletNS.Map | null = null
  let leafletLayerGroup: LeafletNS.LayerGroup | null = null

  // 高德 JS API 2.0 实例（按需加载）
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let AMapNS: any = null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let amapInstance: any = null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let amapOverlays: any[] = []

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
          zoom: 12,
          center: [121.4737, 31.2304],
          mapStyle: 'amap://styles/darkblue',
          viewMode: '2D',
        })
        engineMode.value = 'amap'
        mapReady.value = true
        return
      } catch {
        // 加载真实高德 JS API 失败时自动回退暗夜 Leaflet 降级模式
      }
    }

    // 无 Key 降级模式：Leaflet + 高德 GCJ-02 瓦片 + 暗夜指挥台滤镜（零偏移）
    L = await import('leaflet')
    leafletMap = L.map(containerRef.value, {
      center: [31.2304, 121.4737],
      zoom: 12,
      zoomControl: false,
      attributionControl: false,
    })

    L.tileLayer(
      'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=2&style=8&x={x}&y={y}&z={z}',
      {
        subdomains: ['1', '2', '3', '4'],
        maxZoom: 18,
        minZoom: 4,
        className: 'amap-dark-tiles',
      },
    ).addTo(leafletMap)

    leafletLayerGroup = L.layerGroup().addTo(leafletMap)
    engineMode.value = 'leaflet'
    mapReady.value = true
  }

  function renderMap(payload: MapRenderPayload) {
    if (!mapReady.value) return
    if (engineMode.value === 'amap' && amapInstance && AMapNS) {
      renderOnAmap(payload)
    } else if (leafletMap && leafletLayerGroup && L) {
      renderOnLeaflet(payload)
    }
  }

  function focusOnPoi(poi: PoiItem) {
    if (!mapReady.value) return
    if (engineMode.value === 'amap' && amapInstance) {
      amapInstance.setZoomAndCenter(14, [poi.location.lng, poi.location.lat], false, 400)
    } else if (leafletMap) {
      leafletMap.flyTo([poi.location.lat, poi.location.lng], Math.max(leafletMap.getZoom(), 13.5), {
        duration: 0.45,
      })
    }
  }

  function renderOnLeaflet(payload: MapRenderPayload) {
    if (!L || !leafletMap || !leafletLayerGroup) return
    leafletLayerGroup.clearLayers()

    const { compiled, rawPois, compareMode, activeNodeIndex, affectedNodes } = payload
    const boundsCoords: [number, number][] = []

    if (compareMode === 'spiderweb') {
      // 编译前：按原始乱序虚线直连（刺眼洋红蜘蛛网）
      const coords: [number, number][] = rawPois.map(p => [p.location.lat, p.location.lng])
      coords.forEach(c => boundsCoords.push(c))

      if (coords.length >= 2) {
        L.polyline(coords, {
          color: '#F43F5E',
          weight: 2.5,
          opacity: 0.85,
          dashArray: '8 8',
          className: 'stc-spiderweb-line',
        }).addTo(leafletLayerGroup)
      }

      rawPois.forEach((poi, idx) => {
        const icon = L!.divIcon({
          className: 'stc-leaflet-div-icon',
          html: buildMarkerHtml({
            label: String(idx + 1),
            name: poi.name,
            color: '#F43F5E',
          }),
          iconSize: [0, 0],
        })
        L!.marker([poi.location.lat, poi.location.lng], { icon }).addTo(leafletLayerGroup!)
      })
    } else if (compiled) {
      // 编译后：微商圈范围光晕 + 分级顺路折线 + 序号节点 + 孤岛点 + 突发置灰点
      for (const cluster of compiled.clusters) {
        const clusterPois = compiled.nodes
          .filter(n => n.clusterId === cluster.id)
          .map(n => n.poi)
        if (clusterPois.length > 0) {
          L.circle([cluster.center.lat, cluster.center.lng], {
            radius: Math.max(1200, clusterPois.length * 650),
            color: cluster.color,
            weight: 1,
            opacity: 0.35,
            fillColor: cluster.color,
            fillOpacity: 0.08,
            dashArray: '4 6',
          }).addTo(leafletLayerGroup)
        }
      }

      // 孤岛点（灰暗标记 + 到首个核心点的警示虚线）
      const firstCore = compiled.nodes[0]?.poi
      for (const island of compiled.islands) {
        const p = island.poi
        boundsCoords.push([p.location.lat, p.location.lng])
        if (firstCore) {
          L.polyline(
            [
              [p.location.lat, p.location.lng],
              [firstCore.location.lat, firstCore.location.lng],
            ],
            {
              color: '#F43F5E',
              weight: 1.5,
              opacity: 0.45,
              dashArray: '4 8',
            },
          ).addTo(leafletLayerGroup)
        }
        const icon = L.divIcon({
          className: 'stc-leaflet-div-icon',
          html: buildMarkerHtml({
            label: '!',
            name: p.name,
            color: '#64748B',
            island: true,
            dimmed: true,
          }),
          iconSize: [0, 0],
        })
        L.marker([p.location.lat, p.location.lng], { icon }).addTo(leafletLayerGroup)
      }

      // 突发事件被置灰节点
      for (const affected of affectedNodes) {
        const p = affected.poi
        const icon = L.divIcon({
          className: 'stc-leaflet-div-icon',
          html: buildMarkerHtml({
            label: '×',
            name: p.name,
            color: '#64748B',
            dimmed: true,
          }),
          iconSize: [0, 0],
        })
        L.marker([p.location.lat, p.location.lng], { icon, zIndexOffset: -50 }).addTo(leafletLayerGroup)
      }

      // 顺路通勤线段与耗时胶囊
      for (let i = 0; i < compiled.nodes.length - 1; i++) {
        const curr = compiled.nodes[i]!
        const next = compiled.nodes[i + 1]!
        const leg = curr.legToNext
        const color = leg ? SEVERITY_COLORS[leg.severity] : '#00D4FF'

        L.polyline(
          [
            [curr.poi.location.lat, curr.poi.location.lng],
            [next.poi.location.lat, next.poi.location.lng],
          ],
          {
            color,
            weight: leg?.severity === 'congested' ? 4.5 : 3.5,
            opacity: 0.92,
          },
        ).addTo(leafletLayerGroup)

        if (leg) {
          const midLat = (curr.poi.location.lat + next.poi.location.lat) / 2
          const midLng = (curr.poi.location.lng + next.poi.location.lng) / 2
          const badgeIcon = L.divIcon({
            className: 'stc-leaflet-div-icon',
            html: buildLegBadgeHtml(`${leg.durationMin}m ${MODE_LABELS[leg.mode] || ''}`, color),
            iconSize: [0, 0],
          })
          L.marker([midLat, midLng], { icon: badgeIcon, interactive: false }).addTo(leafletLayerGroup)
        }
      }

      // 编译后核心站点
      compiled.nodes.forEach((node, idx) => {
        boundsCoords.push([node.poi.location.lat, node.poi.location.lng])
        const icon = L!.divIcon({
          className: 'stc-leaflet-div-icon',
          html: buildMarkerHtml({
            label: String(idx + 1),
            name: node.poi.name,
            color: node.clusterColor,
            active: idx === activeNodeIndex,
            isPlanB: node.poi.isPlanB,
            conflict: node.closedConflict,
            hideLabel: Boolean(options?.compact && idx !== activeNodeIndex),
          }),
          iconSize: [0, 0],
        })
        const marker = L!.marker([node.poi.location.lat, node.poi.location.lng], {
          icon,
          zIndexOffset: idx === activeNodeIndex ? 300 : 100,
        }).addTo(leafletLayerGroup!)
        marker.on('click', () => onSelectNode?.(idx))
      })
    }

    // 仅在城市、对比模式或站点集合变化时自动 fitBounds，避免用户拖动/选中站点时跳视野
    const sig = `${compiled?.city ?? ''}:${compareMode}:${rawPois.map(p => p.id).join(',')}:${compiled?.nodes.map(n => n.poi.id).join(',') ?? ''}`
    if (boundsCoords.length > 0 && sig !== lastFitSignature) {
      lastFitSignature = sig
      const bounds = L.latLngBounds(boundsCoords)
      leafletMap.fitBounds(
        bounds,
        options?.compact
          ? { padding: [28, 28], maxZoom: 14 }
          : { paddingTopLeft: [360, 100], paddingBottomRight: [350, 230], maxZoom: 14 },
      )
    }
  }

  function renderOnAmap(payload: MapRenderPayload) {
    if (!amapInstance || !AMapNS) return
    if (amapOverlays.length > 0) {
      amapInstance.remove(amapOverlays)
      amapOverlays = []
    }

    const { compiled, rawPois, compareMode, activeNodeIndex, affectedNodes } = payload
    const addOverlay = (ov: unknown) => {
      amapOverlays.push(ov)
      amapInstance.add(ov)
    }

    if (compareMode === 'spiderweb') {
      const path = rawPois.map(p => [p.location.lng, p.location.lat])
      if (path.length >= 2) {
        addOverlay(new AMapNS.Polyline({
          path,
          strokeColor: '#F43F5E',
          strokeWeight: 2.5,
          strokeOpacity: 0.85,
          strokeStyle: 'dashed',
        }))
      }
      rawPois.forEach((poi, idx) => {
        addOverlay(new AMapNS.Marker({
          position: [poi.location.lng, poi.location.lat],
          content: buildMarkerHtml({ label: String(idx + 1), name: poi.name, color: '#F43F5E' }),
          offset: new AMapNS.Pixel(0, 0),
        }))
      })
    } else if (compiled) {
      for (const island of compiled.islands) {
        addOverlay(new AMapNS.Marker({
          position: [island.poi.location.lng, island.poi.location.lat],
          content: buildMarkerHtml({
            label: '!',
            name: island.poi.name,
            color: '#64748B',
            island: true,
            dimmed: true,
          }),
          offset: new AMapNS.Pixel(0, 0),
        }))
      }

      for (const affected of affectedNodes) {
        addOverlay(new AMapNS.Marker({
          position: [affected.poi.location.lng, affected.poi.location.lat],
          content: buildMarkerHtml({
            label: '×',
            name: affected.poi.name,
            color: '#64748B',
            dimmed: true,
          }),
          offset: new AMapNS.Pixel(0, 0),
        }))
      }

      for (let i = 0; i < compiled.nodes.length - 1; i++) {
        const curr = compiled.nodes[i]!
        const next = compiled.nodes[i + 1]!
        const leg = curr.legToNext
        const color = leg ? SEVERITY_COLORS[leg.severity] : '#00D4FF'
        addOverlay(new AMapNS.Polyline({
          path: [
            [curr.poi.location.lng, curr.poi.location.lat],
            [next.poi.location.lng, next.poi.location.lat],
          ],
          strokeColor: color,
          strokeWeight: leg?.severity === 'congested' ? 4.5 : 3.5,
          strokeOpacity: 0.92,
        }))
      }

      compiled.nodes.forEach((node, idx) => {
        const marker = new AMapNS.Marker({
          position: [node.poi.location.lng, node.poi.location.lat],
          content: buildMarkerHtml({
            label: String(idx + 1),
            name: node.poi.name,
            color: node.clusterColor,
            active: idx === activeNodeIndex,
            isPlanB: node.poi.isPlanB,
            conflict: node.closedConflict,
            hideLabel: Boolean(options?.compact && idx !== activeNodeIndex),
          }),
          offset: new AMapNS.Pixel(0, 0),
          zIndex: idx === activeNodeIndex ? 200 : 100,
        })
        marker.on('click', () => onSelectNode?.(idx))
        addOverlay(marker)
      })
    }

    const sig = `${compiled?.city ?? ''}:${compareMode}:${rawPois.map(p => p.id).join(',')}:${compiled?.nodes.map(n => n.poi.id).join(',') ?? ''}`
    if (amapOverlays.length > 0 && sig !== lastFitSignature) {
      lastFitSignature = sig
      amapInstance.setFitView(
        amapOverlays,
        false,
        options?.compact ? [28, 28, 28, 28] : [100, 230, 360, 350],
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
    destroyMap,
  }
}
