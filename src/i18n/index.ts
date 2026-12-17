import en from './en.json' with { type: 'json' }
import ru from './ru.json' with { type: 'json' }

export type Locale = 'en' | 'ru'
export type MessageKey = keyof typeof en
export type MessageParams = Record<string, string | number>
export type Translate = (key: MessageKey, params?: MessageParams) => string

export const DEFAULT_LOCALE: Locale = 'en'
export const SUPPORTED_LOCALES: readonly Locale[] = ['en', 'ru']

const LOCALE_MATCHERS: readonly { match: RegExp; locale: Locale }[] = [
  { match: /^ru(?:[-_]|$)/i, locale: 'ru' },
  { match: /^en(?:[-_]|$)/i, locale: 'en' }
]

const CATALOG: Record<Locale, Record<string, string>> = { en, ru }

const PLURAL_RULES: Record<Locale, Intl.PluralRules> = {
  en: new Intl.PluralRules('en'),
  ru: new Intl.PluralRules('ru')
}

export function resolveLocale(raw?: string | null): Locale {
  const trimmed = raw?.trim() ?? ''
  if (!trimmed) {
    return DEFAULT_LOCALE
  }
  for (const entry of LOCALE_MATCHERS) {
    if (entry.match.test(trimmed)) {
      return entry.locale
    }
  }
  return DEFAULT_LOCALE
}

export function t(locale: Locale | string | null | undefined, key: MessageKey, params?: MessageParams): string {
  const resolved = resolveLocale(locale)
  const dict = CATALOG[resolved]
  const fallback = CATALOG[DEFAULT_LOCALE]
  let template: string | undefined
  if (params && typeof params.count === 'number') {
    const form = PLURAL_RULES[resolved].select(params.count)
    template =
      dict[`${key}_${form}`] ??
      dict[`${key}_other`] ??
      dict[key] ??
      fallback[`${key}_${PLURAL_RULES[DEFAULT_LOCALE].select(params.count)}`] ??
      fallback[`${key}_other`] ??
      fallback[key]
  } else {
    template = dict[key] ?? fallback[key]
  }
  if (!template) {
    return key
  }
  if (!params) {
    return template
  }
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
  )
}

export function createTranslator(locale?: Locale | string | null): Translate {
  const resolved = resolveLocale(locale)
  return (key, params) => t(resolved, key, params)
}

export { en, ru }
