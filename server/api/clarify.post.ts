import type { ClarifyRequest } from '../../shared/types/itinerary'
import { clarifyItineraryIntent } from '../utils/llmParser'

export default defineEventHandler(async (event) => {
  const body = await readBody<ClarifyRequest>(event)
  if (!body || !body.text?.trim()) {
    throw createError({
      statusCode: 400,
      statusMessage: '请输入目的地或初步想法',
    })
  }

  const config = useRuntimeConfig()
  return await clarifyItineraryIntent(body, {
    openaiApiKey: config.openaiApiKey,
    openaiBaseUrl: config.openaiBaseUrl,
    openaiModel: config.openaiModel,
  })
})
