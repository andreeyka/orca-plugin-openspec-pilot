import { assert, test } from 'orca/testing'
import { formatDuration, formatEstimate, roundEstimate } from '../../src/panel/time-format'

const MINUTE = 60_000

test('a duration reads in minutes, then in hours and minutes', () => {
  assert.equal(formatDuration(0), 'under 1 min')
  assert.equal(formatDuration(20_000), 'under 1 min')
  assert.equal(formatDuration(40_000), '1 min')
  assert.equal(formatDuration(24 * MINUTE), '24 min')
  assert.equal(formatDuration(59.4 * MINUTE), '59 min')
  assert.equal(formatDuration(60 * MINUTE), '1 h')
  assert.equal(formatDuration(80 * MINUTE), '1 h 20 min')
  assert.equal(formatDuration(125 * MINUTE), '2 h 5 min')
})

test('durations speak Russian', () => {
  assert.equal(formatDuration(20_000, 'ru'), 'меньше минуты')
  assert.equal(formatDuration(24 * MINUTE, 'ru'), '24 мин')
  assert.equal(formatDuration(80 * MINUTE, 'ru'), '1 ч 20 мин')
})

test('an estimate is rounded to a step that matches its size', () => {
  assert.equal(roundEstimate(10_000), MINUTE)
  assert.equal(roundEstimate(7.4 * MINUTE), 7 * MINUTE)
  assert.equal(roundEstimate(32 * MINUTE), 30 * MINUTE)
  assert.equal(roundEstimate(48 * MINUTE), 50 * MINUTE)
  assert.equal(roundEstimate(58 * MINUTE), 60 * MINUTE)
  assert.equal(roundEstimate(94 * MINUTE), 90 * MINUTE)
})

test('an estimate shows its range only when the rounded ends differ', () => {
  assert.deepEqual(
    formatEstimate({ ms: 50 * MINUTE, lowMs: 35 * MINUTE, highMs: 70 * MINUTE }),
    { value: '~50 min', range: '35 min – 1 h 10 min' }
  )
  assert.deepEqual(
    formatEstimate({ ms: 32 * MINUTE, lowMs: 28 * MINUTE, highMs: 36 * MINUTE }),
    { value: '~30 min', range: '30–35 min' }
  )
  assert.deepEqual(
    formatEstimate({ ms: 4 * MINUTE, lowMs: 4 * MINUTE, highMs: 4 * MINUTE }),
    { value: '~4 min', range: null }
  )
  assert.deepEqual(
    formatEstimate({ ms: 90 * MINUTE, lowMs: 60 * MINUTE, highMs: 130 * MINUTE }, 'ru'),
    { value: '~1 ч 30 мин', range: '1 ч – 2 ч 10 мин' }
  )
  assert.deepEqual(
    formatEstimate({ ms: 20 * MINUTE, lowMs: 12 * MINUTE, highMs: 41 * MINUTE }, 'ru'),
    { value: '~20 мин', range: '10–40 мин' }
  )
})
