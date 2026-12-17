import { createTranslator, type Locale } from '../shared/i18n/index'
import type { ValidationIssue } from './cli'

export type DeltaKind = 'ADDED' | 'MODIFIED' | 'REMOVED' | 'RENAMED'

export interface SpecScenario {
  name: string
  steps: string[]
}

export interface SpecRequirement {
  capability: string
  file: string
  // Line of the requirement's heading in its file, counted from 1.
  line: number
  delta: DeltaKind
  name: string
  summary: string
  scenarios: SpecScenario[]
  coveringTasks: string[]
}

export interface TaskPackageItem {
  id: string | null
  text: string
  // Line of the checkbox in tasks.md, counted from 1.
  line: number
  done: boolean
  hasVerification: boolean
}

export interface TaskPackage {
  index: number | null
  title: string
  covers: string[]
  files: string[]
  dependsOn: string[]
  parallel: boolean
  tasks: TaskPackageItem[]
}

export interface SpecDecision {
  text: string
  // Line of the decision in design.md, counted from 1.
  line: number
}

export interface ParsedChange {
  why: string | null
  declaredCapabilities: string[]
  requirements: SpecRequirement[]
  decisions: SpecDecision[]
  openQuestions: { source: 'proposal.md' | 'design.md'; text: string }[]
  packages: TaskPackage[]
}

export type FindingKind = 'validation-error' | 'validation-note' | 'question' | 'missing-spec' |
  'uncovered' | 'overlap' | 'uncommitted' | 'stale'

export function reviewBlockers(findings: Checkpoint[], action: 'apply' | 'parallel'): Checkpoint[] {
  return findings.filter(({ kind }) => kind === 'validation-error' ||
    (action === 'parallel' && (kind === 'overlap' || kind === 'uncommitted')))
}

export interface Checkpoint {
  id: string
  tone: 'accent' | 'warning'
  kind: FindingKind
  title: string
  detail: string
  targetFile: string | null
  targetItem: string | null
  fixAction: 'update' | null
}

const VERIFICATION_PATTERN =
  /\b(test|tests|verify|verifying|check|checks|assert|validate|tsc|orca plugin|pytest|vitest|jest)\b/i
