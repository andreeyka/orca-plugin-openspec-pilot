import { isRecord } from '../shared/json'
import type { Runner } from '../shared/pull-requests'

export interface ArtifactNode {
  id: string
  status: 'done' | 'skipped' | 'ready' | 'blocked'
  requires: string[]
  // Where the schema writes the artifact, relative to the change: `design.md`, `specs/**/*.md`.
  output?: string
}

export interface ArtifactView extends ArtifactNode {
  output: string
  // The artifact's files among those the worker listed, relative to the change.
  files: string[]
}

export interface CliChangeStatus {
  schemaName: string
  isPlanningComplete: boolean
  applyRequires: string[]
  artifacts: ArtifactNode[]
}

export interface ValidationIssue {
  kind: 'missing-deltas' | 'diagnostic'
  level: 'ERROR' | 'WARNING' | 'INFO'
  path: string
  message: string
  unreadable?: boolean
}

const CLI_TIMEOUT_MS = 10_000
const SAFE_CHANGE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/
const ARTIFACT_STATUSES = new Set<ArtifactNode['status']>(['done', 'skipped', 'ready', 'blocked'])
const VALIDATION_LEVELS = new Set<ValidationIssue['level']>(['ERROR', 'WARNING', 'INFO'])
const STANDARD_ORDER = ['proposal', 'specs', 'design', 'tasks']
// OpenSpec's own pattern for delta specs.
export const SPECS_OUTPUT = 'specs/**/*.md'
const MAX_OUTPUT_LENGTH = 200

function isSafeChangeName(change: string): boolean {
  return SAFE_CHANGE_NAME.test(change)
}

function parseArtifactNode(raw: unknown): ArtifactNode | null {
  if (!isRecord(raw)) {
    return null
  }
  const { id, status, requires } = raw
  if (typeof id !== 'string' || id.length === 0) {
    return null
  }
  if (typeof status !== 'string' || !ARTIFACT_STATUSES.has(status as ArtifactNode['status'])) {
    return null
  }
  const deps = Array.isArray(requires) ? requires.filter((item): item is string => typeof item === 'string') : []
  const node: ArtifactNode = { id, status: status as ArtifactNode['status'], requires: deps }
  const output = outputOf(raw.outputPath)
  if (output) {
    node.output = output
  }
  return node
}

// Only a pattern inside the change is shown or matched: no absolute path and no way up.
function outputOf(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null
  }
  const cleaned = raw.trim().replace(/^\.\//, '')
  if (!cleaned || cleaned.length > MAX_OUTPUT_LENGTH || /[\u0000-\u001f\u007f\\]/.test(cleaned)) {
    return null
  }
  if (cleaned.startsWith('/') || cleaned.split('/').includes('..')) {
    return null
  }
  return cleaned
}

function outputMatcher(pattern: string): (file: string) => boolean {
  const source = pattern
    .replace(/(\*\*\/)+/g, '**/')
    .split(/(\*\*\/|\*\*|\*|\?)/)
    .map((part) => {
      if (part === '**/') return '(?:[^/]+/)*'
      if (part === '**') return '.*'
      if (part === '*') return '[^/]*'
      if (part === '?') return '[^/]'
      return part.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    })
    .join('')
  const matcher = new RegExp(`^${source}$`)
  return (file) => matcher.test(file)
}

const conventionalOutput = (id: string): string => (id === 'specs' ? SPECS_OUTPUT : `${id}.md`)

export function artifactViews(artifacts: ArtifactNode[], listedFiles: string[]): ArtifactView[] {
  return artifacts.map((artifact) => {
    const output = artifact.output ?? conventionalOutput(artifact.id)
    return { ...artifact, output, files: listedFiles.filter(outputMatcher(output)) }
  })
}

