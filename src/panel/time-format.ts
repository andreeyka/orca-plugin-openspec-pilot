import { createTranslator, type Locale } from '../shared/i18n/index'
import type { WorkEstimate } from '../shared/protocol'

const MINUTE = 60_000
const MINUTES_PER_HOUR = 60

const wholeMinutes = (ms: number): number => Math.round(ms / MINUTE)

// "under 1 min", "24 min", "2 h", "1 h 20 min".
export function formatDuration(ms: number, locale?: Locale): string {
  const tr = createTranslator(locale)
  const minutes = wholeMinutes(ms)
  if (minutes < 1) {
    return tr('time.underMinute')
  }
  if (minutes < MINUTES_PER_HOUR) {
    return tr('time.minutes', { n: minutes })
  }
  const hours = tr('time.hours', { n: Math.floor(minutes / MINUTES_PER_HOUR) })
  const rest = minutes % MINUTES_PER_HOUR
  return rest === 0 ? hours : `${hours} ${tr('time.minutes', { n: rest })}`
}

// An estimate is no more exact than its step: a minute under ten minutes, five under an hour, ten above.
export function roundEstimate(ms: number): number {
  const minutes = ms / MINUTE
  const step = minutes < 10 ? 1 : minutes < MINUTES_PER_HOUR ? 5 : 10
  return Math.max(1, Math.round(minutes / step) * step) * MINUTE
}

// The estimate with "~", and its range when the rounded ends differ.
export function formatEstimate(estimate: WorkEstimate, locale?: Locale): { value: string; range: string | null } {
  const tr = createTranslator(locale)
  const low = roundEstimate(estimate.lowMs)
  const high = roundEstimate(estimate.highMs)
  const value = tr('time.about', { time: formatDuration(roundEstimate(estimate.ms), locale) })
  if (low === high) {
    return { value, range: null }
  }
  const range = wholeMinutes(high) < MINUTES_PER_HOUR
    ? tr('time.minutesRange', { low: wholeMinutes(low), high: wholeMinutes(high) })
    : `${formatDuration(low, locale)} – ${formatDuration(high, locale)}`
  return { value, range }
}
