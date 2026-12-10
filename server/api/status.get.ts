export default defineEventHandler(() => {
  const config = useRuntimeConfig()
  return {
    amapJsConfigured: Boolean(config.public.amapJsKey),
    amapMcpConfigured: Boolean(config.amapWebKey),
    openaiConfigured: Boolean(config.openaiApiKey),
    openaiModel: config.openaiModel || 'qwen4-max',
  }
})
