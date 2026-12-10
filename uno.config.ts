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
      night: {
        950: '#050810',
        900: '#070B14',
        850: '#0B1120',
        800: '#101829',
        700: '#182238',
        600: '#24314D',
      },
      amap: {
        cyan: '#00D4FF',
        blue: '#2563EB',
        emerald: '#10B981',
        amber: '#F59E0B',
        crimson: '#F43F5E',
      },
    },
  },
  shortcuts: {
    'glass-panel': 'bg-night-850/88 backdrop-blur-md border border-white/8 shadow-2xl',
    'glass-card': 'bg-night-800/80 border border-white/8 hover:border-amap-cyan/40 transition-all',
    'btn-primary': 'bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-medium shadow-lg shadow-cyan-500/20 active:scale-98 transition-all cursor-pointer',
    'btn-ghost': 'bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10 active:scale-98 transition-all cursor-pointer',
  },
})
