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

test('resolveWorkspaceTask honors pre-lock selectedChange once, locks available to that single change, and ignores stale selections', () => {
  const chosen = resolveWorkspaceTask({
    workspaceName: 'proj-42',
    branch: 'feat/proj-42-webhooks',
    selectedChange: 'add-dark-mode',
    hasOpenspecRoot: true,
    activeChanges: ['proj-42-webhooks', 'add-dark-mode'],
    archivedDirs: [],
    git: { committedPaths: [], dirtyPaths: [] },
    config: ticketConfig
  })
  assert.deepEqual(chosen, {
    kind: 'active',
    change: 'add-dark-mode',
    available: ['add-dark-mode'],
    sessionLocked: true,
    workspaceSealed: false,
    sealedNotice: null
  })

  // Once boundChange is persisted in lock, selectedChange cannot flip the workspace to another change
  const locked = resolveWorkspaceTask({
    workspaceName: 'proj-42',
    branch: 'feat/proj-42-webhooks',
    selectedChange: 'add-dark-mode',
    lock: { lockedAt: 100, boundChange: 'proj-42-webhooks', completedChange: null },
    hasOpenspecRoot: true,
    activeChanges: ['proj-42-webhooks', 'add-dark-mode'],
    archivedDirs: [],
    git: { committedPaths: [], dirtyPaths: [] },
    config: ticketConfig
  })
  assert.deepEqual(locked, {
    kind: 'active',
    change: 'proj-42-webhooks',
    available: ['proj-42-webhooks'],
    sessionLocked: true,
    workspaceSealed: false,
    sealedNotice: null
  })

  const stale = resolveWorkspaceTask({
    workspaceName: 'proj-42',
    branch: 'feat/proj-42-webhooks',
    selectedChange: 'deleted-change',
    hasOpenspecRoot: true,
    activeChanges: ['proj-42-webhooks', 'add-dark-mode'],
    archivedDirs: [],
    git: { committedPaths: [], dirtyPaths: [] },
    config: ticketConfig
  })
  assert.deepEqual(stale, {
    kind: 'active',
    change: 'proj-42-webhooks',
    available: ['proj-42-webhooks'],
    sessionLocked: true,
    workspaceSealed: false,
    sealedNotice: null
  })
})

