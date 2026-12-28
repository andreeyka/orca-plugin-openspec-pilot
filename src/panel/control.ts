import type { IconName } from 'orca'
import type { Controls } from './surface'
import { allTasksComplete } from '../openspec/changes'
import { reviewBlockers, scenarioCount } from '../openspec/spec-parser'
import { en, type Locale, type Translate } from '../shared/i18n/index'
import type {
  ActiveTaskView,
  AgentState,
  ChatAttention,
  PilotStep,
  ProcedureAction,
  ProcedureId,
  WorkspaceSnapshot
} from '../shared/protocol'

// Reserve each locale's longest word and completion mark. The bar insets leave the full 296 px for captions at 320 px.
export const PILOT_STEPS: { step: PilotStep; index: number; label: string; minWidth: Record<Locale, number> }[] = [
  { step: 'start', index: 1, label: en['steps.start'], minWidth: { en: 52, ru: 85 } },
  { step: 'build-plan', index: 2, label: en['steps.build-plan'], minWidth: { en: 43, ru: 48 } },
  { step: 'review-plan', index: 3, label: en['steps.review-plan'], minWidth: { en: 53, ru: 50 } },
  { step: 'apply', index: 4, label: en['steps.apply'], minWidth: { en: 75, ru: 40 } },
  { step: 'verify-finish', index: 5, label: en['steps.verify-finish'], minWidth: { en: 50, ru: 68 } }
]

export const PROCEDURE_ICON: Record<ProcedureId, IconName> = {
  init: 'rocket',
  explore: 'lightbulb',
  new: 'add',
  continue: 'next',
  propose: 'file-text',
  ff: 'zap',
  update: 'refresh',
  apply: 'play',
  parallel: 'layers',
  verify: 'check',
  finish: 'flag'
}

export type Material = 'documents' | 'specs' | 'tasks' | 'review' | 'workers' | 'requests'

export interface ControlActions {
  main?: ProcedureAction
  others: ProcedureAction[]
}

// Select from the worker's actual procedures. A suggestion never changes which procedures are legal.
export function controlActions(snap: WorkspaceSnapshot): ControlActions {
  const task = snap.task
  const actions = task?.procedures ?? snap.emptyStart?.procedures ?? []
  if (snap.workspaceSealed || task?.archived) return { others: [] }
  if (snap.pendingPlan) return { others: actions }
  const available = actions.filter(action => !action.disabledReason)
  const step = task?.step ?? 'start'
  const preferred =
    step === 'start' || step === 'build-plan'
      ? available.find(action => action.id === 'ff' || action.id === 'propose')
      : step === 'verify-finish'
        ? available.find(action => action.id === 'verify')
        : task && reviewBlockers(task.checkpoints, 'apply').length
          ? available.find(action => action.id === 'update')
          : undefined
  const main = preferred ?? available.find(action => action.primary)
  return { main, others: actions.filter(action => action !== main) }
}

export function controlLabel(action: ProcedureAction, snap: WorkspaceSnapshot, tr: Translate): string {
  switch (action.id) {
    case 'propose':
    case 'ff':
      if (snap.pendingPlan) return tr('control.repeatPlan')
      return tr(snap.task?.step === 'build-plan' ? 'control.fill' : 'control.propose')
    case 'init':
    case 'update':
    case 'explore':
    case 'verify':
    case 'finish':
      return tr(`control.${action.id}`)
    default:
      return action.label
  }
}

function documents(task: ActiveTaskView) {
  const required = task.artifacts.filter(artifact => artifact.status !== 'skipped')
  return { done: required.filter(artifact => artifact.status === 'done').length, total: required.length }
}

