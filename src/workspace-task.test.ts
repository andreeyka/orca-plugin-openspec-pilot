import { assert, test } from 'orca/testing'
import { DEFAULT_CONFIG, parseConfig } from './config'
import {
  belongsToChange,
  isDefaultBaseBranch,
  resolveWorkspaceTask,
  stripArchiveDatePrefix,
  suggestSlug
} from './workspace-task'

const ticketConfig = parseConfig(
  JSON.stringify({
    ticket: {
      pattern: 'proj-(\\d+)',
      key: 'PROJ-$1',
      url: 'https://tracker.example.com/browse/{ticket}'
    }
  })
).config

const upperTicketConfig = parseConfig(
  JSON.stringify({
    ticket: {
      pattern: 'PROJ-(\\d+)',
      key: 'PROJ-$1',
      url: 'https://tracker.example.com/browse/{ticket}'
    }
  })
).config

test('isDefaultBaseBranch identifies null, empty, HEAD, and default base branches with or without refs/heads/', () => {
  for (const branch of [null, '', '   ', 'main', 'master', 'develop', 'trunk', 'HEAD', 'refs/heads/main', 'refs/heads/develop', '  refs/heads/master  ']) {
    assert.equal(isDefaultBaseBranch(branch), true, String(branch))
  }
  for (const branch of ['feat/proj-42', 'main-fix', 'develop-v2', 'refs/heads/feat/add-dark-mode', 'alice/pkg-1']) {
    assert.equal(isDefaultBaseBranch(branch), false, branch)
  }
})

test('suggestSlug prefers non-base branch, strips common and username prefixes, and sanitizes to kebab-case', () => {
  assert.equal(suggestSlug('work', 'feat/proj-42-webhooks'), 'proj-42-webhooks')
  assert.equal(suggestSlug('work', 'refs/heads/feature/add-dark-mode'), 'add-dark-mode')
  assert.equal(suggestSlug('work', 'fix/PROJ_12_login'), 'proj-12-login')
  assert.equal(suggestSlug('work', 'bugfix/crash-on-boot'), 'crash-on-boot')
  assert.equal(suggestSlug('work', 'chore/bump-deps'), 'bump-deps')
  assert.equal(suggestSlug('work', 'refactor/auth-layer'), 'auth-layer')
  assert.equal(suggestSlug('work', 'alice/proj-42-webhooks'), 'proj-42-webhooks')
  assert.equal(suggestSlug('work', 'alice/feat/proj-42-webhooks'), 'proj-42-webhooks')
  assert.equal(suggestSlug('work', 'bob/api/webhooks'), 'api-webhooks')
  assert.equal(suggestSlug('work', 'api/v2'), 'api-v2')
  assert.equal(suggestSlug('PROJ-42 Webhooks', 'main'), 'proj-42-webhooks')
  assert.equal(suggestSlug('Add Dark Mode!', null), 'add-dark-mode')
  assert.equal(suggestSlug('my-workspace', 'refs/heads/develop'), 'my-workspace')
  assert.equal(suggestSlug('fallback-name', 'feat/---'), 'fallback-name')
  assert.equal(suggestSlug('---', null), 'new-change')
  assert.equal(suggestSlug('   ', 'main'), 'new-change')
})

test('belongsToChange matches whole ticket keys and change names, and stripArchiveDatePrefix removes YYYY-MM-DD-', () => {
  assert.equal(
    belongsToChange({ name: 'PROJ-42', branch: 'main' }, { name: 'proj-42-webhooks', ticket: { key: 'PROJ-42', url: null } }),
    true
  )
  assert.equal(
    belongsToChange({ name: 'PROJ-421', branch: 'main' }, { name: 'proj-42-webhooks', ticket: { key: 'PROJ-42', url: null } }),
    false
  )
  assert.equal(
    belongsToChange({ name: 'work', branch: 'feat/add-dark-mode' }, { name: 'add-dark-mode', ticket: null }),
    true
  )
  assert.equal(stripArchiveDatePrefix('2026-12-17-proj-42-webhooks'), 'proj-42-webhooks')
  assert.equal(stripArchiveDatePrefix('proj-42-webhooks'), 'proj-42-webhooks')
  assert.equal(stripArchiveDatePrefix('2026-12-17-'), '2026-12-17-')
})

