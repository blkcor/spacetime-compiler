import type { RefineRequest } from '../../shared/types/itinerary'
import { refineItineraryIntent } from '../utils/llmParser'

export default defineEventHandler(async (event) => {
  const body = await readBody<RefineRequest>(event)
  if (!body || !body.instruction?.trim() || !Array.isArray(body.currentPois) || body.currentPois.length === 0) {
    throw createError({
      statusCode: 400,
      statusMessage: '请提供有效的修改指令与当前行程点位',
    })
  }

  const config = useRuntimeConfig()
  return await refineItineraryIntent(body, {
    openaiApiKey: config.openaiApiKey,
    openaiBaseUrl: config.openaiBaseUrl,
    openaiModel: config.openaiModel,
    amap: {
      webKey: config.amapWebKey,
      mcpUrl: config.amapMcpUrl,
    },
  })
})
