import { buildCommand } from '../shared/apply'
import { DEFAULT_PROCEDURES, type BoardConfig } from './config'
import { createTranslator, en, type Locale } from '../shared/i18n/index'
import type { CliChangeStatus } from './cli'
import type { PreflightReport } from './preflight'
import { independentPackages, reviewBlockers, type Checkpoint, type ParsedChange, type TaskPackage } from './spec-parser'
import type {
  Count,
  PilotStep,
  ProcedureAction,
  ProcedureId,
  PullRequest,
  Ticket
} from '../shared/protocol'

export interface Entry {
  name: string
  directory: boolean
}

export interface Files {
  list(path: string, options?: { linkedDirectories: boolean }): Promise<Entry[] | null>
  text(path: string): Promise<string | null>
  mtime?(path: string): Promise<number | null>
}

export const ARCHIVE = 'archive'
export const MAX_FILES = 200
const MAX_DEPTH = 6
const SKIP_SPECS = /^skip_specs:\s*true\s*$/m

export const SUPERPOWERS_BLOCK_REASON = en['blockers.superpowers']

const ORCA_OPENSPEC_INIT_PROMPT =
  'Use the orca-openspec skill to prepare OpenSpec in this local integration worktree and stop before creating a change.'
const ORCA_OPENSPEC_PARALLEL_PROMPT =
  'Use the orca-openspec and orchestration skills to dispatch the independent parallel task groups in openspec/changes/{change}/tasks.md across local Orca child worktrees off branch "{branch}", keeping each worker within its declared Files scope, and ask before merging.'
const ORCA_OPENSPEC_FINISH_PROMPT =
  'Use the orca-openspec skill to verify completion, documentation updates and readiness for {change}, then archive {change} on branch "{branch}" before opening the merge request.'

export const isSkipSpecs = (metadataYaml: string | null): boolean => SKIP_SPECS.test(metadataYaml ?? '')

// Count the parsed packages, never the raw markdown: progress and the stage
// must match the task list, which skips fenced examples, HTML comments and the
// Workflow follow-up section.
export function countTasks(packages: TaskPackage[]): Count {
  let done = 0
  let total = 0
  for (const pkg of packages) {
    for (const task of pkg.tasks) {
      total += 1
      if (task.done) {
        done += 1
      }
    }
  }
  return { done, total }
}

export const allTasksComplete = ({ done, total }: Count): boolean => total > 0 && done === total

