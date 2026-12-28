import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { assert, test } from 'orca/testing'
import { readFocus, selectedTab } from '../../src/worker/focused-tab'
import { lastQuestion, unlistedFocusedSession } from '../../src/worker/orca-chat'

test('only the active tab of the local focused group identifies a recipient', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`CREATE TABLE profile_state_document_parts_meta (domain TEXT, domain_version INTEGER);
      INSERT INTO profile_state_document_parts_meta VALUES ('workspaceSession', 1);
      CREATE TABLE profile_state_document_parts (domain TEXT, part_key TEXT, payload TEXT, PRIMARY KEY (domain, part_key))`)
    const insert = db.prepare("INSERT OR REPLACE INTO profile_state_document_parts VALUES ('workspaceSession', ?, ?)")
    const part = (key: string[], payload: unknown) => insert.run(JSON.stringify(key), JSON.stringify(payload))
    const worktreeId = 'repo::/work/app'
    const tab = { worktreeId, executionHostId: 'local', contentType: 'agent-session' }
    const left = { ...tab, id: 'a', entityId: 'first', groupId: 'left' }
    const right = { ...tab, id: 'b', entityId: 'second', groupId: 'right' }
    const select = () => selectedTab(db, worktreeId)
    part(['activeWorktreeId'], worktreeId)
    part(['activeWorkspaceExecutionHostId'], 'local')
    part(['activeGroupIdByWorktree', worktreeId], 'right')
    part(['tabGroups', worktreeId], [
      { id: 'left', worktreeId, activeTabId: 'a' },
      { id: 'right', worktreeId, activeTabId: 'b' }
    ])
    const tabs = ['unifiedTabs', worktreeId]
    part(tabs, [left, right])
    assert.deepEqual(select(), { kind: 'chat', sessionId: 'second' })
    assert.deepEqual(selectedTab(db, 'different'), { kind: 'unavailable' })
    part(['activeGroupIdByWorktree', worktreeId], 'left')
    assert.deepEqual(select(), { kind: 'chat', sessionId: 'first' })
    part(tabs, [right, { ...left, contentType: 'editor' }])
    assert.deepEqual(select(), { kind: 'outside' })
    part(tabs, [right, { ...left, contentType: 'terminal' }])
    assert.deepEqual(select(), { kind: 'outside' })
    part(['terminalLayoutsByTabId', left.entityId], { root: { type: 'leaf', leafId: 'pane-a' } })
    assert.deepEqual(select(), { kind: 'terminal', paneKey: 'first:pane-a' })
    part(['terminalLayoutsByTabId', left.entityId], { activeLeafId: 'pane-b' })
    assert.deepEqual(select(), { kind: 'terminal', paneKey: 'first:pane-b' })
    for (const invalid of [
      [right], [left, left], [{ ...left, entityId: 'invalid id' }],
      [{ ...left, executionHostId: 'remote' }], [{ ...left, worktreeId: 'other' }]
    ]) {
      part(tabs, invalid)
      assert.deepEqual(select(), { kind: 'unavailable' })
    }
    part(tabs, [left])
    part(['activeWorkspaceExecutionHostId'], 'remote')
    assert.deepEqual(select(), { kind: 'unavailable' })
    part(['activeWorkspaceExecutionHostId'], 'local')
    part(['activeWorktreeId'], 'another')
    assert.deepEqual(select(), { kind: 'unavailable' })
    part(['activeWorktreeId'], worktreeId)
    db.exec('UPDATE profile_state_document_parts_meta SET domain_version = 2')
    assert.deepEqual(select(), { kind: 'unavailable' })
  } finally {
    db.close()
  }
})

test('only a complete, current assistant question in the matched session is displayed', () => {
  const target = { kind: 'chat', sessionId: 'current', agent: 'codex' } as const
  const entry = { kind: 'message', role: 'assistant', text: 'Сравнил варианты.\n\nКакой выбрать?' }
  const reply = { kind: 'chat', source: 'chat', orcaSessionId: 'current', agent: 'codex', state: 'done', entries: [entry] }
  assert.equal(lastQuestion(reply, target), 'Какой выбрать?')
  const options = 'Какой вариант оставить?\n\nА. Первый\nБ. Второй'
  assert.equal(lastQuestion({ ...reply, entries: [{ ...entry, text: options }] }, target),
    'Какой вариант оставить?\nА. Первый\nБ. Второй')
  for (const invalid of [
    { orcaSessionId: 'old' }, { agent: 'other' }, { source: 'terminal' }, { kind: 'terminal' },
    { entries: [entry, { ...entry, role: 'user' }] }, { entries: [entry, { kind: 'tool' }] },
    { entries: [{ ...entry, shortened: true }] }, { entries: [{ ...entry, text: 'Why?\n\nResolved.' }] },
    { entries: [{ ...entry, text: '```sql\nSELECT ?' }] },
    { entries: [{ ...entry, text: '```sql\n\nSELECT ?' }] }
  ]) assert.equal(lastQuestion({ ...reply, ...invalid }, target), null)
})