test('resolveWorkspaceTask honors explicit selectedChange when active and ignores stale selections', () => {
  const chosen = resolveWorkspaceTask({
    workspaceName: 'proj-42',
    branch: 'feat/proj-42-webhooks',
    selectedChange: 'add-dark-mode',
    hasOpenspecRoot: true,
    activeChanges: ['proj-42-webhooks', 'add-dark-mode'],
    archivedDirs: [],
    branchTouchedPaths: [],
    config: ticketConfig
  })
  assert.deepEqual(chosen, {
    kind: 'active',
    change: 'add-dark-mode',
    available: ['add-dark-mode', 'proj-42-webhooks']
  })

  const stale = resolveWorkspaceTask({
    workspaceName: 'proj-42',
    branch: 'feat/proj-42-webhooks',
    selectedChange: 'deleted-change',
    hasOpenspecRoot: true,
    activeChanges: ['proj-42-webhooks', 'add-dark-mode'],
    archivedDirs: [],
    branchTouchedPaths: [],
    config: ticketConfig
  })
  assert.deepEqual(stale, {
    kind: 'active',
    change: 'proj-42-webhooks',
    available: ['add-dark-mode', 'proj-42-webhooks']
  })
})

test('resolveWorkspaceTask binds to matching active change and prefers exact slug or ticket match', () => {
  const exactSlug = resolveWorkspaceTask({
    workspaceName: 'work',
    branch: 'feat/proj-42-webhooks',
    selectedChange: null,
    hasOpenspecRoot: true,
    activeChanges: ['proj-42', 'proj-42-webhooks', 'other-change'],
    archivedDirs: [],
    branchTouchedPaths: [],
    config: ticketConfig
  })
  assert.deepEqual(exactSlug, {
    kind: 'active',
    change: 'proj-42-webhooks',
    available: ['other-change', 'proj-42', 'proj-42-webhooks']
  })

  const ticketOverPartial = resolveWorkspaceTask({
    workspaceName: 'work',
    branch: 'feat/PROJ-42-api',
    selectedChange: null,
    hasOpenspecRoot: true,
    activeChanges: ['api', 'proj-42-webhooks'],
    archivedDirs: [],
    branchTouchedPaths: [],
    config: ticketConfig
  })
  assert.deepEqual(ticketOverPartial, {
    kind: 'active',
    change: 'proj-42-webhooks',
    available: ['api', 'proj-42-webhooks']
  })
})

test('resolveWorkspaceTask binds sole touched change or sole active change on feature branch, never on base branch', () => {
  const touched = resolveWorkspaceTask({
    workspaceName: 'work',
    branch: 'feat/misc-cleanup',
    selectedChange: null,
    hasOpenspecRoot: true,
    activeChanges: ['alpha-task', 'beta-task'],
    archivedDirs: [],
    branchTouchedPaths: ['src/worker.ts', 'openspec/changes/beta-task/tasks.md'],
    config: DEFAULT_CONFIG
  })
  assert.deepEqual(touched, {
    kind: 'active',
    change: 'beta-task',
    available: ['alpha-task', 'beta-task']
  })

  const ambiguousTouched = resolveWorkspaceTask({
    workspaceName: 'work',
    branch: 'feat/misc-cleanup',
    selectedChange: null,
    hasOpenspecRoot: true,
    activeChanges: ['alpha-task', 'beta-task'],
    archivedDirs: [],
    branchTouchedPaths: ['openspec/changes/alpha-task/tasks.md', 'openspec/changes/beta-task/tasks.md'],
    config: DEFAULT_CONFIG
  })
  assert.equal(ambiguousTouched.kind, 'empty')

  const soleFeature = resolveWorkspaceTask({
    workspaceName: 'work',
    branch: 'feat/something-new',
    selectedChange: null,
    hasOpenspecRoot: true,
    activeChanges: ['add-dark-mode'],
    archivedDirs: [],
    branchTouchedPaths: [],
    config: DEFAULT_CONFIG
  })
  assert.deepEqual(soleFeature, {
    kind: 'active',
    change: 'add-dark-mode',
    available: ['add-dark-mode']
  })

  const soleOnMain = resolveWorkspaceTask({
    workspaceName: 'repo-root',
    branch: 'main',
    selectedChange: null,
    hasOpenspecRoot: true,
    activeChanges: ['add-dark-mode'],
    archivedDirs: [],
    branchTouchedPaths: [],
    config: DEFAULT_CONFIG
  })
  assert.deepEqual(soleOnMain, {
    kind: 'empty',
    suggestedSlug: 'repo-root',
    ticket: null,
    inheritedChanges: ['add-dark-mode'],
    hasOpenspecRoot: true
  })
})

