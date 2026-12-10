import type { RecompileRequest } from '../../shared/types/itinerary'
import { recompileItinerary } from '../utils/compiler'

const VALID_EVENTS = new Set(['rain', 'delay', 'crowded'])

export default defineEventHandler(async (event) => {
  const body = await readBody<RecompileRequest>(event)
  if (!body?.compiled || !body?.event || !VALID_EVENTS.has(body.event.type)) {
    throw createError({
      statusCode: 400,
      statusMessage: '需要提供有效的编译结果 compiled 及突发事件类型（rain / delay / crowded）',
    })
  }

  const config = useRuntimeConfig()
  return await recompileItinerary(body, {
    webKey: config.amapWebKey,
    mcpUrl: config.amapMcpUrl,
  })
})