const PARAGRAPH_BREAK = /^\s*($|[-*+]\s|\d+\.\s|#|>|```)/
const MAX_RESUME_LENGTH = 400

export function resumeLine(markdown: string | null, pattern: RegExp | null): string | null {
  if (!markdown || !pattern) {
    return null
  }
  const lines = markdown.split('\n')
  const start = lines.findIndex((candidate) => pattern.test(candidate))
  if (start === -1) {
    return null
  }
  const following = lines.slice(start + 1)
  const end = following.findIndex((line) => PARAGRAPH_BREAK.test(line))
  const paragraph = [lines[start], ...following.slice(0, end === -1 ? following.length : end)]
    .map((line) => line.trim())
    .join(' ')
  const text = paragraph.replace(pattern, '').trim() || paragraph
  return text.length > MAX_RESUME_LENGTH ? `${text.slice(0, MAX_RESUME_LENGTH - 1)}…` : text
}

export function ticketOf(change: string, config: BoardConfig): Ticket | null {
  const rule = config.ticket
  const match = rule ? rule.pattern.exec(change) : null
  if (!rule || !match) {
    return null
  }
  const key = rule.key.replace(/\$(\d)/g, (_, index: string) => match[Number(index)] ?? '')
  const url = rule.url ? rule.url.replaceAll('{ticket}', encodeURIComponent(key)) : null
  return { key, url }
}

export function pilotStepOf(input: {
  archived: boolean
  status: Pick<CliChangeStatus, 'isPlanningComplete' | 'artifacts'>
  tasks: Count
  pullRequests: PullRequest[] | null
  pullRequestsUnknown: boolean
  // Workers dispatched for the change: they tick nothing in this workspace until their branches merge.
  childWorkers: number
}): PilotStep {
  if (input.archived) {
    return 'verify-finish'
  }
  if (!input.status.artifacts.some((artifact) => artifact.status === 'done')) {
    return 'start'
  }
  if (!input.status.isPlanningComplete) {
    return 'build-plan'
  }
  const merged = input.pullRequests?.some((pr) => pr.state === 'merged')
  if ((allTasksComplete(input.tasks) && !input.pullRequestsUnknown) || merged) {
    return 'verify-finish'
  }
  return input.tasks.done > 0 || input.childWorkers > 0 ? 'apply' : 'review-plan'
}

export function procedureTemplateOf(
  procedure: ProcedureId,
  config: BoardConfig,
  hasOrcaOpenspec: boolean
): string {
  const templates = config.procedures
  switch (procedure) {
    case 'init':
      return hasOrcaOpenspec && templates.init === DEFAULT_PROCEDURES.init ? ORCA_OPENSPEC_INIT_PROMPT : templates.init
    case 'explore':
      return templates.explore
    case 'new':
      return templates.newChange
    case 'continue':
      return templates.continueChange
    case 'propose':
      return templates.propose
    case 'ff':
      return templates.ff
    case 'update':
      return templates.update
    case 'apply':
      return templates.apply
    case 'parallel':
      return hasOrcaOpenspec && templates.parallelDispatch === DEFAULT_PROCEDURES.parallelDispatch
        ? ORCA_OPENSPEC_PARALLEL_PROMPT
        : templates.parallelDispatch
    case 'verify':
      return templates.verify
    case 'finish':
      return hasOrcaOpenspec && templates.finish === DEFAULT_PROCEDURES.finish
        ? ORCA_OPENSPEC_FINISH_PROMPT
        : templates.finish
  }
}

function buildAction(input: {
  id: ProcedureId
  label: string
  tooltip: string
  primary: boolean
  disabledReason?: string | null
  change: string
  ticket: Ticket | null
  artifact?: string | null
  branch: string | null
  config: BoardConfig
  preflight: PreflightReport | null
  agent: string | null
  locale?: Locale
}): ProcedureAction {
  const tr = createTranslator(input.locale)
  const template = procedureTemplateOf(input.id, input.config, input.preflight?.hasOrcaOpenspec === true)
  const built = buildCommand(
    template,
    {
      change: input.change,
      ticket: input.ticket,
      artifact: input.artifact ?? null,
      branch: input.branch ?? 'HEAD'
    },
    input.agent,
    input.locale
  )
  const superpowersBlocked = input.preflight?.superpowers ? tr('blockers.superpowers') : null
  if ('refused' in built) {
    return {
      id: input.id,
      label: input.label,
      tooltip: input.tooltip,
      primary: input.primary,
      disabledReason: superpowersBlocked ?? input.disabledReason ?? built.refused,
      previewCommand: template
    }
  }
  return {
    id: input.id,
    label: input.label,
    tooltip: input.tooltip,
    primary: input.primary,
    disabledReason: superpowersBlocked ?? input.disabledReason ?? null,
    previewCommand: built.text
  }
}

function skillAvailable(preflight: PreflightReport | null, skill: 'new' | 'continue' | 'ff' | 'verify'): boolean {
  if (!preflight || preflight.installedSkills.length === 0) {
    return true
  }
  return preflight.installedSkills.includes(skill)
}

export function emptyStartProcedures(input: {
  hasOpenspecRoot: boolean
  suggestedSlug: string
  ticket: Ticket | null
  branch: string | null
  config: BoardConfig
  preflight: PreflightReport | null
  agent: string | null
  locale?: Locale
}): ProcedureAction[] {
  const tr = createTranslator(input.locale)
  const base = {
    change: input.suggestedSlug,
    ticket: input.ticket,
    branch: input.branch,
    config: input.config,
    preflight: input.preflight,
    agent: input.agent,
    locale: input.locale
  }
  if (!input.hasOpenspecRoot) {
    return [
      buildAction({ ...base, id: 'init', label: tr('procedure.label.init'), tooltip: tr('procedure.tooltip.init'), primary: true }),
      buildAction({
        ...base, id: 'explore', label: tr('procedure.label.exploreStart'), primary: false,
        tooltip: tr('procedure.tooltip.exploreStart'), disabledReason: tr('composer.notInitialized')
      })
    ]
  }
  const actions: ProcedureAction[] = [
    buildAction({ ...base, id: 'explore', label: tr('procedure.label.exploreStart'), tooltip: tr('procedure.tooltip.exploreStart'), primary: true })
  ]
  if (skillAvailable(input.preflight, 'new')) {
    actions.push(buildAction({ ...base, id: 'new', label: tr('procedure.label.newChange'), tooltip: tr('procedure.tooltip.newChange'), primary: false }))
  }
  actions.push(buildAction({ ...base, id: 'propose', label: tr('procedure.label.draftFullPlan'), tooltip: tr('procedure.tooltip.draftFullPlan'), primary: false }))
  return actions
}

export function activeTaskProcedures(input: {
  change: string
  archived: boolean
  step: PilotStep
  status: CliChangeStatus
  tasks: Count
  checkpoints: Checkpoint[]
  parsed: ParsedChange
  ticket: Ticket | null
  branch: string | null
  config: BoardConfig
  preflight: PreflightReport | null
  agent: string | null
  locale?: Locale
}): ProcedureAction[] {
  if (input.archived) {
    return []
  }
  const tr = createTranslator(input.locale)
  const nextReady = input.status.artifacts.find((artifact) => artifact.status === 'ready')?.id ?? null
  const base = {
    change: input.change,
    ticket: input.ticket,
    artifact: nextReady,
    branch: input.branch,
    config: input.config,
    preflight: input.preflight,
    agent: input.agent,
    locale: input.locale
  }
  const [blocking] = reviewBlockers(input.checkpoints, 'apply')
  const parallelBlocker = reviewBlockers(input.checkpoints, 'parallel')[0]?.title ?? null
  const parallelAvailable = !independentPackages(input.parsed.packages).next().done

  switch (input.step) {
    case 'start':
    case 'build-plan': {
      const canContinue = skillAvailable(input.preflight, 'continue') && nextReady !== null
      if (canContinue) {
        const fastId: ProcedureId = skillAvailable(input.preflight, 'ff') ? 'ff' : 'propose'
        return [
          buildAction({
            ...base,
            id: 'continue',
            label: tr('procedure.label.nextArtifact', { artifact: nextReady }),
            tooltip: tr('procedure.tooltip.nextArtifact', { artifact: nextReady }),
            primary: true
          }),
          buildAction({ ...base, id: 'explore', label: tr('procedure.label.exploreClarify'), tooltip: tr('procedure.tooltip.exploreClarify'), primary: false }),
          buildAction({ ...base, id: fastId, label: tr('procedure.label.draftRemainingPlan'), tooltip: tr('procedure.tooltip.draftRemainingPlan'), primary: false })
        ]
      }
      return [
        buildAction({ ...base, id: 'propose', label: tr('procedure.label.draftFullPlan'), tooltip: tr('procedure.tooltip.draftFullPlan'), primary: true }),
        buildAction({ ...base, id: 'explore', label: tr('procedure.label.exploreClarify'), tooltip: tr('procedure.tooltip.exploreClarify'), primary: false })
      ]
    }
    case 'review-plan': {
      if (blocking) {
        return [
          buildAction({ ...base, id: 'update', label: tr('procedure.label.fixPlanIssues'), tooltip: tr('procedure.tooltip.fixPlanIssues'), primary: true }),
          buildAction({
            ...base,
            id: 'apply',
            label: tr('procedure.label.startImplementation'),
            tooltip: tr('procedure.tooltip.startImplementation'),
            primary: false,
            disabledReason: blocking.title
          }),
          buildAction({ ...base, id: 'explore', label: tr('procedure.label.exploreClarify'), tooltip: tr('procedure.tooltip.exploreClarify'), primary: false })
        ]
      }
      const actions: ProcedureAction[] = [
        buildAction({ ...base, id: 'apply', label: tr('procedure.label.startImplementation'), tooltip: tr('procedure.tooltip.startImplementation'), primary: true })
      ]
      if (parallelAvailable) {
        actions.push(
          buildAction({
            ...base,
            id: 'parallel',
            label: tr('procedure.label.dispatchParallel'),
            tooltip: tr('procedure.tooltip.dispatchParallel'),
            primary: false,
            disabledReason: parallelBlocker
          })
        )
      }
      actions.push(
        buildAction({ ...base, id: 'update', label: tr('procedure.label.checkPlanCoherence'), tooltip: tr('procedure.tooltip.checkPlanCoherence'), primary: false }),
        buildAction({ ...base, id: 'explore', label: tr('procedure.label.exploreClarify'), tooltip: tr('procedure.tooltip.exploreClarify'), primary: false })
      )
      return actions
    }
    case 'apply': {
      const actions: ProcedureAction[] = [
        buildAction({
          ...base,
          id: 'apply',
          label: tr('procedure.label.continueImplementation'),
          tooltip: tr('procedure.tooltip.continueImplementation'),
          primary: true,
          disabledReason: blocking?.title ?? null
        })
      ]
      if (parallelAvailable) {
        actions.push(
          buildAction({
            ...base,
            id: 'parallel',
            label: tr('procedure.label.dispatchParallel'),
            tooltip: tr('procedure.tooltip.dispatchParallel'),
            primary: false,
            disabledReason: parallelBlocker
          })
        )
      }
      actions.push(
        buildAction({ ...base, id: 'update', label: tr('procedure.label.reconcilePlan'), tooltip: tr('procedure.tooltip.reconcilePlan'), primary: false })
      )
      return actions
    }
    case 'verify-finish': {
      const actions: ProcedureAction[] = []
      const complete = allTasksComplete(input.tasks)
      if (skillAvailable(input.preflight, 'verify')) {
        actions.push(
          buildAction({ ...base, id: 'verify', label: tr('procedure.label.verifyAgainstSpecs'), tooltip: tr('procedure.tooltip.verifyAgainstSpecs'), primary: complete }),
          buildAction({ ...base, id: 'finish', label: tr('procedure.label.finishAndArchive'), tooltip: tr('procedure.tooltip.finishAndArchive'), primary: !complete })
        )
      } else {
        actions.push(
          buildAction({ ...base, id: 'finish', label: tr('procedure.label.verifyAndArchive'), tooltip: tr('procedure.tooltip.verifyAndArchive'), primary: true })
        )
      }
      if (!complete && input.tasks.total > 0) {
        actions.push(
          buildAction({
            ...base,
            id: 'apply',
            label: tr('procedure.label.continueImplementation'),
            tooltip: tr('procedure.tooltip.continueImplementation'),
            primary: false,
            disabledReason: blocking?.title
          })
        )
      }
      return actions
    }
  }
}

const changesDir = (root: string): string => `${root}/changes`

export async function listChanges(files: Files, root: string): Promise<string[] | null> {
  const entries = await files.list(changesDir(root))
  if (!entries) {
    return null
  }
  return entries
    .filter((entry) => entry.directory && entry.name !== ARCHIVE && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort()
}

export async function listArchivedChanges(files: Files, root: string): Promise<string[]> {
  const entries = await files.list(`${changesDir(root)}/${ARCHIVE}`)
  if (!entries) {
    return []
  }
  return entries
    .filter((entry) => entry.directory && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort()
}

const FIRST_FILES = ['proposal.md', 'design.md', 'tasks.md']

const fileOrder = (a: string, b: string): number => {
  const rank = (path: string): number => {
    const index = FIRST_FILES.indexOf(path)
    return index === -1 ? FIRST_FILES.length : index
  }
  return rank(a) - rank(b) || a.localeCompare(b)
}

interface ChangeFiles {
  files: string[]
  truncated: boolean
  metadataOnly: boolean
}

export async function listDirectoryMarkdownFiles(
  files: Files,
  baseDir: string,
  exclude: string[]
): Promise<ChangeFiles> {
  const found: string[] = []
  let truncated = false
  let metadataOnly = false
  const walk = async (relative: string, depth: number): Promise<void> => {
    const entries = await files.list(relative ? `${baseDir}/${relative}` : baseDir)
    if (!entries) return
    const visible = entries.filter(entry => !entry.name.startsWith('.'))
    if (depth === 0) {
      metadataOnly = visible.length === 0 && entries.some(entry => entry.name === '.openspec.yaml' && !entry.directory)
    }
    for (const entry of visible.sort((a, b) => a.name.localeCompare(b.name))) {
      if (found.length >= MAX_FILES) {
        truncated = true
        return
      }
      const path = relative ? `${relative}/${entry.name}` : entry.name
      if (entry.directory) {
        if (depth < MAX_DEPTH && !exclude.includes(entry.name)) {
          await walk(path, depth + 1)
        }
      } else if (entry.name.endsWith('.md')) {
        found.push(path)
      }
    }
  }
  await walk('', 0)
  return { files: found.sort(fileOrder), truncated, metadataOnly }
}

export async function listChangeFiles(
  files: Files,
  root: string,
  change: string,
  exclude: string[]
): Promise<ChangeFiles> {
  return listDirectoryMarkdownFiles(files, `${changesDir(root)}/${change}`, exclude)
}