function stageSummary(snap: WorkspaceSnapshot, tr: Translate): string {
  const { task, emptyStart } = snap
  if (snap.workspaceSealed || task?.archived) return snap.sealedNotice ?? tr('taskCard.sealedCompletedBody')
  if (snap.pendingPlan) return tr('control.planPending')
  if (emptyStart) return tr(emptyStart.hasOpenspecRoot ? 'control.startHint' : 'control.setupHint')
  if (!task) return tr('control.noTask')
  switch (task.step) {
    case 'review-plan': {
      const requirements = task.parsed.requirements.length
      const scenarios = scenarioCount(task.parsed)
      return `${requirements} ${tr('specsTab.requirements', { count: requirements })} · ${scenarios} ${tr('specsTab.scenarios', { count: scenarios })}`
    }
    case 'verify-finish':
      return allTasksComplete(task.tasks)
        ? tr('taskCard.readyForVerification')
        : tr('control.completion', { ...task.tasks })
    case 'apply':
      return tr('control.completion', { ...task.tasks })
    case 'start':
    case 'build-plan':
      return tr('control.planning', documents(task))
  }
}

export interface MaterialRow {
  id: Material
  label: string
  icon: IconName
  counter?: string
  warning?: boolean
}

export function materialRows(task: ActiveTaskView, requestLabel: string, tr: Translate): MaterialRow[] {
  const rows: MaterialRow[] = []
  const artifacts = documents(task)
  if (artifacts.done || task.artifacts.some(artifact => artifact.files.length)) {
    rows.push({ id: 'documents', icon: 'folder', label: tr('control.docs'), counter: tr('control.counter', artifacts) })
  }
  if (task.parsed.requirements.length) {
    rows.push({
      id: 'specs',
      icon: 'book',
      label: tr('artifact.label.specs'),
      counter: String(task.parsed.requirements.length)
    })
  }
  if (task.tasks.total) {
    rows.push({
      id: 'tasks',
      icon: 'check',
      label: tr('taskCard.tasksTab'),
      counter: tr('control.counter', { ...task.tasks })
    })
  }
  if (task.checkpoints.length || task.step === 'review-plan') {
    const warning = task.strictValidation !== 'passed' || task.checkpoints.some(point => point.tone === 'warning')
    const result =
      task.strictValidation === 'passed'
        ? 'control.noFindings'
        : task.strictValidation === 'failed'
          ? 'control.failed'
          : 'control.unchecked'
    rows.push({
      id: 'review',
      icon: warning ? 'warning' : 'check',
      label: tr('control.review'),
      counter: task.checkpoints.length ? String(task.checkpoints.length) : tr(result),
      warning
    })
  }
  if (task.childWorkers.length) {
    rows.push({ id: 'workers', icon: 'agent', label: tr('taskCard.workersTab', { count: task.childWorkers.length }) })
  }
  if (task.pullRequests?.length) rows.push({ id: 'requests', icon: 'branch', label: requestLabel })
  return rows
}

