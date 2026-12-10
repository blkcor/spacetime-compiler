import { PRESET_SCENARIOS } from '../data/presets'

export default defineEventHandler(() => {
  return {
    presets: PRESET_SCENARIOS.map(s => ({
      id: s.id,
      title: s.title,
      subtitle: s.subtitle,
      city: s.city,
      days: s.days ?? 1,
      tag: s.tag,
      startTime: s.startTime,
      pace: s.pace,
      rawText: s.rawText,
      poiCount: s.pois.length,
    })),
  }
})
