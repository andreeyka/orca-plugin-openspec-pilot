import { ticketOf } from './changes'
import type { BoardConfig } from './config'
import { createTranslator, type Locale } from '../shared/i18n/index'
import type { ChangeMatch, Ticket, WorkspaceLockRecord } from '../shared/protocol'
import { mentionsKey } from '../shared/pull-requests'

export interface SiblingWorkspace {
  name: string
  branch: string | null
}

export type ResolvedTask =
  | {
      kind: 'active'
      change: string
      available: string[]
      // Null when the workspace is bound to the change. Otherwise the change is a
      // guess until the user binds it or sends a guided action for it.
      matchedBy: ChangeMatch | null
      sessionLocked: boolean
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

interface GitPaths {
  committedPaths: string[]
  dirtyPaths: string[]
}

// Archive folders, on disk or in this branch's history, that carry the change name.
export function archivesOfChange(change: string, archivedDirs: string[], git: GitPaths): string[] {
  const history = extractHistoryArchivedDirs([...git.committedPaths, ...git.dirtyPaths].map(normalizePath))
  return [...new Set([...archivedDirs, ...history])].filter((dir) => stripArchiveDatePrefix(dir) === change).sort()
}

export function resolveWorkspaceTask(input: {
  workspaceName: string
  branch: string | null
  lock?: WorkspaceLockRecord | null
  siblings?: SiblingWorkspace[]
  hasOpenspecRoot: boolean
  activeChanges: string[]
  archivedDirs: string[]
  git: GitPaths
  config: BoardConfig
  locale?: Locale
}): ResolvedTask {
  const tr = createTranslator(input.locale)
  const lock = input.lock ?? null
  // A reset rejects what was inferred here. From then on only a bind or a guided
  // send picks a change, and only an archive of the bound change completes it.
  const inferring = !lock?.resetAt
  // An archive that carried the bound name before the binding is an earlier change.
  const ignoredArchives = new Set(lock?.ignoredArchives ?? [])
  const allActive = [...input.activeChanges].sort()
  const diskArchivedDirs = input.archivedDirs.filter((dir) => !ignoredArchives.has(dir))
  const onDiskArchiveSet = new Set(diskArchivedDirs)
  const committed = input.git.committedPaths.map(normalizePath)
  const normalizedPaths = [...committed, ...input.git.dirtyPaths.map(normalizePath)]
  const historyArchivedDirs = extractHistoryArchivedDirs(normalizedPaths).filter((dir) => !ignoredArchives.has(dir))
  const allCandidateArchivedDirs = [...new Set([...diskArchivedDirs, ...historyArchivedDirs])].sort()
  const deliveredSpecs = hasBranchDeliveredSpecs(committed)

  const workspace = { name: input.workspaceName, branch: input.branch }
  const isBase = isDefaultBaseBranch(input.branch)
  const siblings = input.siblings ?? []
  const sessionLocked = Boolean(lock?.lockedAt)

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

  // 1. A recorded completion seals this workspace until it is reset.
  if (lock?.completedChange) {
    return buildSealed(lock.completedChange, newestArchiveFor(lock.completedChange))
  }

  // 2. Previously bound change moved to archive or delivered specs on branch.
  if (lock?.boundChange && !allActive.includes(lock.boundChange)) {
    const archivedMatch = newestArchiveFor(lock.boundChange)
    if (archivedMatch || (inferring && !isBase && deliveredSpecs)) {
      return buildSealed(lock.boundChange, archivedMatch)
    }
  }

  // 3. Any change archived directly in this branch's Git history (<base>..HEAD) seals the workspace,
  //    even if follow-up commits landed, the archive folder was deleted on disk, or a second change folder was added.
  if (inferring && !isBase && historyArchivedDirs.length > 0) {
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
      matchedBy: null,
      sessionLocked: true,
      workspaceSealed: false,
      sealedNotice: null
    }
  }

  // A repeat must address the same plan even if the workspace was renamed while waiting.
  const suggestedSlug = lock?.boundChange ?? suggestSlug(input.workspaceName, input.branch)
  const emptyStart = (): ResolvedTask => ({
    kind: 'empty',
    suggestedSlug,
    ticket:
      ticketOf(suggestedSlug, input.config) ??
      ticketOf(input.workspaceName, input.config) ??
      (input.branch ? ticketOf(input.branch, input.config) : null),
    inheritedChanges: unclaimedActive,
    hasOpenspecRoot: input.hasOpenspecRoot,
    sessionLocked,
    workspaceSealed: false,
    sealedNotice: null
  })
  if (!inferring) {
    return emptyStart()
  }

  // Rules 5 to 8 are guesses and are never saved. A guessed active change is
  // shown as matched until the user binds it.
  const matched = (change: string, matchedBy: ChangeMatch): ResolvedTask => ({
    kind: 'active',
    change,
    available: [change],
    matchedBy,
    sessionLocked,
    workspaceSealed: false,
    sealedNotice: null
  })

  // 5. Active change matched by branch/workspace/ticket.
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
    return matched(best.name, 'name')
  }

  // 6. The only active change this branch touched. An untouched change is never
  //    guessed, even when it is the only one: the Scope step offers it instead.
  const touchedActive = unclaimedActive.filter((name) => touchesDir(normalizedPaths, `openspec/changes/${name}`))
  if (touchedActive.length === 1) {
    return matched(touchedActive[0], 'touched')
  }

  // 7. Fallback archived change matching workspace/branch on a feature branch (e.g. shallow history).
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

  // 8. Feature branch delivered main specs (openspec/specs/*/spec.md) with no remaining active change.
  if (!isBase && deliveredSpecs && touchedActive.length === 0) {
    return buildSealed(suggestedSlug, null)
  }

  return emptyStart()
}