export function controlViews<N>(ui: Controls<N>) {
  const { Badge, Box, Button, Callout, Card, Heading, List, ListItem, Progress, Row, Spinner, Stack, Text } = ui
  function Stage({ snap, tr }: { snap: WorkspaceSnapshot; tr: Translate }) {
    const step = snap.task?.step ?? 'start'
    const completed = snap.workspaceSealed || snap.task?.archived
    const index = completed ? PILOT_STEPS.length : PILOT_STEPS.findIndex(entry => entry.step === step) + 1
    return Box(
      { key: 'stage', border: true, background: 'card', radius: 'lg', padding: 'lg', gap: 'sm' },
      Row(
        { gap: 'sm', align: 'center', justify: 'between' },
        Text({ muted: true, size: 'xs', weight: 'semibold' }, tr('control.stage', { index, total: PILOT_STEPS.length })),
        Box(
          { key: 'stage-track', width: '48%', maxWidth: 196, columns: 5, gap: 'xs', align: 'center' },
          PILOT_STEPS.map(entry => {
            const past = entry.index < index
            return entry.index === index
              ? Progress({ key: entry.step, label: tr(`steps.${entry.step}`), labelHidden: true, value: 100 })
              : Box({
                  key: entry.step,
                  height: 6,
                  radius: 'full',
                  border: past ? 'success' : false,
                  background: past ? 'success' : 'muted'
                })
          })
        )
      ),
      Stack(
        { gap: 'xs' },
        Heading({ level: 1 }, tr(completed ? 'control.archiveDone' : `steps.${step}`)),
        Text({ size: 'sm', muted: true }, stageSummary(snap, tr))
      )
    )
  }

  // The summary owns the status. Expand the same card only when there is something to read or answer.
  function agentActivity(state: AgentState | null | undefined, attention: ChatAttention | undefined, tr: Translate) {
    if (!state) return { status: null, detail: null, needsInput: false }
    if (state === 'working') {
      return { status: Spinner({ key: 'agent-status', label: tr('control.busy') }), detail: null, needsInput: false }
    }
    if (state === 'done') {
      return {
        status: Text({ key: 'agent-status', size: 'xs', tone: 'success' }, `● ${tr('control.idle')}`),
        needsInput: false,
        detail:
          attention?.kind === 'reply'
            ? Stack(
                { key: 'question', gap: 'xs' },
                Text({ size: 'xs', muted: true }, tr('control.replyQuestion')),
                Text({ size: 'md' }, attention.text)
              )
            : null
      }
    }
    const question = attention?.kind === 'question'
    const approval = attention?.kind === 'approval'
    const label = tr(question ? 'control.question' : approval ? 'control.permission' : 'control.blocked')
    const hint = tr(question ? 'control.answerInChat' : approval ? 'control.permissionBody' : 'control.blockedDetail')
    return {
      status: Text({ key: 'agent-status', size: 'xs', tone: 'warning' }, `● ${label}`),
      needsInput: true,
      detail: Callout(
        { key: 'request', tone: 'warning' },
        question && attention.text ? Text({ size: 'md' }, attention.text) : null,
        Text({ size: 'sm', muted: true }, hint)
      )
    }
  }

  function NextAction({
    snap,
    main,
    blocker,
    onPrepare,
    tr
  }: {
    snap: WorkspaceSnapshot
    main?: ProcedureAction
    blocker: string | null
    onPrepare: (action: ProcedureAction) => void
    tr: Translate
  }) {
    const { task } = snap
    if (snap.workspaceSealed || task?.archived) return null
    const issue =
      task && (task.step === 'review-plan' || task.step === 'apply')
        ? reviewBlockers(task.checkpoints, 'apply')[0]
        : undefined
    const validation =
      task?.step === 'review-plan' && task.strictValidation !== 'passed'
        ? tr(`control.validation.${task.strictValidation}`)
        : null
    if (!main && !issue && !validation && !blocker) return null
    return Stack(
      { gap: 'sm', align: 'stretch' },
      issue
        ? Callout({ tone: 'warning', title: issue.title }, issue.detail)
        : validation
          ? Text({ size: 'sm', tone: 'warning' }, validation)
          : null,
      blocker && blocker !== validation ? Text({ tone: 'warning', size: 'sm' }, blocker) : null,
      main
        ? Button(
            {
              variant: 'solid',
              key: 'primary',
              tone: blocker ? 'neutral' : 'accent',
              disabled: !!blocker,
              tooltip: blocker ?? main.tooltip,
              onPress: () => onPrepare(main)
            },
            `${controlLabel(main, snap, tr)}…`
          )
        : null
    )
  }

  function Materials({ rows, onOpen, tr }: { rows: MaterialRow[]; onOpen: (id: Material) => void; tr: Translate }) {
    if (!rows.length) return null
    const label = tr('control.materials')
    return Card(
      { key: 'materials' },
      Heading({ level: 2 }, label),
      List(
        { label },
        rows.map(row =>
          ListItem(
            { key: row.id, icon: row.icon, onPress: () => onOpen(row.id) },
            Box(
              { direction: 'row', justify: 'between', align: 'center', gap: 'xs', paddingY: 'xs', grow: true },
              Text({ weight: 'medium', size: 'sm' }, row.label),
              Row(
                { align: 'center', gap: 'xs' },
                row.warning ? Badge({ tone: 'warning' }, row.counter) : Text({ size: 'xs' }, row.counter),
                Text({ muted: true }, '›')
              )
            )
          )
        )
      )
    )
  }

  return { Stage, agentActivity, NextAction, Materials }
}