export async function readCliStatus(
  run: Runner,
  workspacePath: string,
  change: string
): Promise<CliChangeStatus | null> {
  if (!isSafeChangeName(change)) {
    return null
  }
  const output = await run('openspec', ['status', '--change', change, '--json'], {
    cwd: workspacePath,
    timeoutMs: CLI_TIMEOUT_MS
  })
  if (output === null) {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(output)
  } catch {
    return null
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.artifacts)) {
    return null
  }
  const artifacts: ArtifactNode[] = []
  for (const item of parsed.artifacts) {
    const node = parseArtifactNode(item)
    if (!node) {
      return null
    }
    artifacts.push(node)
  }
  const schemaName =
    typeof parsed.schemaName === 'string' && parsed.schemaName.length > 0 ? parsed.schemaName : 'spec-driven'
  const isPlanningComplete =
    typeof parsed.isPlanningComplete === 'boolean'
      ? parsed.isPlanningComplete
      : typeof parsed.isComplete === 'boolean'
        ? parsed.isComplete
        : artifacts.every((artifact) => artifact.status === 'done' || artifact.status === 'skipped')
  const applyRequires = Array.isArray(parsed.applyRequires)
    ? parsed.applyRequires.filter((item): item is string => typeof item === 'string')
    : []
  return {
    schemaName,
    isPlanningComplete,
    applyRequires,
    artifacts
  }
}

