import { defineConfig, presetIcons, presetWind3 } from 'unocss'

export default defineConfig({
  presets: [
    presetWind3(),
    presetIcons({
      scale: 1.1,
      extraProperties: {
        'display': 'inline-block',
        'vertical-align': 'middle',
      },
    }),
  ],
  theme: {
    colors: {
      paper: {
        50: '#FAFAF9',
        100: '#F5F5F4',
        200: '#E7E5E4',
        300: '#D6D3D1',
      },
      ink: {
        950: '#09090B',
        900: '#18181B',
        700: '#3F3F46',
        500: '#71717A',
        400: '#A1A1AA',
      },
      editorial: {
        cobalt: '#2563EB',
        terracotta: '#EA580C',
        sage: '#059669',
        ochre: '#D97706',
        crimson: '#DC2626',
        plum: '#7C3AED',
      },
    },
  },
  shortcuts: {
    'glass-panel': 'bg-white/92 backdrop-blur-xl border border-stone-900/[0.08] shadow-[0_14px_38px_-12px_rgba(15,23,42,0.16),0_2px_6px_-2px_rgba(15,23,42,0.06)]',
    'glass-pill': 'bg-white/94 backdrop-blur-xl border border-stone-900/[0.08] shadow-[0_8px_24px_-8px_rgba(15,23,42,0.16),0_1px_4px_-1px_rgba(15,23,42,0.06)]',
    'glass-card': 'bg-stone-50/90 border border-stone-900/[0.07] hover:border-stone-900/20 transition-all',
    'btn-primary': 'bg-stone-900 hover:bg-stone-800 text-white font-medium shadow-[0_4px_14px_-4px_rgba(24,24,27,0.45)] active:scale-[0.98] transition-all cursor-pointer',
    'btn-ghost': 'bg-stone-100/90 hover:bg-stone-200/80 text-stone-700 border border-stone-900/[0.08] active:scale-[0.98] transition-all cursor-pointer',
  },
})
