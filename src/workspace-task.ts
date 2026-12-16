import { ticketOf } from './changes'
import type { BoardConfig } from './config'
import type { Ticket } from './protocol'
import { mentionsKey } from './pull-requests'

export type ResolvedTask =
  | { kind: 'active'; change: string; available: string[] }
  | { kind: 'archived'; change: string; archiveDir: string; available: string[] }
  | {
      kind: 'empty'
      suggestedSlug: string
      ticket: Ticket | null
      inheritedChanges: string[]
      hasOpenspecRoot: boolean
    }

const DEFAULT_BASE_BRANCHES = new Set(['main', 'master', 'develop', 'trunk', 'HEAD'])
const COMMON_BRANCH_PREFIXES = new Set(['feat', 'feature', 'fix', 'bugfix', 'chore', 'refactor', 'hotfix'])
const USERNAME_SEGMENT = /^[A-Za-z0-9._-]+$/
const ARCHIVE_DATE_PREFIX = /^\d{4}-\d{2}-\d{2}-(?=.+)/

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
  hasOpenspecRoot: boolean
  activeChanges: string[]
  archivedDirs: string[]
  branchTouchedPaths: string[]
  config: BoardConfig
}): ResolvedTask {
  const available = [...input.activeChanges].sort()

  if (input.selectedChange && available.includes(input.selectedChange)) {
    return { kind: 'active', change: input.selectedChange, available }
  }

  const workspace = { name: input.workspaceName, branch: input.branch }
  const isBase = isDefaultBaseBranch(input.branch)
  const branchSlug = !isBase && input.branch ? toKebabSlug(stripBranchPrefix(stripRefsHeads(input.branch))) : ''
  const workspaceSlug = toKebabSlug(input.workspaceName)
  const rawBranch = input.branch ? stripRefsHeads(input.branch).toLowerCase() : ''
  const rawWorkspace = input.workspaceName.trim().toLowerCase()

  const activeMatches = available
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
    return { kind: 'active', change: best.name, available }
  }

  const normalizedPaths = input.branchTouchedPaths.map(normalizePath)
  const touchedActive = available.filter((name) => touchesDir(normalizedPaths, `openspec/changes/${name}`))
  if (touchedActive.length === 1) {
    return { kind: 'active', change: touchedActive[0], available }
  }

  if (!isBase && available.length === 1) {
    return { kind: 'active', change: available[0], available }
  }

  const matchedArchived = input.archivedDirs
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
    return {
      kind: 'archived',
      change: stripArchiveDatePrefix(newest),
      archiveDir: `archive/${newest}`,
      available
    }
  }

  const suggestedSlug = suggestSlug(input.workspaceName, input.branch)
  const ticket =
    ticketOf(suggestedSlug, input.config) ??
    ticketOf(input.workspaceName, input.config) ??
    (input.branch ? ticketOf(input.branch, input.config) : null)

  return {
    kind: 'empty',
    suggestedSlug,
    ticket,
    inheritedChanges: available,
    hasOpenspecRoot: input.hasOpenspecRoot
  }
}