test('resolveWorkspaceTask binds to matching active change, excludes sibling-claimed changes, and keeps own change with child workers', () => {
  const exactSlug = resolveWorkspaceTask({
    workspaceName: 'work',
    branch: 'feat/proj-42-webhooks',
    selectedChange: null,
    siblings: [
      { name: 'proj-42-pkg1', branch: 'feat/proj-42-webhooks-pkg1' },
      { name: 'PROJ-39', branch: 'feat/proj-39-auth' }
    ],
    hasOpenspecRoot: true,
    activeChanges: ['proj-42', 'proj-42-webhooks', 'proj-39-auth'],
    archivedDirs: [],
    git: { committedPaths: [], dirtyPaths: [] },
    config: ticketConfig
  })
  assert.deepEqual(exactSlug, {
    kind: 'active',
    change: 'proj-42-webhooks',
    available: ['proj-42-webhooks'],
    sessionLocked: true,
    workspaceSealed: false,
    sealedNotice: null
  })

  const freshExcludingSibling = resolveWorkspaceTask({
    workspaceName: 'work',
    branch: 'feat/proj-42-webhooks',
    selectedChange: null,
    siblings: [{ name: 'PROJ-39', branch: 'feat/proj-39-auth' }],
    hasOpenspecRoot: true,
    activeChanges: ['proj-39-auth', 'legacy-cleanup', 'other-task'],
    archivedDirs: [],
    git: { committedPaths: [], dirtyPaths: [] },
    config: ticketConfig
  })
  assert.deepEqual(freshExcludingSibling, {
    kind: 'empty',
    suggestedSlug: 'proj-42-webhooks',
    ticket: { key: 'PROJ-42', url: 'https://tracker.example.com/browse/PROJ-42' },
    inheritedChanges: ['legacy-cleanup', 'other-task'],
    hasOpenspecRoot: true,
    sessionLocked: false,
    workspaceSealed: false,
    sealedNotice: null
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
    git: { committedPaths: ['src/worker.ts', 'openspec/changes/beta-task/tasks.md'], dirtyPaths: [] },
    config: DEFAULT_CONFIG
  })
  assert.deepEqual(touched, {
    kind: 'active',
    change: 'beta-task',
    available: ['beta-task'],
    sessionLocked: true,
    workspaceSealed: false,
    sealedNotice: null
  })

  const ambiguousTouched = resolveWorkspaceTask({
    workspaceName: 'work',
    branch: 'feat/misc-cleanup',
    selectedChange: null,
    hasOpenspecRoot: true,
    activeChanges: ['alpha-task', 'beta-task'],
    archivedDirs: [],
    git: { committedPaths: ['openspec/changes/alpha-task/tasks.md', 'openspec/changes/beta-task/tasks.md'], dirtyPaths: [] },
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
    git: { committedPaths: [], dirtyPaths: [] },
    config: DEFAULT_CONFIG
  })
  assert.deepEqual(soleFeature, {
    kind: 'active',
    change: 'add-dark-mode',
    available: ['add-dark-mode'],
    sessionLocked: true,
    workspaceSealed: false,
    sealedNotice: null
  })

  const soleOnMain = resolveWorkspaceTask({
    workspaceName: 'repo-root',
    branch: 'main',
    selectedChange: null,
    hasOpenspecRoot: true,
    activeChanges: ['add-dark-mode'],
    archivedDirs: [],
    git: { committedPaths: [], dirtyPaths: [] },
    config: DEFAULT_CONFIG
  })
  assert.deepEqual(soleOnMain, {
    kind: 'empty',
    suggestedSlug: 'repo-root',
    ticket: null,
    inheritedChanges: ['add-dark-mode'],
    hasOpenspecRoot: true,
    sessionLocked: false,
    workspaceSealed: false,
    sealedNotice: null
  })
})

test('resolveWorkspaceTask seals workspace on branch-archived changes even if archive folder was deleted or a second change appears', () => {
  // Archive folder still present on disk + second change folder attempted on same branch
  const sealedWithIntruder = resolveWorkspaceTask({
    workspaceName: 'work',
    branch: 'feat/unrelated-name',
    selectedChange: null,
    hasOpenspecRoot: true,
    activeChanges: ['proj-43-second'],
    archivedDirs: ['2026-12-10-old-work', '2026-12-17-proj-42-webhooks'],
    git: {
      committedPaths: [
        'openspec/changes/archive/2026-12-17-proj-42-webhooks/proposal.md',
        'openspec/changes/proj-43-second/proposal.md'
      ],
      dirtyPaths: []
    },
    config: ticketConfig
  })
  assert.deepEqual(sealedWithIntruder, {
    kind: 'archived',
    change: 'proj-42-webhooks',
    archiveDir: 'archive/2026-12-17-proj-42-webhooks',
    available: [],
    sessionLocked: true,
    workspaceSealed: true,
    sealedNotice:
      'This workspace already completed "proj-42-webhooks". Create a new Orca workspace for "proj-43-second" instead of reusing this one.'
  })

  // Archive folder deleted from disk after commit on <base>..HEAD: stays sealed with archiveDir: null!
  const deletedArchiveFolder = resolveWorkspaceTask({
    workspaceName: 'Proactive spec task',
    branch: 'feat/proactive-spec-task',
    selectedChange: null,
    hasOpenspecRoot: true,
    activeChanges: [],
    archivedDirs: [],
    git: { committedPaths: ['openspec/changes/archive/2026-12-17-single-workspace-pilot/proposal.md'], dirtyPaths: [] },
    config: DEFAULT_CONFIG
  })
  assert.deepEqual(deletedArchiveFolder, {
    kind: 'archived',
    change: 'single-workspace-pilot',
    archiveDir: null,
    available: [],
    sessionLocked: true,
    workspaceSealed: true,
    sealedNotice: null
  })

  // Branch delivered openspec/specs/*/spec.md directly without archive dir
  const specsDeliveredOnly = resolveWorkspaceTask({
    workspaceName: 'PROJ-42',
    branch: 'feat/proj-42-webhooks',
    selectedChange: null,
    hasOpenspecRoot: true,
    activeChanges: [],
    archivedDirs: [],
    git: { committedPaths: ['openspec/specs/webhooks/spec.md'], dirtyPaths: [] },
    config: ticketConfig
  })
  assert.deepEqual(specsDeliveredOnly, {
    kind: 'archived',
    change: 'proj-42-webhooks',
    archiveDir: null,
    available: [],
    sessionLocked: true,
    workspaceSealed: true,
    sealedNotice: null
  })

  const ignoredOnBase = resolveWorkspaceTask({
    workspaceName: 'proj-42-webhooks',
    branch: 'main',
    selectedChange: null,
    hasOpenspecRoot: true,
    activeChanges: [],
    archivedDirs: ['2026-12-17-proj-42-webhooks'],
    git: { committedPaths: [], dirtyPaths: [] },
    config: ticketConfig
  })
  assert.equal(ignoredOnBase.kind, 'empty')
})

