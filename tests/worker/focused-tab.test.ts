import { DatabaseSync } from 'node:sqlite'
import { assert, test } from 'orca/testing'
import { selectedTab } from '../../src/worker/focused-tab'
import { lastQuestion } from '../../src/worker/orca-chat'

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
