import { buildCommand } from './apply'
import { DEFAULT_PROCEDURES, type BoardConfig } from './config'
import { createTranslator, en, type Locale } from './i18n/index'
import type { CliChangeStatus } from './openspec-cli'
import type { PreflightReport } from './preflight'
import type { Checkpoint, ParsedChange, TaskPackage } from './spec-parser'
import type {
  Count,
  PilotStep,
  ProcedureAction,
  ProcedureId,
  PullRequest,
  Ticket
} from './protocol'

export interface TaskItem {
  text: string
  done: boolean
}

export interface TaskSection {
  title: string
  tasks: TaskItem[]
}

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
const TASK_LINE = /^\s*[-*]\s+\[([ xX])\]/gm
const SKIP_SPECS = /^skip_specs:\s*true\s*$/m

const HEADING = /^#{1,6}\s+(.+?)\s*#*\s*$/
const TASK = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/
const WORKFLOW_FOLLOW_UP = /^workflow\s+follow-?up$/i

export const SUPERPOWERS_BLOCK_REASON = en['blockers.superpowers']

const ORCA_OPENSPEC_INIT_PROMPT =
  'Use the orca-openspec skill to prepare OpenSpec in this local integration worktree and stop before creating a change.'
const ORCA_OPENSPEC_PARALLEL_PROMPT =
  'Use the orca-openspec and orchestration skills to dispatch the independent parallel task groups in openspec/changes/{change}/tasks.md across local Orca child worktrees off branch "{branch}", keeping each worker within its declared Files scope, and ask before merging.'
const ORCA_OPENSPEC_FINISH_PROMPT =
  'Use the orca-openspec skill to verify completion, documentation updates and readiness for {change}, then archive {change} on branch "{branch}" before opening the merge request.'

export const isSkipSpecs = (metadataYaml: string | null): boolean => SKIP_SPECS.test(metadataYaml ?? '')

export function taskSections(markdown: string): TaskSection[] {
  const sections: TaskSection[] = [{ title: '', tasks: [] }]
  let skipSection = false
  for (const line of markdown.split('\n')) {
    const heading = HEADING.exec(line)
    const task = TASK.exec(line)
    if (heading) {
      skipSection = WORKFLOW_FOLLOW_UP.test(heading[1])
      if (!skipSection) {
        sections.push({ title: heading[1], tasks: [] })
      }
    } else if (task && !skipSection) {
      sections[sections.length - 1].tasks.push({ text: task[2].trim(), done: task[1] !== ' ' })
    }
  }
  return sections.filter((section) => section.tasks.length > 0)
}