test('resolveWorkspaceTask locks Step 0 empty state once Explore/Init lock record exists', () => {
  const lockedStep0 = resolveWorkspaceTask({
    workspaceName: 'work',
    branch: 'feat/proj-42-webhooks',
    selectedChange: null,
    lock: { lockedAt: 500, boundChange: null, completedChange: null },
    hasOpenspecRoot: true,
    activeChanges: ['other-b', 'other-a'],
    archivedDirs: [],
    git: { committedPaths: [], dirtyPaths: [] },
    config: ticketConfig
  })
  assert.deepEqual(lockedStep0, {
    kind: 'empty',
    suggestedSlug: 'proj-42-webhooks',
    ticket: { key: 'PROJ-42', url: 'https://tracker.example.com/browse/PROJ-42' },
    inheritedChanges: [],
    hasOpenspecRoot: true,
    sessionLocked: true,
    workspaceSealed: false,
    sealedNotice: null
  })

  const uninitialized = resolveWorkspaceTask({
    workspaceName: 'work',
    branch: 'feat/PROJ-99-alerts',
    selectedChange: null,
    hasOpenspecRoot: false,
    activeChanges: [],
    archivedDirs: [],
    git: { committedPaths: [], dirtyPaths: [] },
    config: upperTicketConfig
  })
  assert.deepEqual(uninitialized, {
    kind: 'empty',
    suggestedSlug: 'proj-99-alerts',
    ticket: { key: 'PROJ-99', url: 'https://tracker.example.com/browse/PROJ-99' },
    inheritedChanges: [],
    hasOpenspecRoot: false,
    sessionLocked: false,
    workspaceSealed: false,
    sealedNotice: null
  })
})

test('resolveWorkspaceTask localizes sealed second-change notice in Russian', () => {
  const sealed = resolveWorkspaceTask({
    workspaceName: 'work',
    branch: 'feat/unrelated-name',
    selectedChange: null,
    hasOpenspecRoot: true,
    activeChanges: ['proj-43-second'],
    archivedDirs: ['2026-12-17-proj-42-webhooks'],
    git: {
      committedPaths: [
        'openspec/changes/archive/2026-12-17-proj-42-webhooks/proposal.md',
        'openspec/changes/proj-43-second/proposal.md'
      ],
      dirtyPaths: []
    },
    config: ticketConfig,
    locale: 'ru'
  })
  assert.equal(sealed.workspaceSealed, true)
  assert.match(sealed.sealedNotice ?? '', /proj-42-webhooks/)
  assert.match(sealed.sealedNotice ?? '', /proj-43-second/)
  assert.match(sealed.sealedNotice ?? '', /новый воркспейс Orca/)
})
