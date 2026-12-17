import type { WorkEstimate, WorkTime } from './protocol'

export const MAX_RUN_LINES = 20_000
// With this many finished tasks of its own, a change is estimated from itself alone.
export const OWN_SAMPLE = 3

export interface RunRow {
  task: string | null
  durationMs: number
}

export interface TaskState {
  id: string | null
  done: boolean
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function rowOf(raw: Record<string, unknown>): RunRow | null {
  const { durationMs, task } = raw
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs <= 0) {
    return null
  }
  return { task: typeof task === 'string' && task !== '' ? task : null, durationMs }
}

// One JSON object per line; a line that is not a run with a duration is skipped.
export function parseRuns(text: string): RunRow[] {
  const lines = text.split('\n')
  const rows: RunRow[] = []
  for (const line of lines.length > MAX_RUN_LINES ? lines.slice(-MAX_RUN_LINES) : lines) {
    if (line.trim() === '') {
      continue
    }
    let raw: unknown
    try {
      raw = JSON.parse(line)
    } catch {
      continue
    }
    const row = isObject(raw) ? rowOf(raw) : null
    if (row) {
      rows.push(row)
    }
  }
  return rows
}

// What each task took in all its runs together. Runs that name no task are left out.
export function taskDurations(rows: RunRow[]): Map<string, number> {
  const totals = new Map<string, number>()
  for (const row of rows) {
    if (row.task !== null) {
      totals.set(row.task, (totals.get(row.task) ?? 0) + row.durationMs)
    }
  }
  return totals
}

function finishedDurations(rows: RunRow[], tasks: TaskState[]): number[] {
  const totals = taskDurations(rows)
  return tasks.flatMap((task) => {
    const total = task.done && task.id !== null ? totals.get(task.id) : undefined
    return total === undefined ? [] : [total]
  })
}

const openTasks = (tasks: TaskState[]): number => tasks.filter((task) => !task.done).length

// Other changes are read only while this one has open tasks and too few finished ones to go by.
export function wantsHistory(rows: RunRow[], tasks: TaskState[]): boolean {
  return openTasks(tasks) > 0 && finishedDurations(rows, tasks).length < OWN_SAMPLE
}

// The open tasks at the mean time of a finished one. The range is one standard deviation of
// that sum, kept between the fastest and the slowest task seen.
function estimateOf(sample: number[], remaining: number): WorkEstimate | null {
  if (remaining === 0 || sample.length === 0) {
    return null
  }
  const mean = sample.reduce((sum, value) => sum + value, 0) / sample.length
  const variance = sample.length > 1
    ? sample.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (sample.length - 1)
    : 0
  const ms = mean * remaining
  const spread = Math.sqrt(variance * remaining)
  return {
    ms: Math.round(ms),
    lowMs: Math.round(Math.max(ms - spread, Math.min(...sample) * remaining)),
    highMs: Math.round(Math.min(ms + spread, Math.max(...sample) * remaining))
  }
}

export function workTime(input: { rows: RunRow[]; tasks: TaskState[]; history: number[] }): WorkTime {
  const own = finishedDurations(input.rows, input.tasks)
  const remainingTasks = openTasks(input.tasks)
  return {
    spentMs: input.rows.reduce((sum, row) => sum + row.durationMs, 0),
    remainingTasks,
    estimate: estimateOf(own.length >= OWN_SAMPLE ? own : [...own, ...input.history], remainingTasks)
  }
}
