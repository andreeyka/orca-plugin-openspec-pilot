import { ticketOf } from './changes'
import type { BoardConfig } from './config'
import { createTranslator, type Locale } from './i18n/index'
import type { Ticket, WorkspaceLockRecord } from './protocol'
import { mentionsKey } from './pull-requests'

export interface SiblingWorkspace {
  name: string
  branch: string | null
}

export type ResolvedTask =
  | {
      kind: 'active'
      change: string
      available: string[]
      sessionLocked: true
      workspaceSealed: false
      sealedNotice: null
    }
  | {
      kind: 'archived'
      change: string
      archiveDir: string | null
      available: string[]
      sessionLocked: true
      workspaceSealed: true
      sealedNotice: string | null
    }
  | {
      kind: 'empty'
      suggestedSlug: string
      ticket: Ticket | null
      inheritedChanges: string[]
      hasOpenspecRoot: boolean
      sessionLocked: boolean
      workspaceSealed: false
      sealedNotice: null
    }

const DEFAULT_BASE_BRANCHES = new Set(['main', 'master', 'develop', 'trunk', 'HEAD'])
const COMMON_BRANCH_PREFIXES = new Set(['feat', 'feature', 'fix', 'bugfix', 'chore', 'refactor', 'hotfix'])
const USERNAME_SEGMENT = /^[A-Za-z0-9._-]+$/
const ARCHIVE_DATE_PREFIX = /^\d{4}-\d{2}-\d{2}-(?=.+)/
const ARCHIVE_TOUCH_RE = /^openspec\/changes\/archive\/([^/]+)(?:\/|$)/
const DELIVERED_SPEC_RE = /^openspec\/specs\/([^/]+(?:\/[^/]+)*)\/spec\.md$/

