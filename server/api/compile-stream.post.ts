import type { CompileStreamEvent, ParseRequest } from '../../shared/types/itinerary'
import { fetchCityWeatherForecast } from '../utils/amapMcp'
import { compileItinerary } from '../utils/compiler'
import { parseItineraryIntent } from '../utils/llmParser'

export default defineEventHandler(async (event) => {
  const body = await readBody<ParseRequest>(event)
  if (!body || (!body.presetId && !body.text?.trim() && !body.imageDataUrl)) {
    throw createError({
      statusCode: 400,
      statusMessage: '请提供待编译的文案、截图或内置场景 ID',
    })
  }

  const config = useRuntimeConfig()
  setResponseHeaders(event, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  })

  const encoder = new TextEncoder()

  const stream = new ReadableStream({
    async start(controller) {
      const push = (payload: CompileStreamEvent) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`))
        } catch {
          // client disconnected
        }
      }

      try {
        let alignedDone = 0
        const parsed = await parseItineraryIntent(
          body,
          {
            openaiApiKey: config.openaiApiKey,
            openaiBaseUrl: config.openaiBaseUrl,
            openaiModel: config.openaiModel,
            amap: {
              webKey: config.amapWebKey,
              mcpUrl: config.amapMcpUrl,
            },
          },
          {
            onStage(stage, message, progress) {
              push({ type: 'stage', stage, message, progress })
            },
            onIntent(info) {
              push({ type: 'intent', ...info })
            },
            onPoiAligned(index, total, poi, source) {
              alignedDone++
              push({ type: 'poi_aligned', index, total, poi, source })
              const ratio = total > 0 ? alignedDone / total : 1
              push({
                type: 'stage',
                stage: 'align',
                message: `空间坐标落点 ${alignedDone}/${total} · ${poi.name}`,
                progress: Math.min(88, Math.round(32 + ratio * 56)),
              })
            },
            onPoiMissed(index, total, name) {
              alignedDone++
              push({ type: 'poi_missed', index, total, name })
            },
          },
        )

        if (parsed.pois.length === 0) {
          push({ type: 'error', message: parsed.summary || '未解析到有效地点，请补充目的地或使用 AI 帮我写' })
          controller.close()
          return
        }

        push({
          type: 'stage',
          stage: 'compile',
          message: `正在执行 ${parsed.days} 日微商圈聚类与带时间窗 2-opt 路径编译...`,
          progress: 94,
        })

        const weatherForecasts = await fetchCityWeatherForecast(parsed.city, {
          webKey: config.amapWebKey as string,
          mcpUrl: config.amapMcpUrl as string,
        })

        const compiled = compileItinerary({
          city: parsed.city,
          days: parsed.days,
          pois: parsed.pois,
          startTime: parsed.startTime,
          pace: parsed.pace,
          weatherForecasts,
        })

        push({
          type: 'complete',
          parsed,
          compiled,
        })
      } catch (err) {
        push({
          type: 'error',
          message: err instanceof Error ? err.message : '流式时空编译失败',
        })
      } finally {
        controller.close()
      }
    },
  })

  return sendStream(event, stream)
})