export function countTasks(markdown: string): Count {
  let done = 0
  let total = 0
  for (const match of markdown.matchAll(TASK_LINE)) {
    total += 1
    if (match[1] !== ' ') {
      done += 1
    }
  }
  return { done, total }
}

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
  isPlanningComplete: boolean
  tasks: Count
  pullRequests: PullRequest[] | null
  pullRequestsUnknown: boolean
}): PilotStep {
  if (input.archived) {
    return 'verify-finish'
  }
  if (!input.isPlanningComplete) {
    return 'build-plan'
  }
  const prs = input.pullRequests ?? []
  const hasOpenOrMergedPr = prs.some((pr) => pr.state === 'open' || pr.state === 'merged')
  const allTicked = input.tasks.total > 0 && input.tasks.done === input.tasks.total
  if ((allTicked && !input.pullRequestsUnknown) || hasOpenOrMergedPr) {
    return 'verify-finish'
  }
  return input.tasks.done > 0 ? 'apply' : 'review-plan'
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

function countIndependentOpenPackages(packages: TaskPackage[]): number {
  const candidates = packages.filter(
    (pkg) => pkg.files.length > 0 && (pkg.tasks.length === 0 || pkg.tasks.some((task) => !task.done))
  )
  if (candidates.length < 2) {
    return 0
  }
  const byIndex = new Map<number, TaskPackage>()
  for (const pkg of packages) {
    if (pkg.index !== null) {
      byIndex.set(pkg.index, pkg)
    }
  }
  const reaches = (from: TaskPackage, targetIndex: number, seen = new Set<number>()): boolean => {
    for (const dep of from.dependsOn) {
      const parsed = Number(dep)
      if (!Number.isInteger(parsed) || seen.has(parsed)) {
        continue
      }
      if (parsed === targetIndex) {
        return true
      }
      seen.add(parsed)
      const next = byIndex.get(parsed)
      if (next && reaches(next, targetIndex, seen)) {
        return true
      }
    }
    return false
  }
  let independentPairs = 0
  for (let i = 0; i < candidates.length; i += 1) {
    for (let j = i + 1; j < candidates.length; j += 1) {
      const a = candidates[i]
      const b = candidates[j]
      const aReachesB = b.index !== null && reaches(a, b.index)
      const bReachesA = a.index !== null && reaches(b, a.index)
      if (!aReachesB && !bReachesA) {
        independentPairs += 1
      }
    }
  }
  return independentPairs > 0 ? candidates.length : 0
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
      buildAction({ ...base, id: 'explore', label: tr('procedure.label.exploreStart'), tooltip: tr('procedure.tooltip.exploreStart'), primary: false })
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
  planDirty: boolean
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
  const blocking = input.checkpoints.find((checkpoint) => checkpoint.blockingApply) ?? null
  const overlapCheckpoint = input.checkpoints.find((checkpoint) => checkpoint.id.startsWith('parallel-overlap')) ?? null
  const parallelCount = countIndependentOpenPackages(input.parsed.packages)
  const parallelBlocker =
    blocking?.title ??
    (overlapCheckpoint
      ? tr('blockers.parallelOverlap')
      : input.planDirty
        ? tr('blockers.parallelPlanDirty')
        : null)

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
      if (parallelCount >= 2) {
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
      if (parallelCount >= 2) {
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
      const hasOpenTasks = input.tasks.total === 0 || input.tasks.done < input.tasks.total
      if (skillAvailable(input.preflight, 'verify')) {
        actions.push(
          buildAction({ ...base, id: 'verify', label: tr('procedure.label.verifyAgainstSpecs'), tooltip: tr('procedure.tooltip.verifyAgainstSpecs'), primary: !hasOpenTasks }),
          buildAction({ ...base, id: 'finish', label: tr('procedure.label.finishAndArchive'), tooltip: tr('procedure.tooltip.finishAndArchive'), primary: hasOpenTasks })
        )
      } else {
        actions.push(
          buildAction({ ...base, id: 'finish', label: tr('procedure.label.verifyAndArchive'), tooltip: tr('procedure.tooltip.verifyAndArchive'), primary: true })
        )
      }
      if (hasOpenTasks && input.tasks.total > 0) {
        actions.push(
          buildAction({
            ...base,
            id: 'apply',
            label: tr('procedure.label.continueImplementation'),
            tooltip: tr('procedure.tooltip.continueImplementation'),
            primary: false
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

export async function listDirectoryMarkdownFiles(
  files: Files,
  baseDir: string,
  exclude: string[]
): Promise<{ files: string[]; truncated: boolean }> {
  const found: string[] = []
  let truncated = false
  const walk = async (relative: string, depth: number): Promise<void> => {
    const entries = await files.list(relative ? `${baseDir}/${relative}` : baseDir)
    for (const entry of (entries ?? []).slice().sort((a, b) => a.name.localeCompare(b.name))) {
      if (found.length >= MAX_FILES) {
        truncated = true
        return
      }
      const path = relative ? `${relative}/${entry.name}` : entry.name
      if (entry.name.startsWith('.')) {
        continue
      }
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
  return { files: found.sort(fileOrder), truncated }
}

export async function listChangeFiles(
  files: Files,
  root: string,
  change: string,
  exclude: string[]
): Promise<{ files: string[]; truncated: boolean }> {
  return listDirectoryMarkdownFiles(files, `${changesDir(root)}/${change}`, exclude)
}