function stripRefsHeads(branch: string): string {
  return branch.trim().replace(/^refs\/heads\//, '')
}

function toKebabSlug(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function stripBranchPrefix(cleanedBranch: string): string {
  const parts = cleanedBranch.split('/').filter((part) => part.length > 0)
  if (parts.length <= 1) {
    return cleanedBranch
  }
  let index = 0
  if (COMMON_BRANCH_PREFIXES.has(parts[index].toLowerCase()) && index + 1 < parts.length) {
    index += 1
  } else if (
    USERNAME_SEGMENT.test(parts[index]) &&
    (parts.length - index >= 3 || (index + 1 < parts.length && parts[index + 1].includes('-')))
  ) {
    index += 1
    if (COMMON_BRANCH_PREFIXES.has(parts[index].toLowerCase()) && index + 1 < parts.length) {
      index += 1
    }
  }
  return parts.slice(index).join('-')
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '')
}

function touchesDir(paths: string[], prefix: string): boolean {
  const withSlash = `${prefix}/`
  return paths.some((path) => path === prefix || path.startsWith(withSlash))
}

function extractHistoryArchivedDirs(normalizedPaths: string[]): string[] {
  const dirs = new Set<string>()
  for (const path of normalizedPaths) {
    const match = ARCHIVE_TOUCH_RE.exec(path)
    if (match && !match[1].startsWith('.')) {
      dirs.add(match[1])
    }
  }
  return [...dirs].sort()
}

function hasBranchDeliveredSpecs(normalizedPaths: string[]): boolean {
  return normalizedPaths.some((path) => DELIVERED_SPEC_RE.test(path))
}

export function isDefaultBaseBranch(branch: string | null): boolean {
  if (!branch) {
    return true
  }
  const cleaned = stripRefsHeads(branch)
  return cleaned === '' || DEFAULT_BASE_BRANCHES.has(cleaned)
}

export function suggestSlug(workspaceName: string, branch: string | null): string {
  if (branch && !isDefaultBaseBranch(branch)) {
    const fromBranch = toKebabSlug(stripBranchPrefix(stripRefsHeads(branch)))
    if (fromBranch) {
      return fromBranch
    }
  }
  return toKebabSlug(workspaceName) || 'new-change'
}

export function belongsToChange(
  workspace: { name: string; branch: string | null },
  change: { name: string; ticket: Ticket | null }
): boolean {
  const keys = [change.ticket?.key, change.name].filter((key): key is string => Boolean(key))
  const labels = [workspace.name, workspace.branch ?? '']
  return keys.some((key) => labels.some((label) => mentionsKey(label, key)))
}

export function stripArchiveDatePrefix(archiveEntryName: string): string {
  return archiveEntryName.replace(ARCHIVE_DATE_PREFIX, '')
}

export function resolveWorkspaceTask(input: {
  workspaceName: string
  branch: string | null
  selectedChange: string | null
  lock?: WorkspaceLockRecord | null
  siblings?: SiblingWorkspace[]
  hasOpenspecRoot: boolean
  activeChanges: string[]
  archivedDirs: string[]
  git: { committedPaths: string[]; dirtyPaths: string[] }
  config: BoardConfig
  locale?: Locale
}): ResolvedTask {
  const tr = createTranslator(input.locale)
  const allActive = [...input.activeChanges].sort()
  const onDiskArchiveSet = new Set(input.archivedDirs)
  const committed = input.git.committedPaths.map(normalizePath)
  const normalizedPaths = [...committed, ...input.git.dirtyPaths.map(normalizePath)]
  const historyArchivedDirs = extractHistoryArchivedDirs(normalizedPaths)
  const allCandidateArchivedDirs = [...new Set([...input.archivedDirs, ...historyArchivedDirs])].sort()
  const deliveredSpecs = hasBranchDeliveredSpecs(committed)

  const workspace = { name: input.workspaceName, branch: input.branch }
  const isBase = isDefaultBaseBranch(input.branch)
  const siblings = input.siblings ?? []
  const lock = input.lock ?? null

  const unclaimedActive = allActive.filter((name) => {
    if (lock?.boundChange === name || lock?.completedChange === name) {
      return true
    }
    const candidate = { name, ticket: ticketOf(name, input.config) }
    if (belongsToChange(workspace, candidate)) {
      return true
    }
    return !siblings.some((sibling) => !isDefaultBaseBranch(sibling.branch) && belongsToChange(sibling, candidate))
  })

  const buildSealed = (completedChange: string, matchedDir: string | null): ResolvedTask => {
    const archiveDir = matchedDir && onDiskArchiveSet.has(matchedDir) ? `archive/${matchedDir}` : null
    const intruding = unclaimedActive.filter(
      (name) =>
        name !== completedChange &&
        (touchesDir(normalizedPaths, `openspec/changes/${name}`) ||
          belongsToChange(workspace, { name, ticket: ticketOf(name, input.config) }))
    )
    const sealedNotice =
      intruding.length > 0
        ? tr('workspaceTask.sealedSecondChange', { completed: completedChange, intruding: intruding[0] })
        : null
    return {
      kind: 'archived',
      change: completedChange,
      archiveDir,
      available: [],
      sessionLocked: true,
      workspaceSealed: true,
      sealedNotice
    }
  }

  const newestArchiveFor = (changeName: string): string | null => {
    const matches = allCandidateArchivedDirs.filter((dir) => stripArchiveDatePrefix(dir) === changeName)
    return matches.length > 0 ? matches[matches.length - 1] : null
  }

  // 1. Explicit completedChange lock always seals this workspace permanently.
  if (lock?.completedChange) {
    return buildSealed(lock.completedChange, newestArchiveFor(lock.completedChange))
  }

  // 2. Previously bound change moved to archive or delivered specs on branch.
  if (lock?.boundChange && !allActive.includes(lock.boundChange)) {
    const archivedMatch = newestArchiveFor(lock.boundChange)
    if (archivedMatch || (!isBase && deliveredSpecs)) {
      return buildSealed(lock.boundChange, archivedMatch)
    }
  }

  // 3. Any change archived directly in this branch's Git history (<base>..HEAD) seals the workspace,
  //    even if follow-up commits landed, the archive folder was deleted on disk, or a second change folder was added.
  if (!isBase && historyArchivedDirs.length > 0) {
    const newestHistoryDir = historyArchivedDirs[historyArchivedDirs.length - 1]
    const historyChange = stripArchiveDatePrefix(newestHistoryDir)
    if (!allActive.includes(historyChange)) {
      return buildSealed(historyChange, newestHistoryDir)
    }
  }

  // 4. Persisted boundChange remains active.
  if (lock?.boundChange && allActive.includes(lock.boundChange)) {
    return {
      kind: 'active',
      change: lock.boundChange,
      available: [lock.boundChange],
      sessionLocked: true,
      workspaceSealed: false,
      sealedNotice: null
    }
  }

  // 5. Pre-lock explicit selection of an unclaimed active change binds and locks.
  if (!lock?.boundChange && input.selectedChange && unclaimedActive.includes(input.selectedChange)) {
    return {
      kind: 'active',
      change: input.selectedChange,
      available: [input.selectedChange],
      sessionLocked: true,
      workspaceSealed: false,
      sealedNotice: null
    }
  }

  // 6. Automatic active change resolution by branch/workspace/ticket match.
  const branchSlug = !isBase && input.branch ? toKebabSlug(stripBranchPrefix(stripRefsHeads(input.branch))) : ''
  const workspaceSlug = toKebabSlug(input.workspaceName)
  const rawBranch = input.branch ? stripRefsHeads(input.branch).toLowerCase() : ''
  const rawWorkspace = input.workspaceName.trim().toLowerCase()

  const activeMatches = unclaimedActive
    .map((name) => ({ name, ticket: ticketOf(name, input.config) }))
    .filter((candidate) => belongsToChange(workspace, candidate))

  if (activeMatches.length > 0) {
    const rank = (candidate: { name: string; ticket: Ticket | null }): number => {
      const lower = candidate.name.toLowerCase()
      const exactSlug =
        (branchSlug !== '' && lower === branchSlug) ||
        (workspaceSlug !== '' && lower === workspaceSlug) ||
        lower === rawWorkspace ||
        (rawBranch !== '' && lower === rawBranch)
      if (exactSlug) {
        return 0
      }
      const ticketMatch =
        candidate.ticket !== null &&
        (mentionsKey(input.workspaceName, candidate.ticket.key) || mentionsKey(input.branch ?? '', candidate.ticket.key))
      const nameMatch = mentionsKey(input.workspaceName, candidate.name) || mentionsKey(input.branch ?? '', candidate.name)
      if (ticketMatch && nameMatch) {
        return 1
      }
      if (ticketMatch) {
        return 2
      }
      return 3
    }
    const best = activeMatches
      .slice()
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))[0]
    return {
      kind: 'active',
      change: best.name,
      available: [best.name],
      sessionLocked: true,
      workspaceSealed: false,
      sealedNotice: null
    }
  }

  // 7. Sole touched active change or sole unclaimed active change on a feature branch.
  const touchedActive = unclaimedActive.filter((name) => touchesDir(normalizedPaths, `openspec/changes/${name}`))
  if (touchedActive.length === 1) {
    return {
      kind: 'active',
      change: touchedActive[0],
      available: [touchedActive[0]],
      sessionLocked: true,
      workspaceSealed: false,
      sealedNotice: null
    }
  }

  if (!isBase && unclaimedActive.length === 1 && touchedActive.length === 0) {
    return {
      kind: 'active',
      change: unclaimedActive[0],
      available: [unclaimedActive[0]],
      sessionLocked: true,
      workspaceSealed: false,
      sealedNotice: null
    }
  }

  // 8. Fallback archived change matching workspace/branch on a feature branch (e.g. shallow history).
  const matchedArchived = allCandidateArchivedDirs
    .filter((dir) => {
      if (touchesDir(normalizedPaths, `openspec/changes/archive/${dir}`)) {
        return true
      }
      if (isBase) {
        return false
      }
      const changeName = stripArchiveDatePrefix(dir)
      return belongsToChange(workspace, { name: changeName, ticket: ticketOf(changeName, input.config) })
    })
    .sort()

  if (matchedArchived.length > 0) {
    const newest = matchedArchived[matchedArchived.length - 1]
    return buildSealed(stripArchiveDatePrefix(newest), newest)
  }

  // 9. Feature branch delivered main specs (openspec/specs/*/spec.md) with no remaining active change.
  if (!isBase && deliveredSpecs && touchedActive.length === 0) {
    const completedSlug = lock?.boundChange ?? suggestSlug(input.workspaceName, input.branch)
    return buildSealed(completedSlug, null)
  }

  const suggestedSlug = suggestSlug(input.workspaceName, input.branch)
  const ticket =
    ticketOf(suggestedSlug, input.config) ??
    ticketOf(input.workspaceName, input.config) ??
    (input.branch ? ticketOf(input.branch, input.config) : null)
  const sessionLocked = Boolean(lock?.lockedAt)

  return {
    kind: 'empty',
    suggestedSlug,
    ticket,
    inheritedChanges: sessionLocked ? [] : unclaimedActive,
    hasOpenspecRoot: input.hasOpenspecRoot,
    sessionLocked,
    workspaceSealed: false,
    sealedNotice: null
  }
}
