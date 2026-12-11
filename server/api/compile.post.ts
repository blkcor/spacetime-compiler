import type { CompileRequest } from '../../shared/types/itinerary'
import { fetchCityWeatherForecast } from '../utils/amapMcp'
import { compileItinerary } from '../utils/compiler'

export default defineEventHandler(async (event) => {
  const body = await readBody<CompileRequest>(event)
  if (!body || !Array.isArray(body.pois) || body.pois.length === 0) {
    throw createError({
      statusCode: 400,
      statusMessage: 'pois 不能为空，至少需要 1 个有效地点',
    })
  }

  const hasInvalidCoord = body.pois.some(
    p => !p?.id || !p?.location || !Number.isFinite(p.location.lng) || !Number.isFinite(p.location.lat),
  )
  if (hasInvalidCoord) {
    throw createError({
      statusCode: 400,
      statusMessage: '存在缺少 ID 或非法经纬度的地点项',
    })
  }

  const city = body.city || body.pois[0]?.city || '上海'
  const config = useRuntimeConfig()
  const weatherForecasts = body.weatherForecasts
    ?? await fetchCityWeatherForecast(city, {
      webKey: config.amapWebKey as string,
      mcpUrl: config.amapMcpUrl as string,
    })

  return compileItinerary({
    city,
    days: body.days,
    pois: body.pois,
    startTime: body.startTime,
    pace: body.pace,
    transportStrategy: body.transportStrategy,
    startAnchor: body.startAnchor,
    endAnchor: body.endAnchor,
    dayHotels: body.dayHotels,
    weatherForecasts,
    preserveOrder: body.preserveOrder,
    durationOverrides: body.durationOverrides,
    mustVisitIds: body.mustVisitIds,
    parkedIslandIds: body.parkedIslandIds,
    includeIslandIds: body.includeIslandIds,
    dayAssignments: body.dayAssignments,
  })
})