test('resolveWorkspaceTask retains branch-archived changes via touched paths or feature-branch match and picks newest', () => {
  const viaTouched = resolveWorkspaceTask({
    workspaceName: 'work',
    branch: 'feat/unrelated-name',
    selectedChange: null,
    hasOpenspecRoot: true,
    activeChanges: ['other-a', 'other-b'],
    archivedDirs: ['2026-12-10-old-work', '2026-12-17-proj-42-webhooks'],
    branchTouchedPaths: ['openspec/changes/archive/2026-12-17-proj-42-webhooks/proposal.md'],
    config: ticketConfig
  })
  assert.deepEqual(viaTouched, {
    kind: 'archived',
    change: 'proj-42-webhooks',
    archiveDir: 'archive/2026-12-17-proj-42-webhooks',
    available: ['other-a', 'other-b']
  })

  const viaBranchAndNewest = resolveWorkspaceTask({
    workspaceName: 'work',
    branch: 'feat/proj-42-webhooks',
    selectedChange: null,
    hasOpenspecRoot: true,
    activeChanges: [],
    archivedDirs: ['2026-12-17-proj-42-webhooks', '2026-12-01-proj-42-webhooks'],
    branchTouchedPaths: [],
    config: ticketConfig
  })
  assert.deepEqual(viaBranchAndNewest, {
    kind: 'archived',
    change: 'proj-42-webhooks',
    archiveDir: 'archive/2026-12-17-proj-42-webhooks',
    available: []
  })

  const ignoredOnBase = resolveWorkspaceTask({
    workspaceName: 'proj-42-webhooks',
    branch: 'main',
    selectedChange: null,
    hasOpenspecRoot: true,
    activeChanges: [],
    archivedDirs: ['2026-12-17-proj-42-webhooks'],
    branchTouchedPaths: [],
    config: ticketConfig
  })
  assert.equal(ignoredOnBase.kind, 'empty')
})

test('resolveWorkspaceTask falls back to Step 0 empty state with suggested slug, ticket, and inherited changes', () => {
  const fresh = resolveWorkspaceTask({
    workspaceName: 'work',
    branch: 'feat/proj-42-webhooks',
    selectedChange: null,
    hasOpenspecRoot: true,
    activeChanges: ['other-b', 'other-a'],
    archivedDirs: [],
    branchTouchedPaths: [],
    config: ticketConfig
  })
  assert.deepEqual(fresh, {
    kind: 'empty',
    suggestedSlug: 'proj-42-webhooks',
    ticket: { key: 'PROJ-42', url: 'https://tracker.example.com/browse/PROJ-42' },
    inheritedChanges: ['other-a', 'other-b'],
    hasOpenspecRoot: true
  })

  const ticketFromBranchOrWorkspace = resolveWorkspaceTask({
    workspaceName: 'work',
    branch: 'feat/PROJ-99-alerts',
    selectedChange: null,
    hasOpenspecRoot: false,
    activeChanges: [],
    archivedDirs: [],
    branchTouchedPaths: [],
    config: upperTicketConfig
  })
  assert.deepEqual(ticketFromBranchOrWorkspace, {
    kind: 'empty',
    suggestedSlug: 'proj-99-alerts',
    ticket: { key: 'PROJ-99', url: 'https://tracker.example.com/browse/PROJ-99' },
    inheritedChanges: [],
    hasOpenspecRoot: false
  })
})