const TRIVIAL_NONE = /^(none|n\/a|\(none\)|none\.)$/i
const FENCE_LINE = /^\s*(```|~~~)/
const HEADING_LINE = /^(#{1,6})\s+(.+?)\s*#*\s*$/
const BULLET_LINE = /^\s*[-*]\s+(.*)$/
const NUMBERED_LINE = /^\s*\d+\.\s+(.*)$/
const CHECKBOX_LINE = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/
const METADATA_LINE = /^(?:[-*]\s+)?(?:\*\*)?(covers|files|depends\s+on)(?:\*\*)?\s*:\s*(.*)$/i
const DELTA_HEADING = /^(ADDED|MODIFIED|REMOVED|RENAMED)\s+Requirements$/i
const REQUIREMENT_HEADING = /^Requirement:\s*(.+?)\s*$/i
const SCENARIO_HEADING = /^Scenario:\s*(.+?)\s*$/i
const FROM_LINE = /^\s*(?:[-*]\s+)?FROM:\s*(.+?)\s*$/i
const TO_LINE = /^\s*(?:[-*]\s+)?TO:\s*(.+?)\s*$/i
const WORKFLOW_FOLLOW_UP = /^workflow\s+follow-?up$/i
const TASK_ID_PREFIX = /^`?(\d+\.\d+(?:\.\d+)*)`?(?:[.:)]|\s|$)/
const SECTION_INDEX_PREFIX = /^(\d+)(?:\.|\)|:)?\s+/
const DECISION_META_SUBITEM = /^\*(Decision|Rationale|Alternatives?|Trade-?offs?)/i

function normalizeLineEndings(markdown: string): string {
  return markdown.replace(/\r\n?/g, '\n')
}

function stripHtmlCommentsOutsideFences(markdown: string): string {
  const lines = normalizeLineEndings(markdown).split('\n')
  const out: string[] = []
  let inFence = false
  let inComment = false

  for (const rawLine of lines) {
    if (!inComment && FENCE_LINE.test(rawLine)) {
      inFence = !inFence
      out.push(rawLine)
      continue
    }
    if (inFence) {
      out.push(rawLine)
      continue
    }

    let line = rawLine
    let result = ''
    while (line.length > 0) {
      if (inComment) {
        const end = line.indexOf('-->')
        if (end === -1) {
          line = ''
        } else {
          inComment = false
          line = line.slice(end + 3)
        }
      } else {
        const start = line.indexOf('<!--')
        if (start === -1) {
          result += line
          line = ''
        } else {
          result += line.slice(0, start)
          inComment = true
          line = line.slice(start + 4)
        }
      }
    }
    out.push(result)
  }

  return out.join('\n')
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function normalizeSpace(text: string): string {
  return text.trim().replace(/\s+/g, ' ')
}

function mentionsToken(haystack: string, needle: string): boolean {
  const cleanNeedle = normalizeSpace(needle)
  if (!cleanNeedle) {
    return false
  }
  const normalizedHaystack = normalizeSpace(haystack)
  return new RegExp(`(^|[^A-Za-z0-9])${escapeRegExp(cleanNeedle)}(?![A-Za-z0-9])`, 'i').test(normalizedHaystack)
}

interface SourceLine {
  text: string
  // Counted from 1 in the file the section comes from.
  line: number
}

const extractSectionLines = (markdown: string, targetLevel: number, headingPattern: RegExp): string[] =>
  extractSection(markdown, targetLevel, headingPattern).map(({ text }) => text)

// Stripping comments keeps every line in place, so an index is a line of the file.
function extractSection(markdown: string, targetLevel: number, headingPattern: RegExp): SourceLine[] {
  const lines = stripHtmlCommentsOutsideFences(markdown).split('\n')
  const collected: SourceLine[] = []
  let inFence = false
  let active = false

  for (const [index, line] of lines.entries()) {
    if (FENCE_LINE.test(line)) {
      inFence = !inFence
      if (active) {
        collected.push({ text: line, line: index + 1 })
      }
      continue
    }
    if (!inFence) {
      const heading = HEADING_LINE.exec(line)
      if (heading) {
        const level = heading[1].length
        const title = heading[2].trim()
        if (level === targetLevel && headingPattern.test(title)) {
          active = true
          continue
        }
        if (active && level <= targetLevel) {
          active = false
        }
      }
    }
    if (active) {
      collected.push({ text: line, line: index + 1 })
    }
  }

  return collected
}

function extractOpenQuestions(
  markdown: string,
  source: 'proposal.md' | 'design.md'
): { source: 'proposal.md' | 'design.md'; text: string }[] {
  const lines = extractSectionLines(markdown, 2, /^open\s+questions$/i)
  const questions: { source: 'proposal.md' | 'design.md'; text: string }[] = []
  let inFence = false
  // The least indent of an item so far: an item indented beneath another one is part of it.
  let topIndent = Infinity

  for (const line of lines) {
    if (FENCE_LINE.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) {
      continue
    }
    const bullet = BULLET_LINE.exec(line) ?? NUMBERED_LINE.exec(line)
    if (!bullet) {
      continue
    }
    const indent = indentWidth(line)
    topIndent = Math.min(topIndent, indent)
    if (indent >= topIndent + 2) {
      continue
    }
    let text = bullet[1].trim()
    if (/^\[[xX]\]\s+/.test(text)) {
      continue
    }
    text = text.replace(/^\[\s\]\s+/, '').trim()
    if (!text || TRIVIAL_NONE.test(text) || /^<[^>]+>$/.test(text)) {
      continue
    }
    questions.push({ source, text })
  }

  return questions
}

// The leading whitespace of a line in columns, a tab counting as four.
function indentWidth(line: string): number {
  const expanded = line.replace(/\t/g, '    ')
  return expanded.length - expanded.trimStart().length
}

function parseCapabilityBullet(rawItem: string): string | null {
  const trimmed = rawItem.trim()
  if (!trimmed) {
    return null
  }
  const backtickMatch = /^`([^`]+)`(?:\s*:|\s*$)/.exec(trimmed)
  let candidate: string | null = null
  if (backtickMatch) {
    candidate = backtickMatch[1].trim()
  } else {
    const plainMatch = /^\*{0,2}([A-Za-z0-9][A-Za-z0-9._/-]*)\*{0,2}(?:\s*:|\s*$)/.exec(trimmed)
    if (plainMatch) {
      candidate = plainMatch[1].trim()
    }
  }
  if (!candidate) {
    return null
  }
  if (candidate.includes('<') || candidate.includes('>') || TRIVIAL_NONE.test(candidate)) {
    return null
  }
  return candidate
}

function parseProposal(markdown: string | null): {
  why: string | null
  declaredCapabilities: string[]
  openQuestions: { source: 'proposal.md' | 'design.md'; text: string }[]
} {
  if (!markdown) {
    return { why: null, declaredCapabilities: [], openQuestions: [] }
  }

  const whyLines = extractSectionLines(markdown, 2, /^why$/i)
  const paragraph: string[] = []
  for (const line of whyLines) {
    const trimmed = line.trim()
    if (!trimmed) {
      if (paragraph.length > 0) {
        break
      }
      continue
    }
    if (HEADING_LINE.test(trimmed)) {
      if (paragraph.length > 0) {
        break
      }
      continue
    }
    paragraph.push(trimmed)
  }
  const why = paragraph.length > 0 ? paragraph.join(' ') : null

  const capLines = [
    ...extractSectionLines(markdown, 3, /^new\s+capabilities$/i),
    ...extractSectionLines(markdown, 3, /^modified\s+capabilities$/i)
  ]
  const declaredCapabilities: string[] = []
  const seenCaps = new Set<string>()
  for (const line of capLines) {
    const bullet = BULLET_LINE.exec(line)
    if (!bullet) {
      continue
    }
    const capability = parseCapabilityBullet(bullet[1])
    if (capability && !seenCaps.has(capability.toLowerCase())) {
      seenCaps.add(capability.toLowerCase())
      declaredCapabilities.push(capability)
    }
  }

  const openQuestions = extractOpenQuestions(markdown, 'proposal.md')
  return { why, declaredCapabilities, openQuestions }
}

function capabilityFromSpecPath(specPath: string): string {
  let normalized = specPath.trim().replace(/\\/g, '/').replace(/^\.\//, '')
  if (normalized.startsWith('specs/')) {
    normalized = normalized.slice('specs/'.length)
  }
  if (normalized.endsWith('/spec.md')) {
    normalized = normalized.slice(0, -'/spec.md'.length)
  } else if (normalized.endsWith('.md')) {
    normalized = normalized.slice(0, -'.md'.length)
  }
  return normalized.replace(/^\/+|\/+$/g, '')
}

function cleanRenamedTarget(raw: string): string {
  const unquoted = raw.trim().replace(/^`+|`+$/g, '').trim()
  return unquoted.replace(/^#{1,6}\s+Requirement:\s*/i, '').replace(/^Requirement:\s*/i, '').trim()
}

function parseSpecFile(spec: { path: string; text: string }, locale?: Locale): SpecRequirement[] {
  const tr = createTranslator(locale)
  const capability = capabilityFromSpecPath(spec.path)
  const lines = stripHtmlCommentsOutsideFences(spec.text).split('\n')
  const requirements: SpecRequirement[] = []

  let inFence = false
  let currentDelta: DeltaKind | null = null
  let currentReq: SpecRequirement | null = null
  let currentScenario: SpecScenario | null = null
  let summaryLines: string[] = []
  let pendingFrom: string | null = null

  const flushReq = () => {
    if (currentReq) {
      currentReq.summary = summaryLines.join(' ').trim()
      requirements.push(currentReq)
    }
    currentReq = null
    currentScenario = null
    summaryLines = []
  }

  for (const [index, line] of lines.entries()) {
    if (FENCE_LINE.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) {
      continue
    }

    const heading = HEADING_LINE.exec(line)
    if (heading) {
      const level = heading[1].length
      const title = heading[2].trim()

      if (level <= 2) {
        flushReq()
        pendingFrom = null
        const deltaMatch = level === 2 ? DELTA_HEADING.exec(title) : null
        currentDelta = deltaMatch ? (deltaMatch[1].toUpperCase() as DeltaKind) : null
        continue
      }

      if (level === 3 && currentDelta) {
        const reqMatch = REQUIREMENT_HEADING.exec(title)
        if (reqMatch) {
          flushReq()
          currentReq = {
            capability,
            file: spec.path,
            line: index + 1,
            delta: currentDelta,
            name: reqMatch[1].trim(),
            summary: '',
            scenarios: [],
            coveringTasks: []
          }
          continue
        }
      }

      if (level === 4 && currentReq) {
        const scenMatch = SCENARIO_HEADING.exec(title)
        if (scenMatch) {
          currentScenario = { name: scenMatch[1].trim(), steps: [] }
          currentReq.scenarios.push(currentScenario)
          continue
        }
      }
      continue
    }

    if (currentDelta === 'RENAMED' && !currentReq) {
      const fromMatch = FROM_LINE.exec(line)
      if (fromMatch) {
        pendingFrom = cleanRenamedTarget(fromMatch[1])
        continue
      }
      const toMatch = TO_LINE.exec(line)
      if (toMatch) {
        const toName = cleanRenamedTarget(toMatch[1])
        if (toName) {
          requirements.push({
            capability,
            file: spec.path,
            line: index + 1,
            delta: 'RENAMED',
            name: toName,
            summary: pendingFrom ? tr('specsTab.renamedFrom', { from: pendingFrom }) : '',
            scenarios: [],
            coveringTasks: []
          })
        }
        pendingFrom = null
        continue
      }
      continue
    }

    if (currentScenario) {
      const bullet = BULLET_LINE.exec(line)
      if (bullet) {
        const step = bullet[1].trim()
        if (step) {
          currentScenario.steps.push(step)
        }
      }
      continue
    }

    if (currentReq) {
      const trimmed = line.trim()
      if (trimmed) {
        summaryLines.push(trimmed)
      }
    }
  }

  flushReq()
  return requirements
}

function parseDesign(markdown: string | null): {
  decisions: SpecDecision[]
  openQuestions: { source: 'proposal.md' | 'design.md'; text: string }[]
} {
  if (!markdown) {
    return { decisions: [], openQuestions: [] }
  }

  const decisions: SpecDecision[] = []
  let inFence = false
  let sawSubheading = false

  for (const { text: line, line: at } of extractSection(markdown, 2, /^decisions$/i)) {
    if (FENCE_LINE.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) {
      continue
    }

    const subheading = /^###\s+(.+?)\s*#*\s*$/.exec(line)
    if (subheading) {
      sawSubheading = true
      const cleaned = subheading[1].replace(/^\*\*(.+)\*\*$/, '$1').trim()
      if (cleaned) {
        decisions.push({ text: cleaned, line: at })
      }
      continue
    }

    // A subheading's lines are the text of its decision, numbered and bulleted lists
    // included, so list items are decisions only before the section's first subheading.
    if (sawSubheading) {
      continue
    }

    const numberedBold = /^\d+\.\s+\*\*(.+?)\*\*/.exec(line)
    if (numberedBold) {
      const cleaned = numberedBold[1].trim()
      if (cleaned) {
        decisions.push({ text: cleaned, line: at })
      }
      continue
    }

    const numberedPlain = /^\d+\.\s+(.+?)\s*$/.exec(line)
    if (numberedPlain) {
      const cleaned = numberedPlain[1].trim()
      if (cleaned) {
        decisions.push({ text: cleaned, line: at })
      }
      continue
    }

    const bulletBold = /^[-*]\s+\*\*(.+?)\*\*/.exec(line)
    if (bulletBold) {
      const cleaned = bulletBold[1].trim()
      if (cleaned) {
        decisions.push({ text: cleaned, line: at })
      }
      continue
    }

    const bulletPlain = /^[-*]\s+(.+?)\s*$/.exec(line)
    if (bulletPlain) {
      const cleaned = bulletPlain[1].trim()
      if (cleaned && !DECISION_META_SUBITEM.test(cleaned)) {
        decisions.push({ text: cleaned, line: at })
      }
    }
  }

  const openQuestions = extractOpenQuestions(markdown, 'design.md')
  return { decisions, openQuestions }
}

function parseMetadataList(raw: string): string[] {
  return raw
    .split(',')
    .map((part) => part.trim().replace(/^`+|`+$/g, '').trim())
    .filter((part) => part.length > 0)
}

function parseTasks(markdown: string | null): TaskPackage[] {
  if (!markdown) {
    return []
  }

  const lines = stripHtmlCommentsOutsideFences(markdown).split('\n')
  const packages: TaskPackage[] = []

  let inFence = false
  let skipSection = false
  let current: TaskPackage | null = null
  let sawTaskInSection = false

  const finalizeCurrent = () => {
    if (!current) {
      return
    }
    if (
      current.tasks.length > 0 ||
      current.covers.length > 0 ||
      current.files.length > 0 ||
      current.dependsOn.length > 0
    ) {
      current.parallel =
        current.files.length > 0 && !current.dependsOn.some((dep) => dep.toLowerCase() === 'serial')
      packages.push(current)
    }
    current = null
    sawTaskInSection = false
  }

  for (const [index, line] of lines.entries()) {
    if (FENCE_LINE.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) {
      continue
    }

    const heading = HEADING_LINE.exec(line)
    if (heading && heading[1].length === 2) {
      finalizeCurrent()
      const title = heading[2].trim()
      if (WORKFLOW_FOLLOW_UP.test(title)) {
        skipSection = true
        continue
      }
      skipSection = false
      const idxMatch = SECTION_INDEX_PREFIX.exec(title)
      current = {
        index: idxMatch ? Number(idxMatch[1]) : null,
        title,
        covers: [],
        files: [],
        dependsOn: [],
        parallel: false,
        tasks: []
      }
      continue
    }

    if (skipSection) {
      continue
    }

    const checkbox = CHECKBOX_LINE.exec(line)
    if (checkbox) {
      if (!current) {
        current = {
          index: null,
          title: '',
          covers: [],
          files: [],
          dependsOn: [],
          parallel: false,
          tasks: []
        }
      }
      sawTaskInSection = true
      const done = checkbox[1] !== ' '
      const text = checkbox[2].trim()
      const idMatch = TASK_ID_PREFIX.exec(text)
      current.tasks.push({
        id: idMatch ? idMatch[1] : null,
        text,
        line: index + 1,
        done,
        hasVerification: VERIFICATION_PATTERN.test(text)
      })
      continue
    }

    if (current && !sawTaskInSection) {
      const meta = METADATA_LINE.exec(line.trim())
      if (meta) {
        const key = meta[1].toLowerCase().replace(/\s+/g, ' ')
        const values = parseMetadataList(meta[2])
        if (key === 'covers') {
          current.covers.push(...values)
        } else if (key === 'files') {
          current.files.push(...values)
        } else if (key === 'depends on') {
          current.dependsOn.push(...values)
        }
      }
    }
  }

  finalizeCurrent()
  return packages
}

function taskLabelOf(pkg: TaskPackage, item: TaskPackageItem, taskIndex: number): string {
  if (item.id) {
    return item.id
  }
  if (pkg.index !== null) {
    return `${pkg.index}.${taskIndex + 1}`
  }
  return item.text.length > 40 ? `${item.text.slice(0, 39)}…` : item.text
}

function linkCoveringTasks(requirements: SpecRequirement[], packages: TaskPackage[]): void {
  for (const req of requirements) {
    const capLower = normalizeSpace(req.capability).toLowerCase()
    const nameLower = normalizeSpace(req.name).toLowerCase()
    const fullLower = `${capLower}/${nameLower}`
    const matched: string[] = []
    const seen = new Set<string>()

    const addLabel = (label: string) => {
      if (label && !seen.has(label)) {
        seen.add(label)
        matched.push(label)
      }
    }

    for (const pkg of packages) {
      const coversMatch = pkg.covers.some((rawCover) => {
        const cover = normalizeSpace(rawCover).toLowerCase()
        return cover === fullLower || cover === capLower || cover === nameLower
      })
      const titleMatch = mentionsToken(pkg.title, req.name) || mentionsToken(pkg.title, req.capability)

      if (coversMatch || titleMatch) {
        if (pkg.tasks.length > 0) {
          pkg.tasks.forEach((task, idx) => addLabel(taskLabelOf(pkg, task, idx)))
        } else if (pkg.title) {
          addLabel(pkg.title)
        }
        continue
      }

      pkg.tasks.forEach((task, idx) => {
        if (mentionsToken(task.text, req.name) || mentionsToken(task.text, req.capability)) {
          addLabel(taskLabelOf(pkg, task, idx))
        }
      })
    }

    req.coveringTasks = matched
  }
}

export function parseChangeArtifacts(input: {
  proposal: string | null
  design: string | null
  tasks: string | null
  specs: { path: string; text: string }[]
  locale?: Locale
}): ParsedChange {
  const proposal = parseProposal(input.proposal)
  const design = parseDesign(input.design)
  const requirements = input.specs.flatMap((spec) => parseSpecFile(spec, input.locale))
  const packages = parseTasks(input.tasks)
  linkCoveringTasks(requirements, packages)

  return {
    why: proposal.why,
    declaredCapabilities: proposal.declaredCapabilities,
    requirements,
    decisions: design.decisions,
    openQuestions: [...proposal.openQuestions, ...design.openQuestions],
    packages
  }
}

interface NormalizedPath {
  segments: string[]
  hasGlob: boolean
  isDirHint: boolean
}

function normalizePathPattern(raw: string): NormalizedPath | null {
  const trimmed = raw.trim().replace(/\\/g, '/')
  if (!trimmed) {
    return null
  }
  const trailingSlash = trimmed.endsWith('/')
  let cleaned = trimmed.replace(/\/+/g, '/')
  while (cleaned.startsWith('./')) {
    cleaned = cleaned.slice(2)
  }
  cleaned = cleaned.replace(/^\/+/, '').replace(/\/+$/, '')
  if (cleaned === '' || cleaned === '.') {
    return { segments: ['**'], hasGlob: true, isDirHint: true }
  }
  const segments = cleaned.split('/').filter((segment) => segment.length > 0)
  if (segments.length === 0) {
    return { segments: ['**'], hasGlob: true, isDirHint: true }
  }
  const hasGlob = segments.some((segment) => segment.includes('*') || segment.includes('?'))
  const last = segments[segments.length - 1]
  const looksLikeFileWithExt = /\.[A-Za-z0-9_-]+$/.test(last)
  const isDirHint = !hasGlob && (trailingSlash || !looksLikeFileWithExt)
  return { segments, hasGlob, isDirHint }
}

function segmentsOverlap(segA: string, segB: string): boolean {
  if (segA === segB) {
    return true
  }
  const m = segA.length
  const n = segB.length
  const memo = new Int8Array((m + 1) * (n + 1))

  const solve = (i: number, j: number): boolean => {
    if (i === m && j === n) {
      return true
    }
    const key = i * (n + 1) + j
    if (memo[key] !== 0) {
      return memo[key] === 1
    }
    let result = false
    if (i < m && segA[i] === '*') {
      if (solve(i + 1, j)) {
        result = true
      } else if (j < n && solve(i, j + 1)) {
        result = true
      }
    } else if (j < n && segB[j] === '*') {
      if (solve(i, j + 1)) {
        result = true
      } else if (i < m && solve(i + 1, j)) {
        result = true
      }
    } else if (i < m && j < n && (segA[i] === '?' || segB[j] === '?' || segA[i] === segB[j])) {
      result = solve(i + 1, j + 1)
    }
    memo[key] = result ? 1 : -1
    return result
  }

  return solve(0, 0)
}

function globListsOverlap(segsA: string[], segsB: string[]): boolean {
  const m = segsA.length
  const n = segsB.length
  const memo = new Int8Array((m + 1) * (n + 1))

  const solve = (i: number, j: number): boolean => {
    if (i === m && j === n) {
      return true
    }
    const key = i * (n + 1) + j
    if (memo[key] !== 0) {
      return memo[key] === 1
    }
    let result = false
    if (i < m && segsA[i] === '**') {
      if (solve(i + 1, j)) {
        result = true
      } else if (j < n && solve(i, j + 1)) {
        result = true
      }
    } else if (j < n && segsB[j] === '**') {
      if (solve(i, j + 1)) {
        result = true
      } else if (i < m && solve(i + 1, j)) {
        result = true
      }
    } else if (i < m && j < n && segmentsOverlap(segsA[i], segsB[j])) {
      result = solve(i + 1, j + 1)
    }
    memo[key] = result ? 1 : -1
    return result
  }

  return solve(0, 0)
}

function isSegmentPrefix(shorter: string[], longer: string[]): boolean {
  if (shorter.length > longer.length) {
    return false
  }
  return shorter.every((segment, index) => segment === longer[index])
}

export function pathsOverlap(a: string, b: string): boolean {
  const normA = normalizePathPattern(a)
  const normB = normalizePathPattern(b)
  if (!normA || !normB) {
    return false
  }
  if (!normA.hasGlob && !normB.hasGlob) {
    return isSegmentPrefix(normA.segments, normB.segments) || isSegmentPrefix(normB.segments, normA.segments)
  }
  const expandedA = normA.isDirHint ? [...normA.segments, '**'] : normA.segments
  const expandedB = normB.isDirHint ? [...normB.segments, '**'] : normB.segments
  return globListsOverlap(expandedA, expandedB)
}

function parseDepIndices(dependsOn: string[]): number[] {
  const indices: number[] = []
  for (const dep of dependsOn) {
    const trimmed = dep.trim().toLowerCase()
    if (!trimmed || trimmed === 'none' || trimmed === 'serial') {
      continue
    }
    const match = /^(?:package\s+|group\s+|#)?(\d+)$/.exec(trimmed)
    if (match) {
      indices.push(Number(match[1]))
    }
  }
  return indices
}

// The only reading of `Depends on:`. Review checkpoints and the parallel
// dispatch action must agree on which packages may run at the same time.
function buildDependencyReachability(packages: TaskPackage[]): (from: TaskPackage, to: TaskPackage) => boolean {
  const graph = new Map<number, number[]>()
  for (const pkg of packages) {
    if (pkg.index !== null) {
      graph.set(pkg.index, parseDepIndices(pkg.dependsOn))
    }
  }

  return (from: TaskPackage, to: TaskPackage): boolean => {
    if (to.index === null) {
      return false
    }
    const visited = new Set<number>()
    const stack = parseDepIndices(from.dependsOn)
    while (stack.length > 0) {
      const current = stack.pop()!
      if (current === to.index) {
        return true
      }
      if (visited.has(current)) {
        continue
      }
      visited.add(current)
      for (const next of graph.get(current) ?? []) {
        if (!visited.has(next)) {
          stack.push(next)
        }
      }
    }
    return false
  }
}

export function* independentPackages(packages: TaskPackage[]) {
  const candidates = packages.filter(pkg => pkg.parallel &&
    (pkg.tasks.length === 0 || pkg.tasks.some(task => !task.done)))
  const dependsOn = buildDependencyReachability(packages)
  for (const [i, a] of candidates.entries()) {
    for (let j = i + 1; j < candidates.length; j++) {
      const b = candidates[j]
      if (dependsOn(a, b) || dependsOn(b, a)) continue
      yield { a, b, pairId: `${a.index ?? `row${i}`}-${b.index ?? `row${j}`}` }
    }
  }
}

function slugId(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || 'item'
}

export function collectCheckpoints(input: {
  parsed: ParsedChange
  hasTasksFile: boolean
  listedFiles: string[]
  metadataOnly: boolean
  skipSpecs: boolean
  validation: { valid: boolean; issues: ValidationIssue[] } | null
  planDirtyForParallel: boolean
  tasksOlderThanSpecs: boolean
  locale?: Locale
}): Checkpoint[] {
  const tr = createTranslator(input.locale)
  const checkpoints: Checkpoint[] = []

  const validationIssues = input.validation?.issues ?? []
  validationIssues.forEach((issue, index) => {
    if (input.metadataOnly && issue.kind === 'missing-deltas') return
    const isError = issue.level === 'ERROR'
    const message = issue.unreadable ? tr('checkpoints.unreadableValidationDetail') : issue.message
    checkpoints.push({
      id: `validation-${index}`,
      tone: isError ? 'warning' : 'accent',
      kind: isError ? 'validation-error' : 'validation-note',
      title: tr(isError ? 'checkpoints.validationErrorTitle' : 'checkpoints.validationNoteTitle'),
      detail: issue.path ? `${issue.path}: ${message}` : message,
      targetFile: issue.path || null,
      targetItem: issue.path || null,
      fixAction: 'update'
    })
  })

  input.parsed.openQuestions.forEach((question, index) => {
    checkpoints.push({
      id: `open-question-${index}`,
      tone: 'accent',
      kind: 'question',
      title: tr('checkpoints.openQuestionTitle'),
      detail: question.text,
      targetFile: question.source,
      targetItem: question.text,
      fixAction: null
    })
  })

  if (!input.skipSpecs) {
    const specCapabilities = new Set(input.parsed.requirements.map((req) => req.capability.toLowerCase()))
    for (const capability of input.parsed.declaredCapabilities) {
      if (!specCapabilities.has(capability.toLowerCase())) {
        checkpoints.push({
          id: `missing-spec-${slugId(capability)}`,
          tone: 'warning',
          kind: 'missing-spec',
          title: tr('checkpoints.missingSpecTitle'),
          detail: tr('checkpoints.missingSpecDetail', { capability }),
          targetFile: 'proposal.md',
          targetItem: capability,
          fixAction: 'update'
        })
      }
    }
  }

  if (input.hasTasksFile && !input.skipSpecs) {
    input.parsed.requirements.forEach((req, index) => {
      if ((req.delta === 'ADDED' || req.delta === 'MODIFIED') && req.coveringTasks.length === 0) {
        checkpoints.push({
          id: `uncovered-req-${slugId(req.capability)}-${slugId(req.name)}-${index}`,
          tone: 'warning',
          kind: 'uncovered',
          title: tr('checkpoints.uncoveredReqTitle'),
          detail: tr('checkpoints.uncoveredReqDetail', { capability: req.capability, name: req.name }),
          targetFile: req.file,
          targetItem: `Requirement: ${req.name}`,
          fixAction: 'update'
        })
      }
    })
  }

  let hasConcurrentPair = false
  for (const { a, b, pairId } of independentPackages(input.parsed.packages)) {
    hasConcurrentPair = true
    const overlaps: string[] = []
    for (const fileA of a.files) {
      for (const fileB of b.files) {
        if (pathsOverlap(fileA, fileB)) {
          const pair = fileA === fileB ? fileA : `${fileA} & ${fileB}`
          if (!overlaps.includes(pair)) {
            overlaps.push(pair)
          }
        }
      }
    }
    if (overlaps.length > 0) {
      checkpoints.push({
        id: `parallel-overlap-${pairId}`,
        tone: 'warning',
        kind: 'overlap',
        title: tr('checkpoints.parallelOverlapTitle'),
        detail: tr('checkpoints.parallelOverlapDetail', {
          titleA: a.title,
          titleB: b.title,
          overlaps: overlaps.join(', ')
        }),
        targetFile: 'tasks.md',
        targetItem: `${a.title} / ${b.title}`,
        fixAction: 'update'
      })
    }
  }

  if (hasConcurrentPair && input.planDirtyForParallel) {
    checkpoints.push({
      id: 'parallel-plan-uncommitted',
      tone: 'warning',
      kind: 'uncommitted',
      title: tr('checkpoints.uncommittedPlanTitle'),
      detail: tr('checkpoints.uncommittedPlanDetail'),
      targetFile: 'tasks.md',
      targetItem: null,
      fixAction: null
    })
  }

  if (input.hasTasksFile && input.tasksOlderThanSpecs) {
    checkpoints.push({
      id: 'tasks-older-than-specs',
      tone: 'accent',
      kind: 'stale',
      title: tr('checkpoints.tasksOlderTitle'),
      detail: tr('checkpoints.tasksOlderDetail'),
      targetFile: 'tasks.md',
      targetItem: null,
      fixAction: 'update'
    })
  }

  const files = new Set(input.listedFiles)
  for (const finding of checkpoints) {
    if (finding.targetFile && !files.has(finding.targetFile)) finding.targetFile = null
  }
  return checkpoints
}