test('unlistedFocusedSession admits only a verified empty start-session or live in-flight state', () => {
  const base = { orcaSessionId: 'start-1', kind: 'chat', source: 'chat', agent: 'codex', entries: [], limited: false }
  assert.deepEqual(unlistedFocusedSession(base, 'start-1'), {
    target: { kind: 'chat', agent: 'codex', sessionId: 'start-1' },
    title: '',
    state: 'done'
  })
  assert.deepEqual(unlistedFocusedSession({ ...base, state: 'working' }, 'start-1'), {
    target: { kind: 'chat', agent: 'codex', sessionId: 'start-1' },
    title: '',
    state: 'working'
  })
  assert.deepEqual(unlistedFocusedSession({ ...base, state: 'blocked' }, 'start-1'), {
    target: { kind: 'chat', agent: 'codex', sessionId: 'start-1' },
    title: '',
    state: 'blocked',
    attention: { kind: 'approval' }
  })
  assert.deepEqual(unlistedFocusedSession({
    ...base,
    state: 'waiting',
    entries: [{ kind: 'message', role: 'assistant', text: 'Proceed?' }],
    limited: true
  }, 'start-1'), {
    target: { kind: 'chat', agent: 'codex', sessionId: 'start-1' },
    title: '',
    state: 'waiting',
    attention: { kind: 'question', text: 'Proceed?' }
  })
  assert.deepEqual(unlistedFocusedSession({
    ...base,
    state: 'waiting',
    entries: [{ kind: 'message', role: 'assistant', text: 'Proceed?' }],
    limited: true
  }, 'start-1', false), {
    target: { kind: 'chat', agent: 'codex', sessionId: 'start-1' },
    title: '',
    state: 'waiting',
    attention: { kind: 'question', text: null }
  })
  const entry = { kind: 'message', role: 'assistant', text: 'Done.' }
  for (const rejected of [
    null,
    { ...base, orcaSessionId: 'other' },
    { ...base, kind: 'terminal' },
    { ...base, source: 'terminal' },
    { ...base, agent: '' },
    { ...base, entries: [entry] },
    { ...base, limited: true },
    { ...base, state: 'done', entries: [entry] },
    { ...base, state: 'done', limited: true },
    { ...base, state: 'unknown' }
  ]) {
    assert.equal(unlistedFocusedSession(rejected, 'start-1'), null)
  }
})

test('readFocus reads a WAL-mode profile database with busy_timeout enabled', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openspec-pilot-focus-'))
  const previous = process.env.ORCA_USER_DATA_PATH
  try {
    const profileDir = join(dir, 'profiles', 'local-default')
    mkdirSync(profileDir, { recursive: true })
    writeFileSync(join(dir, 'orca-profile-index.json'), JSON.stringify({ activeProfileId: 'local-default' }))
    const db = new DatabaseSync(join(profileDir, 'profile-state.db'))
    try {
      db.exec(`PRAGMA journal_mode = WAL;
        CREATE TABLE profile_state_document_parts_meta (domain TEXT, domain_version INTEGER);
        INSERT INTO profile_state_document_parts_meta VALUES ('workspaceSession', 1);
        CREATE TABLE profile_state_document_parts (domain TEXT, part_key TEXT, payload TEXT, PRIMARY KEY (domain, part_key))`)
      const insert = db.prepare("INSERT OR REPLACE INTO profile_state_document_parts VALUES ('workspaceSession', ?, ?)")
      const part = (key: string[], payload: unknown) => insert.run(JSON.stringify(key), JSON.stringify(payload))
      const worktreeId = 'repo::/work/app'
      part(['activeWorktreeId'], worktreeId)
      part(['activeWorkspaceExecutionHostId'], 'local')
      part(['activeGroupIdByWorktree', worktreeId], 'g1')
      part(['tabGroups', worktreeId], [{ id: 'g1', worktreeId, activeTabId: 'tab-1' }])
      part(['unifiedTabs', worktreeId], [{
        id: 'tab-1', entityId: 'session-1', groupId: 'g1', worktreeId,
        executionHostId: 'local', contentType: 'agent-session'
      }])
      process.env.ORCA_USER_DATA_PATH = dir
      assert.deepEqual(await readFocus(worktreeId), { kind: 'chat', sessionId: 'session-1' })
    } finally {
      db.close()
    }
  } finally {
    if (previous === undefined) delete process.env.ORCA_USER_DATA_PATH
    else process.env.ORCA_USER_DATA_PATH = previous
    rmSync(dir, { recursive: true, force: true })
  }
})
