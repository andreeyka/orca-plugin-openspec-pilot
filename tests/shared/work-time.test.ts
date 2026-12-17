import { assert, test } from 'orca/testing'
import { MAX_RUN_LINES, OWN_SAMPLE, parseRuns, taskDurations, wantsHistory, workTime } from '../../src/shared/work-time'

const MINUTE = 60_000
const line = (fields: Record<string, unknown>): string => JSON.stringify(fields)
const run = (task: string | null, minutes: number) => ({ task, durationMs: minutes * MINUTE })
const tasks = (states: Record<string, boolean>) => Object.entries(states).map(([id, done]) => ({ id, done }))

test('a run is a line with a duration; anything else is skipped silently', () => {
  const text = [
    line({ task: '1.1', durationMs: 120_000, costUsd: 0.5 }),
    line({ durationMs: 30_000 }),
    line({ task: '', durationMs: 1_000 }),
    line({ task: '1.2', costUsd: 2 }),
    line({ task: '1.2', durationMs: 0 }),
    line({ task: '1.2', durationMs: '5' }),
    '{ broken',
    '',
    '[1, 2]'
  ].join('\n')
  assert.deepEqual(parseRuns(text), [
    { task: '1.1', durationMs: 120_000 },
    { task: null, durationMs: 30_000 },
    { task: null, durationMs: 1_000 }
  ])
  assert.deepEqual(parseRuns(''), [])
})

test('only the last lines of a very long log are read', () => {
  const text = Array.from({ length: MAX_RUN_LINES + 5 }, (_, index) => line({ task: String(index), durationMs: 1 })).join('\n')
  const rows = parseRuns(text)
  assert.equal(rows.length, MAX_RUN_LINES)
  assert.equal(rows[0].task, '5')
})

test('the runs of one task add up, and a run without a task belongs to none', () => {
  const totals = taskDurations([run('1.1', 2), run('1.1', 3), run(null, 10), run('1.2', 4)])
  assert.deepEqual([...totals], [['1.1', 5 * MINUTE], ['1.2', 4 * MINUTE]])
})

test('the open tasks are estimated at the mean time of the finished ones', () => {
  const time = workTime({
    rows: [run('1.1', 6), run('1.2', 8), run('1.3', 10), run('2.1', 3), run(null, 2)],
    tasks: tasks({ '1.1': true, '1.2': true, '1.3': true, '2.1': false, '2.2': false, '2.3': false, '2.4': false }),
    history: [100 * MINUTE]
  })
  // Three finished tasks are enough: other changes are left out, and so is the unfinished 2.1.
  assert.equal(time.spentMs, 29 * MINUTE)
  assert.equal(time.remainingTasks, 4)
  assert.equal(time.estimate?.ms, 32 * MINUTE)
  // One standard deviation of the sum: 2 min per task, times the square root of four tasks.
  assert.equal(time.estimate?.lowMs, 28 * MINUTE)
  assert.equal(time.estimate?.highMs, 36 * MINUTE)
})

test('other changes fill in while the change has too few finished tasks of its own', () => {
  const own = { rows: [run('1.1', 4)], tasks: tasks({ '1.1': true, '1.2': false }) }
  assert.equal(OWN_SAMPLE, 3)
  assert.equal(wantsHistory(own.rows, own.tasks), true)
  assert.equal(workTime({ ...own, history: [8 * MINUTE] }).estimate?.ms, 6 * MINUTE)
  assert.deepEqual(workTime({ ...own, history: [] }).estimate, { ms: 4 * MINUTE, lowMs: 4 * MINUTE, highMs: 4 * MINUTE })

  const fresh = { rows: [], tasks: tasks({ '1.1': false, '1.2': false }) }
  assert.equal(wantsHistory(fresh.rows, fresh.tasks), true)
  assert.equal(workTime({ ...fresh, history: [5 * MINUTE, 7 * MINUTE] }).estimate?.ms, 12 * MINUTE)
  assert.deepEqual(workTime({ ...fresh, history: [] }), { spentMs: 0, remainingTasks: 2, estimate: null })
})

test('the range stays between the fastest and the slowest task seen', () => {
  const time = workTime({
    rows: [run('1.1', 2), run('1.2', 30)],
    tasks: tasks({ '1.1': true, '1.2': true, '1.3': false }),
    history: []
  })
  assert.deepEqual(time.estimate, { ms: 16 * MINUTE, lowMs: 2 * MINUTE, highMs: 30 * MINUTE })
})

test('a finished change has time spent and nothing left to estimate', () => {
  const done = { rows: [run('1.1', 5), run('1.2', 7)], tasks: tasks({ '1.1': true, '1.2': true }) }
  assert.equal(wantsHistory(done.rows, done.tasks), false)
  assert.deepEqual(workTime({ ...done, history: [9 * MINUTE] }), { spentMs: 12 * MINUTE, remainingTasks: 0, estimate: null })
})

test('a task without a number is still open work, and a finished one without a run is not a sample', () => {
  const time = workTime({
    rows: [run('1.1', 6)],
    tasks: [{ id: '1.1', done: true }, { id: '1.2', done: true }, { id: null, done: false }],
    history: []
  })
  assert.equal(time.remainingTasks, 1)
  assert.equal(time.estimate?.ms, 6 * MINUTE)
})
