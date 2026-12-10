import { searchPoiWithFallback } from '../utils/amapMcp'

interface AnchorResolveBody {
  query: string
  city: string
  role: 'start' | 'end'
}

export default defineEventHandler(async (event) => {
  const body = await readBody<AnchorResolveBody>(event)
  if (!body?.query?.trim()) {
    throw createError({
      statusCode: 400,
      statusMessage: '请输入锚点地名',
    })
  }

  const config = useRuntimeConfig()
  const { poi, source } = await searchPoiWithFallback(
    body.query.trim(),
    body.city || '上海',
    {
      webKey: config.amapWebKey as string,
      mcpUrl: config.amapMcpUrl as string,
    },
  )

  if (!poi) {
    throw createError({
      statusCode: 404,
      statusMessage: `未在${body.city || '当前城市'}找到「${body.query.trim()}」`,
    })
  }

  return {
    poi: {
      ...poi,
      id: `anchor-${body.role}-${poi.id}`,
      isAnchor: body.role,
      openTime: '00:00',
      closeTime: '23:59',
      durationMin: 15,
    },
    source,
  }
})
