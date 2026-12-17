import { createTranslator, type Locale } from './i18n/index'
import type { ChangeSpend } from './protocol'
import { NO_TASK_KEY, UNKNOWN_KEY } from './spend'

export const MODELS_ON_CARD = 3
const MODEL_PREFIX = /^claude-/
const MILLISECONDS_PER_MINUTE = 60_000
const TOKENS_PER_THOUSAND = 1_000
const TOKENS_PER_MILLION = 1_000_000
const SMALLEST_SHOWN_COST = 0.005

const trimmed = (value: number, suffix: string): string => `${value.toFixed(1).replace(/\.0$/, '')}${suffix}`

export function formatMoney(costUsd: number): string {
  if (costUsd > 0 && costUsd < SMALLEST_SHOWN_COST) {
    return '<$0.01'
  }
  return `$${costUsd.toFixed(2)}`
}

export function formatTokens(count: number): string {
  if (count < TOKENS_PER_THOUSAND) {
    return String(count)
  }
  const thousands = count / TOKENS_PER_THOUSAND
  return Math.round(thousands * 10) / 10 < TOKENS_PER_THOUSAND
    ? trimmed(thousands, 'k')
    : trimmed(count / TOKENS_PER_MILLION, 'M')
}

export const formatMinutes = (durationMs: number): string => trimmed(durationMs / MILLISECONDS_PER_MINUTE, '')

export const modelLabel = (model: string): string => model.replace(MODEL_PREFIX, '')

export function formatSpendKey(key: string, locale?: Locale): string {
  const tr = createTranslator(locale)
  if (key === UNKNOWN_KEY) {
    return tr('spend.unknownKey')
  }
  if (key === NO_TASK_KEY) {
    return tr('spend.noTaskKey')
  }
  return key
}

export function formatModelKey(key: string, locale?: Locale): string {
  return key === UNKNOWN_KEY ? createTranslator(locale)('spend.unknownKey') : modelLabel(key)
}

export function spendLine(spend: ChangeSpend, locale?: Locale): string {
  const tr = createTranslator(locale)
  const models = spend.byModel
    .slice(0, MODELS_ON_CARD)
    .map((model) => `${formatModelKey(model.key, locale)} ${formatMoney(model.costUsd)}`)
  const hidden = spend.byModel.length - MODELS_ON_CARD
  const parts = [
    formatMoney(spend.total.costUsd),
    ...models,
    ...(hidden > 0 ? [tr('spend.moreModels', { count: hidden })] : [])
  ]
  return tr('spend.cardLine', { parts: parts.join(' · ') })
}
