export default defineNuxtConfig({
  compatibilityDate: '2025-04-01',
  telemetry: false,
  devtools: { enabled: false },
  modules: [
    '@unocss/nuxt',
    '@pinia/nuxt',
  ],
  css: [
    'leaflet/dist/leaflet.css',
    '~/assets/css/main.css',
  ],
  runtimeConfig: {
    amapWebKey: process.env.NUXT_AMAP_WEB_KEY || '',
    amapMcpUrl: process.env.NUXT_AMAP_MCP_URL || 'https://mcp.amap.com/mcp',
    openaiApiKey: process.env.NUXT_OPENAI_API_KEY || '',
    openaiBaseUrl: process.env.NUXT_OPENAI_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    openaiModel: process.env.NUXT_OPENAI_MODEL || 'qwen4-max',
    public: {
      amapJsKey: process.env.NUXT_PUBLIC_AMAP_JS_KEY || '',
      amapSecurityCode: process.env.NUXT_PUBLIC_AMAP_SECURITY_CODE || '',
    },
  },
  app: {
    head: {
      title: '物理时空编译器 · Space-Time Compiler',
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no' },
        { name: 'theme-color', content: '#F4F3EF' },
      ],
    },
  },
})