function artifactIdOf(entry: string): string {
  const cleaned = entry.trim().replace(/^\.\//, '').replace(/\/+$/, '')
  if (cleaned === 'proposal.md' || cleaned === 'proposal') {
    return 'proposal'
  }
  if (cleaned === 'specs') {
    return 'specs'
  }
  if (cleaned === 'design.md' || cleaned === 'design') {
    return 'design'
  }
  if (cleaned === 'tasks.md' || cleaned === 'tasks') {
    return 'tasks'
  }
  return cleaned.replace(/\.md$/i, '')
}

function isArtifactPresent(entry: string, id: string, presentFiles: string[]): boolean {
  if (id === 'specs') {
    return presentFiles.some((file) => file.startsWith('specs/') && file.endsWith('.md'))
  }
  const cleaned = entry.trim().replace(/^\.\//, '').replace(/\/+$/, '')
  if (presentFiles.includes(cleaned)) {
    return true
  }
  if (!cleaned.endsWith('.md')) {
    return (
      presentFiles.includes(`${cleaned}.md`) ||
      presentFiles.some((file) => file.startsWith(`${cleaned}/`) && file.endsWith('.md'))
    )
  }
  return false
}

// The same reading of a configured entry as isArtifactPresent, as a pattern.
function fallbackOutput(entry: string, id: string, presentFiles: string[]): string {
  if (id === 'specs') {
    return SPECS_OUTPUT
  }
  const cleaned = entry.trim().replace(/^\.\//, '').replace(/\/+$/, '')
  if (cleaned.endsWith('.md')) {
    return cleaned
  }
  const asFolder = !presentFiles.includes(`${cleaned}.md`) &&
    presentFiles.some((file) => file.startsWith(`${cleaned}/`) && file.endsWith('.md'))
  return asFolder ? `${cleaned}/**/*.md` : `${cleaned}.md`
}

function standardRequiresFor(id: string, idSet: Set<string>): string[] {
  if (id === 'specs' || id === 'design') {
    return idSet.has('proposal') ? ['proposal'] : []
  }
  if (id === 'tasks') {
    const deps = ['specs', 'design'].filter((dep) => idSet.has(dep))
    if (deps.length > 0) {
      return deps
    }
    return idSet.has('proposal') ? ['proposal'] : []
  }
  return []
}

export function fallbackChangeStatus(
  presentFiles: string[],
  requiredArtifacts: string[],
  skipSpecs: boolean
): CliChangeStatus {
  const normalizedFiles = presentFiles.map((file) => file.trim().replace(/^\.\//, ''))
  const seen = new Set<string>()
  const entries: { id: string; raw: string; order: number }[] = []

  requiredArtifacts.forEach((raw, index) => {
    const id = artifactIdOf(raw)
    if (!id || seen.has(id)) {
      return
    }
    seen.add(id)
    entries.push({ id, raw, order: index })
  })

  entries.sort((a, b) => {
    const rankA = STANDARD_ORDER.indexOf(a.id)
    const rankB = STANDARD_ORDER.indexOf(b.id)
    if (rankA !== -1 && rankB !== -1) {
      return rankA - rankB
    }
    if (rankA !== -1) {
      return -1
    }
    if (rankB !== -1) {
      return 1
    }
    return a.order - b.order
  })

  const idSet = new Set(entries.map((entry) => entry.id))
  const resolved = new Map<string, 'done' | 'skipped' | 'pending'>()

  for (const entry of entries) {
    if (entry.id === 'specs' && skipSpecs) {
      resolved.set(entry.id, 'skipped')
    } else if (isArtifactPresent(entry.raw, entry.id, normalizedFiles)) {
      resolved.set(entry.id, 'done')
    } else {
      resolved.set(entry.id, 'pending')
    }
  }

  const artifacts: ArtifactNode[] = entries.map((entry) => {
    const requires = standardRequiresFor(entry.id, idSet)
    const output = fallbackOutput(entry.raw, entry.id, normalizedFiles)
    const base = resolved.get(entry.id) ?? 'pending'
    if (base === 'done' || base === 'skipped') {
      return { id: entry.id, status: base, requires, output }
    }
    const depsSatisfied = requires.every((dep) => {
      const state = resolved.get(dep)
      return state === 'done' || state === 'skipped'
    })
    return {
      id: entry.id,
      status: depsSatisfied ? 'ready' : 'blocked',
      requires,
      output
    }
  })

  const isPlanningComplete = artifacts.every((artifact) => artifact.status === 'done' || artifact.status === 'skipped')
  const applyRequires = idSet.has('tasks')
    ? ['tasks']
    : artifacts.filter((artifact) => artifact.status !== 'skipped').map((artifact) => artifact.id)

  return {
    schemaName: 'spec-driven',
    isPlanningComplete,
    applyRequires,
    artifacts
  }
}

function parseValidationIssue(raw: unknown): ValidationIssue | null {
  if (!isRecord(raw)) {
    return null
  }
  const levelRaw = typeof raw.level === 'string' ? raw.level.toUpperCase() : ''
  if (!VALIDATION_LEVELS.has(levelRaw as ValidationIssue['level'])) {
    return null
  }
  const message = typeof raw.message === 'string' ? raw.message.trim() : ''
  if (!message) {
    return null
  }
  const path = typeof raw.path === 'string' ? raw.path.trim() : ''
  // OpenSpec 2.4 exposes no diagnostic code. Only classify its explicit no-delta error.
  const missingDeltas = levelRaw === 'ERROR' && path === 'file' &&
    message.startsWith('Change must have at least one delta. No deltas found.')
  return {
    kind: missingDeltas ? 'missing-deltas' : 'diagnostic',
    level: levelRaw as ValidationIssue['level'],
    path,
    message
  }
}

export async function readCliValidation(
  run: Runner,
  workspacePath: string,
  change: string
): Promise<{ valid: boolean; issues: ValidationIssue[] } | null> {
  if (!isSafeChangeName(change)) {
    return null
  }
  const output = await run('openspec', ['validate', change, '--type', 'change', '--strict', '--json'], {
    cwd: workspacePath,
    timeoutMs: CLI_TIMEOUT_MS,
    allowNonZeroStdout: true
  })
  if (output === null) {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(output)
  } catch {
    return null
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.items) || parsed.items.length === 0) {
    return null
  }
  const first = parsed.items[0]
  if (!isRecord(first) || typeof first.valid !== 'boolean') {
    return null
  }
  const rawIssues = Array.isArray(first.issues) ? first.issues : []
  const issues: ValidationIssue[] = []
  for (const item of rawIssues) {
    const issue = parseValidationIssue(item)
    if (issue) issues.push(issue)
  }
  // A reported failure must survive even if the CLI changes its diagnostic shape.
  if (issues.length !== rawIssues.length || (!first.valid && rawIssues.length === 0)) {
    issues.push({
      kind: 'diagnostic', level: first.valid ? 'WARNING' : 'ERROR', path: '',
      message: 'OpenSpec returned an unreadable diagnostic. Check the strict validation report.',
      unreadable: true
    })
  }
  return {
    valid: first.valid,
    issues
  }
}
