import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { parseJsonObject } from '../shared/json'
import type { ChatFocus } from '../shared/protocol'
import { isSessionId } from './orca-chat'

// The plugin API reports workspace and agent status, but not the selected native tab.
// Read only the local workspaceSession v1 layout. A single SELECT sees a coherent tab group
// even if Orca is saving a split or moving a tab while the panel is open.
const LAYOUT = `
  WITH parts AS (
    SELECT part_key, payload FROM profile_state_document_parts
    WHERE domain = 'workspaceSession' AND part_key IN (
      json_array('activeWorkspaceExecutionHostId'), json_array('activeWorktreeId'),
      json_array('activeGroupIdByWorktree', $workspace), json_array('tabGroups', $workspace),
      json_array('unifiedTabs', $workspace)
    )
  ), layout AS (
    SELECT
      (SELECT json_extract(payload, '$') FROM parts WHERE part_key = json_array('activeWorkspaceExecutionHostId')) AS host,
      (SELECT json_extract(payload, '$') FROM parts WHERE part_key = json_array('activeWorktreeId')) AS workspace,
      (SELECT json_extract(payload, '$') FROM parts WHERE part_key = json_array('activeGroupIdByWorktree', $workspace)) AS activeGroup,
      (SELECT payload FROM parts WHERE part_key = json_array('tabGroups', $workspace)) AS groupsJson,
      (SELECT payload FROM parts WHERE part_key = json_array('unifiedTabs', $workspace)) AS tabsJson
  )
  SELECT json_extract(tab.value, '$.contentType') AS kind,
         json_extract(tab.value, '$.entityId') AS entity,
         CASE WHEN json_extract(tab.value, '$.contentType') = 'terminal' THEN (
           SELECT coalesce(json_extract(payload, '$.activeLeafId'), json_extract(payload, '$.root.leafId'))
           FROM profile_state_document_parts
           WHERE domain = 'workspaceSession'
             AND part_key = json_array('terminalLayoutsByTabId', json_extract(tab.value, '$.entityId'))
         ) END AS leaf
  FROM layout, json_each(layout.groupsJson) AS groups_, json_each(layout.tabsJson) AS tab
  WHERE layout.host = 'local' AND layout.workspace = $workspace
    AND EXISTS (SELECT 1 FROM profile_state_document_parts_meta
                WHERE domain = 'workspaceSession' AND domain_version = 1)
    AND json_extract(groups_.value, '$.worktreeId') = $workspace
    AND json_extract(groups_.value, '$.id') = layout.activeGroup
    AND json_extract(tab.value, '$.groupId') = layout.activeGroup
    AND json_extract(tab.value, '$.worktreeId') = $workspace
    AND json_extract(tab.value, '$.executionHostId') = 'local'
    AND json_extract(tab.value, '$.id') = json_extract(groups_.value, '$.activeTabId')
  LIMIT 2`

export function selectedTab(db: DatabaseSync, workspace: string): ChatFocus {
  const rows = db.prepare(LAYOUT).all({ $workspace: workspace })
  if (rows.length !== 1) return { kind: 'unavailable' }
  const { kind, entity, leaf } = rows[0]
  if (kind === 'terminal') {
    return typeof entity === 'string' && entity && typeof leaf === 'string' && leaf
      ? { kind, paneKey: `${entity}:${leaf}` }
      : { kind: 'outside' }
  }
  if (kind !== 'agent-session') return { kind: 'outside' }
  return isSessionId(entity)
    ? { kind: 'chat', sessionId: entity }
    : { kind: 'unavailable' }
}

const SQLITE_BUSY_TIMEOUT_MS = 1_000

export async function readFocus(workspace: string): Promise<ChatFocus> {
  const root = process.env.ORCA_USER_DATA_PATH
  if (!root) return { kind: 'unavailable' }
  try {
    const profile = parseJsonObject(await readFile(join(root, 'orca-profile-index.json'), 'utf8'))?.activeProfileId
    if (typeof profile !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(profile)) return { kind: 'unavailable' }
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(join(root, 'profiles', profile, 'profile-state.db'), { readOnly: true })
    try {
      db.exec(`PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS}`)
      return selectedTab(db, workspace)
    } finally {
      db.close()
    }
  } catch {
    // A missing profile, an older Node runtime or a changing Orca schema cannot identify a recipient.
    return { kind: 'unavailable' }
  }
}
