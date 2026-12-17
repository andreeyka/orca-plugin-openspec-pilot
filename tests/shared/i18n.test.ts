import { assert, test } from 'orca/testing'
import type { PilotStep, ProcedureId } from '../../src/shared/protocol'
import { createTranslator, DEFAULT_LOCALE, en, resolveLocale, ru, SUPPORTED_LOCALES, t, type MessageKey } from '../../src/shared/i18n/index'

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
  const counted = (count: number) => `${count} ${t('ru', 'specsTab.requirements', { count })}`
  assert.equal(counted(0), '0 требований')
  assert.equal(counted(1), '1 требование')
  assert.equal(counted(2), '2 требования')
  assert.equal(counted(4), '4 требования')
  assert.equal(counted(5), '5 требований')
  assert.equal(counted(11), '11 требований')
  assert.equal(counted(12), '12 требований')
  assert.equal(counted(14), '14 требований')
  assert.equal(counted(21), '21 требование')
  assert.equal(counted(22), '22 требования')
  assert.equal(counted(25), '25 требований')
  assert.equal(counted(111), '111 требований')
  assert.equal(t('ru', 'verdict.attention', { count: 1 }), 'требует внимания')
  assert.equal(t('ru', 'verdict.attention', { count: 3 }), 'требуют внимания')
  assert.equal(t('en', 'verdict.attention', { count: 1 }), 'needs attention')
  assert.equal(t('en', 'verdict.attention', { count: 3 }), 'need attention')

  assert.equal(t('en', 'taskCard.tasksProgress', { done: 1, total: 1, count: 1 }), '1 of 1 task')
  assert.equal(t('en', 'taskCard.tasksProgress', { done: 2, total: 4, count: 4 }), '2 of 4 tasks')
  assert.equal(t('ru', 'taskCard.tasksProgress', { done: 1, total: 1, count: 1 }), '1 из 1 задачи')
  assert.equal(t('ru', 'taskCard.tasksProgress', { done: 2, total: 4, count: 4 }), '2 из 4 задач')
  assert.equal(t('ru', 'requestsTab.open', { count: 1 }), 'Открыт')
  assert.equal(t('ru', 'requestsTab.open', { count: 3 }), 'Открыты')
  assert.equal(t('ru', 'requestsTab.open', { count: 21 }), 'Открыт')
  assert.equal(t('en', 'requestsTab.open', { count: 3 }), 'Open')
})

test('Russian dictionary uses hybrid OpenSpec terminology and compact five-stage labels', () => {
  const tr = createTranslator('ru-RU')
  assert.deepEqual(
    ALL_STEPS.map((step) => tr(`steps.${step}`)),
    ['Постановка', 'План', 'Ревью плана', 'Код', 'Приёмка']
  )
  assert.equal(tr('procedure.label.nextArtifact', { artifact: 'specs' }), 'Следующий артефакт: specs')
  assert.equal(tr('taskCard.mergeRequestsTab', { count: 2 }), 'MR (2)')
  assert.equal(tr('taskCard.pullRequestsTab', { count: 1 }), 'PR (1)')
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
    assert.ok(tr('verdict.openTooltip').length > 10)
    assert.ok(tr('review.reconcileTooltip').length > 10)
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

  const pluralBases = [...new Set([...Object.keys(enDict), ...Object.keys(ruDict)].filter((key) => PLURAL_SUFFIX.test(key)).map((key) => key.replace(PLURAL_SUFFIX, '')))].sort()
  assert.ok(pluralBases.includes('review.blockers'))
  assert.ok(pluralBases.includes('workersTab.waiting'))
  assert.ok(pluralBases.includes('workersTab.working'))
  assert.ok(pluralBases.includes('requestsTab.open'))
  for (const pluralBase of pluralBases) {
    for (const form of ['one', 'few', 'many', 'other']) {
      assert.ok(typeof ruDict[`${pluralBase}_${form}`] === 'string', `missing ru plural form ${pluralBase}_${form}`)
    }
  }
})
