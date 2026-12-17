import { assert, test } from 'orca/testing'
import type { PilotStep, ProcedureId } from '../protocol'
import { createTranslator, DEFAULT_LOCALE, en, resolveLocale, ru, SUPPORTED_LOCALES, t, type MessageKey } from './index'

const ALL_STEPS: PilotStep[] = ['start', 'build-plan', 'review-plan', 'apply', 'verify-finish']
const ALL_PROCEDURES: ProcedureId[] = [
  'init',
  'explore',
  'new',
  'continue',
  'propose',
  'ff',
  'update',
  'apply',
  'parallel',
  'verify',
  'finish'
]
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/

function baseKeysOf(dict: Record<string, string>): string[] {
  return [...new Set(Object.keys(dict).map((key) => key.replace(PLURAL_SUFFIX, '')))].sort()
}

function placeholdersOf(text: string): string[] {
  return [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))].sort()
}

test('resolveLocale matches Russian BCP-47 tags and falls back to English for unsupported or empty values', () => {
  assert.equal(DEFAULT_LOCALE, 'en')
  assert.deepEqual(SUPPORTED_LOCALES, ['en', 'ru'])

  assert.equal(resolveLocale('ru'), 'ru')
  assert.equal(resolveLocale('ru-RU'), 'ru')
  assert.equal(resolveLocale('RU-by'), 'ru')
  assert.equal(resolveLocale('ru_RU'), 'ru')
  assert.equal(resolveLocale('  ru-KZ  '), 'ru')

  assert.equal(resolveLocale('en'), 'en')
  assert.equal(resolveLocale('en-US'), 'en')
  assert.equal(resolveLocale('de-DE'), 'en')
  assert.equal(resolveLocale('zh-CN'), 'en')
  assert.equal(resolveLocale('run'), 'en')
  assert.equal(resolveLocale(''), 'en')
  assert.equal(resolveLocale(undefined), 'en')
  assert.equal(resolveLocale(null), 'en')
})

test('t formats Russian plural forms with Intl.PluralRules for singular, few, many, and teen exceptions', () => {
  const runs = (count: number) => t('ru', 'spend.totalCostInRuns', { cost: '$1.00', count })
  assert.equal(runs(0), '$1.00 за 0 запусков')
  assert.equal(runs(1), '$1.00 за 1 запуск')
  assert.equal(runs(2), '$1.00 за 2 запуска')
  assert.equal(runs(4), '$1.00 за 4 запуска')
  assert.equal(runs(5), '$1.00 за 5 запусков')
  assert.equal(runs(11), '$1.00 за 11 запусков')
  assert.equal(runs(12), '$1.00 за 12 запусков')
  assert.equal(runs(14), '$1.00 за 14 запусков')
  assert.equal(runs(21), '$1.00 за 21 запуск')
  assert.equal(runs(22), '$1.00 за 22 запуска')
  assert.equal(runs(25), '$1.00 за 25 запусков')
  assert.equal(runs(111), '$1.00 за 111 запусков')

  assert.equal(t('ru', 'taskCard.tasksProgress', { done: 1, total: 1, count: 1 }), '1 из 1 задачи')
  assert.equal(t('ru', 'taskCard.tasksProgress', { done: 2, total: 4, count: 4 }), '2 из 4 задач')
  assert.equal(t('ru', 'pullRequests.mergedCount', { count: 1 }), '1 влит')
  assert.equal(t('ru', 'pullRequests.mergedCount', { count: 3 }), '3 влито')
})

test('Russian dictionary uses hybrid OpenSpec terminology and compact five-stage labels', () => {
  const tr = createTranslator('ru-RU')
  assert.deepEqual(
    ALL_STEPS.map((step) => tr(`steps.${step}`)),
    ['Постановка', 'План', 'Ревью плана', 'Код', 'Приёмка']
  )
  assert.equal(tr('tasksTab.covers', { items: 'cap/Req' }), 'Покрывает: cap/Req')
  assert.equal(tr('tasksTab.files', { items: 'src/a.ts' }), 'Файлы: src/a.ts')
  assert.equal(tr('tasksTab.dependsOn', { items: '1' }), 'Зависит от: 1')
  assert.equal(tr('procedure.label.nextArtifact', { artifact: 'specs' }), 'Следующий артефакт: specs')
  assert.equal(tr('pullRequests.summary', { parts: '1 влит' }), 'PR / MR: 1 влит')
  assert.match(tr('blockers.superpowers'), /Superpowers/)
  assert.match(tr('blockers.superpowers'), /OpenSpec Pilot/)
})

test('every procedure and stage provides non-empty human-readable tooltips in English and Russian', () => {
  for (const locale of SUPPORTED_LOCALES) {
    const tr = createTranslator(locale)
    for (const step of ALL_STEPS) {
      assert.ok(tr(`steps.${step}`).length > 0)
      assert.ok(tr(`stageHeading.${step}`).length > 0)
    }
    for (const procedure of ALL_PROCEDURES) {
      const tip = tr(`procedure.defaultTooltip.${procedure}` as MessageKey)
      assert.ok(tip.length > 10, `expected descriptive tooltip for ${locale}:${procedure}`)
      assert.equal(tip.startsWith('Preview '), false)
    }
    assert.ok(tr('procedure.tooltip.nextArtifact', { artifact: 'design' }).includes('design'))
    assert.ok(tr('header.refreshTooltip').length > 10)
    assert.ok(tr('header.spendTooltip').length > 10)
    assert.ok(tr('review.reconcileTooltip').length > 10)
    assert.ok(tr('tasksTab.runTaskTooltip').length > 10)
  }
})

test('en.json and ru.json have complete key parity, matching placeholders, and Russian plural forms', () => {
  const enDict = en as Record<string, string>
  const ruDict = ru as Record<string, string>
  assert.deepEqual(baseKeysOf(ruDict), baseKeysOf(enDict))

  for (const [ruKey, ruValue] of Object.entries(ruDict)) {
    const baseKey = ruKey.replace(PLURAL_SUFFIX, '')
    const enValue = enDict[ruKey] ?? enDict[baseKey]
    assert.ok(enValue !== undefined, `missing English source for ${ruKey}`)
    assert.deepEqual(placeholdersOf(ruValue), placeholdersOf(enValue), `placeholder mismatch for ${ruKey}`)
  }

  for (const pluralBase of ['spend.totalCostInRuns', 'taskCard.tasksProgress', 'pullRequests.mergedCount', 'pullRequests.closedCount', 'artifact.showFiles']) {
    for (const form of ['one', 'few', 'many', 'other']) {
      assert.ok(typeof ruDict[`${pluralBase}_${form}`] === 'string', `missing ru plural form ${pluralBase}_${form}`)
    }
  }
})
