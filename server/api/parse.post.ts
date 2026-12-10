import type { ParseRequest } from '../../shared/types/itinerary'
import { parseItineraryIntent } from '../utils/llmParser'

export default defineEventHandler(async (event) => {
  const body = await readBody<ParseRequest>(event)
  if (!body || (!body.presetId && !body.text?.trim() && !body.imageDataUrl)) {
    throw createError({
      statusCode: 400,
      statusMessage: '请提供待解析的文案、截图或内置场景 ID',
    })
  }

  const config = useRuntimeConfig()
  return await parseItineraryIntent(body, {
    openaiApiKey: config.openaiApiKey,
    openaiBaseUrl: config.openaiBaseUrl,
    openaiModel: config.openaiModel,
    amap: {
      webKey: config.amapWebKey,
      mcpUrl: config.amapMcpUrl,
    },
  })
})
