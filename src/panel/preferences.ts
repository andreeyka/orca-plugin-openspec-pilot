import type { StorageApi } from 'orca/host'
import type { PanelHost, UserSettings, WorkspaceSettings } from './surface'

// Keep the worker's binding records and the panel's display choices independent.
// Only these named values are persisted. Drafts and conversation content stay in memory.
export function preferences(storage: StorageApi, onFailure: () => void) {
  let written = Promise.resolve()
  const globalKey = (key: keyof UserSettings) => `panel.${key}`
  const workspaceKey = (workspace: string, key: keyof WorkspaceSettings) => `panel.${key}.${workspace}`

  async function readKey(key: string) {
    await written
    try {
      return await storage.get(key)
    } catch {
      onFailure()
      return null
    }
  }

  function writeKey(key: string, value: string | boolean) {
    written = written.then(() => storage.set(key, value)).catch(onFailure)
  }

  async function loadPlugin(): Promise<UserSettings> {
    const [full, version, model, effort] = await Promise.all([
      readKey(globalKey('fullView')),
      readKey(globalKey('versionShown')),
      readKey(globalKey('modelChoice')),
      readKey(globalKey('effortChoice'))
    ])
    return {
      fullView: full === true,
      versionShown: version === true,
      modelChoice: typeof model === 'string' ? model : '',
      effortChoice: typeof effort === 'string' ? effort : ''
    }
  }
  async function loadWorkspace(id: string | null): Promise<WorkspaceSettings> {
    if (!id) return { agentChoice: '', openspecToggle: '' }
    const [agent, enabled] = await Promise.all([
      readKey(workspaceKey(id, 'agentChoice')),
      readKey(workspaceKey(id, 'openspecToggle'))
    ])
    return {
      agentChoice: typeof agent === 'string' ? agent : '',
      openspecToggle: enabled === 'on' || enabled === 'off' ? enabled : ''
    }
  }

  const savePlugin: PanelHost['savePlugin'] = (key, value) => writeKey(globalKey(key), value)
  const saveWorkspace: PanelHost['saveWorkspace'] = (id, key, value) => writeKey(workspaceKey(id, key), value)
  return { loadPlugin, loadWorkspace, savePlugin, saveWorkspace }
}
