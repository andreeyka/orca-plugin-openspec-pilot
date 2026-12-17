import { agentProfile, type AgentProfile } from './agent-profile'
import { COMMAND_TO_SKILL, type OpsxCommand } from './apply'
import { isRecord, parseJsonObject } from './json'
import type { Files } from './changes'
import type { Runner } from './pull-requests'

export type WorkflowSkillId = OpsxCommand

export interface SuperpowersConflict {
  source: string
  remediation: string
}

export interface PreflightReport {
  superpowers: SuperpowersConflict | null
  openspecCli: boolean
  installedSkills: WorkflowSkillId[]
  hasExtendedProfile: boolean
  hasOrcaOpenspec: boolean
  profileHint: string | null
}

const OPENSPEC_VERSION_TIMEOUT_MS = 5_000
const SUPERPOWERS_PLUGIN_KEY = /^superpowers(\b|@|-)/i
const SUPERPOWERS_SKILL_NAMES = new Set(['superpowers', 'using-superpowers'])

const SKILL_ORDER = Object.keys(COMMAND_TO_SKILL) as WorkflowSkillId[]
const DIR_TO_SKILL = new Map(SKILL_ORDER.map((command) => [COMMAND_TO_SKILL[command], command]))

const HINT_INSTALL_CLI = 'Install OpenSpec CLI (`npm install -g @fission-ai/openspec`) and run `openspec init`.'
const HINT_INSTALL_SKILLS = 'Run `openspec config profile` and `openspec update` to install OpenSpec workflow skills.'
const HINT_EXTENDED_PROFILE =
  'Enable step-by-step continue and verify skills: `openspec config profile` then `openspec update`.'

function trimTrailingSlash(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, '') : path
}

function joinPath(base: string, relative: string): string {
  const clean = trimTrailingSlash(base)
  return clean === '/' ? `/${relative}` : `${clean}/${relative}`
}

function claudeRemediation(pluginKey: string): string {
  return `claude plugin disable superpowers\n# or in .claude/settings.local.json: { "enabledPlugins": { "${pluginKey}": false } }`
}

async function detectClaudeSuperpowers(
  io: Files,
  workspacePath: string,
  homeDir: string
): Promise<SuperpowersConflict | null> {
  const cascade: { path: string; label: string; fromWorkspace: boolean }[] = []
  if (homeDir) {
    cascade.push({ path: joinPath(homeDir, '.claude/settings.json'), label: '~/.claude/settings.json', fromWorkspace: false })
  }
  cascade.push(
    { path: joinPath(workspacePath, '.claude/settings.json'), label: '.claude/settings.json', fromWorkspace: true },
    {
      path: joinPath(workspacePath, '.claude/settings.local.json'),
      label: '.claude/settings.local.json',
      fromWorkspace: true
    }
  )

  const [settingsTexts, pluginEntries] = await Promise.all([
    Promise.all(cascade.map((file) => io.text(file.path))),
    io.list(joinPath(workspacePath, '.claude/plugins'))
  ])

  const states = new Map<string, { enabled: boolean; source: string; key: string; fromWorkspace: boolean }>()

  for (let index = 0; index < cascade.length; index += 1) {
    const file = cascade[index]
    const parsed = parseJsonObject(settingsTexts[index])
    const enabledPlugins = parsed && isRecord(parsed.enabledPlugins) ? parsed.enabledPlugins : null
    if (!enabledPlugins) {
      continue
    }

    const matches: { normalized: string; key: string; enabled: boolean }[] = []
    let clearsEarlier = false
    for (const [key, value] of Object.entries(enabledPlugins)) {
      if (SUPERPOWERS_PLUGIN_KEY.test(key) && typeof value === 'boolean') {
        const normalized = key.toLowerCase()
        if (normalized === 'superpowers' && value === false) {
          clearsEarlier = true
        }
        matches.push({ normalized, key, enabled: value })
      }
    }

    if (clearsEarlier) {
      for (const [existingKey, existingState] of states.entries()) {
        states.set(existingKey, {
          ...existingState,
          enabled: false,
          source: file.label,
          fromWorkspace: existingState.fromWorkspace || file.fromWorkspace
        })
      }
    }

    for (const match of matches) {
      states.set(match.normalized, {
        enabled: match.enabled,
        source: file.label,
        key: match.key,
        fromWorkspace: file.fromWorkspace
      })
    }
  }

  for (const state of states.values()) {
    if (state.enabled) {
      return {
        source: state.source,
        remediation: claudeRemediation(state.key)
      }
    }
  }

  const hasWorkspacePluginDir = (pluginEntries ?? []).some(
    (entry) => entry.directory && entry.name.toLowerCase() === 'superpowers'
  )
  if (hasWorkspacePluginDir) {
    const explicitlyDisabled = [...states.values()].some(
      (state) => !state.enabled && (state.key.toLowerCase() === 'superpowers' || state.fromWorkspace)
    )
    if (!explicitlyDisabled) {
      return {
        source: '.claude/plugins/superpowers',
        remediation: claudeRemediation('superpowers')
      }
    }
  }

  return null
}

async function detectGeminiSuperpowers(io: Files, homeDir: string): Promise<SuperpowersConflict | null> {
  if (!homeDir) {
    return null
  }
  const pluginsDir = joinPath(homeDir, '.gemini/config/plugins')
  const entries = await io.list(pluginsDir)
  const hasSuperpowers = (entries ?? []).some((entry) => entry.name.toLowerCase() === 'superpowers')
  if (!hasSuperpowers) {
    return null
  }

  const [configText, pluginText] = await Promise.all([
    io.text(joinPath(homeDir, '.gemini/config/config.json')),
    io.text(joinPath(homeDir, '.gemini/config/plugins/superpowers/plugin.json'))
  ])

  const config = parseJsonObject(configText)
  const pluginsConfig = config && isRecord(config.plugins) ? config.plugins : null
  const superpowersConfig = pluginsConfig && isRecord(pluginsConfig.superpowers) ? pluginsConfig.superpowers : null
  const configEnabled = superpowersConfig ? superpowersConfig.enabled : undefined

  if (configEnabled === false) {
    return null
  }

  const pluginJson = parseJsonObject(pluginText)
  if (configEnabled !== true && pluginJson?.disabled === true && pluginJson.enabled !== true) {
    return null
  }

  return {
    source: '~/.gemini/config/plugins/superpowers',
    remediation: 'Set "plugins": { "superpowers": { "enabled": false } } in ~/.gemini/config/config.json'
  }
}

interface ConfigLocation {
  path: string
  label: string
}

function locations(workspace: string, home: string, projectFile: string, userFile = projectFile): ConfigLocation[] {
  const files = [{ path: joinPath(workspace, projectFile), label: projectFile }]
  if (home) files.unshift({ path: joinPath(home, userFile), label: `~/${userFile}` })
  return files
}

// Read explicit Codex plugin tables only. Listing marketplace plugins would
// perform network requests and installed packages can be disabled.
async function detectCodexSuperpowers(io: Files, workspace: string, home: string): Promise<SuperpowersConflict | null> {
  const enabled = new Map<string, string>()
  for (const file of locations(workspace, home, '.codex/config.toml')) {
    const config = await io.text(file.path)
    if (!config) continue
    let plugin: string | null = null
    for (const line of config.split(/\r?\n/)) {
      if (/^\s*\[/.test(line)) {
        const table = /^\s*\[\s*plugins\s*\.\s*["'](superpowers(?:@[^"']+)?)["']\s*\]\s*(?:#.*)?$/i.exec(line)
        plugin = table?.[1].toLowerCase() ?? null
      } else if (plugin) {
        const setting = /^\s*enabled\s*=\s*(true|false)\s*(?:#.*)?$/.exec(line)
        if (setting?.[1] === 'true') enabled.set(plugin, file.label)
        if (setting?.[1] === 'false') enabled.delete(plugin)
      }
    }
  }
  for (const [name, source] of enabled) {
    return { source, remediation: `Set enabled = false under [plugins."${name}"] in ${source}.` }
  }
  return null
}

function isSuperpowersPackage(item: unknown): boolean {
  if (Array.isArray(item)) return isSuperpowersPackage(item[0])
  if (isRecord(item)) {
    if (item.enabled === false) return false
    return isSuperpowersPackage(item.source)
  }
  return typeof item === 'string' && /(?:^|[/:])superpowers(?:$|@|\.git\b|[\/#])/i.test(item)
}

async function detectPackageConflict(
  io: Files, workspace: string, home: string, settings: 'opencode' | 'pi'
): Promise<SuperpowersConflict | null> {
  const configs = settings === 'pi'
    ? locations(workspace, home, '.pi/settings.json', '.pi/agent/settings.json')
    : locations(workspace, home, 'opencode.json', '.config/opencode/opencode.json')
  for (const file of configs) {
    const config = parseJsonObject(await io.text(file.path))
    if (!config) continue
    const lists = settings === 'pi' ? [config.packages] : [config.plugin, config.plugins]
    if (lists.some((list) => Array.isArray(list) && list.some(isSuperpowersPackage))) {
      return { source: file.label, remediation: `Disable the Superpowers package in ${file.label} and restart the agent.` }
    }
  }
  return null
}

async function agentConflictFor(
  io: Files, workspace: string, home: string, profile: AgentProfile
): Promise<SuperpowersConflict | null> {
  switch (profile.settings) {
    case 'claude': return detectClaudeSuperpowers(io, workspace, home)
    case 'gemini': return detectGeminiSuperpowers(io, home)
    case 'codex': return detectCodexSuperpowers(io, workspace, home)
    case 'pi':
    case 'opencode': return detectPackageConflict(io, workspace, home, profile.settings)
    case undefined: return null
  }
}

function skillRootsFor(workspace: string, home: string, profile: AgentProfile): ConfigLocation[] {
  const roots = ['.agents/skills', ...profile.skillRoots ?? []].flatMap((dir) => locations(workspace, home, dir).reverse())
  if (home) {
    for (const dir of profile.homeSkillRoots ?? []) roots.push({ path: joinPath(home, dir), label: `~/${dir}` })
  }
  return roots
}

export async function checkPreflight(input: {
  io: Files & { run: Runner }
  workspacePath: string
  homeDir: string
  agent: string | null
}): Promise<PreflightReport> {
  const workspacePath = trimTrailingSlash(input.workspacePath)
  const homeDir = input.homeDir.trim() ? trimTrailingSlash(input.homeDir.trim()) : ''
  const profile = agentProfile(input.agent)
  const skillRoots = skillRootsFor(workspacePath, homeDir, profile)

  const [agentConflict, versionOutput, listedSkillRoots] = await Promise.all([
    agentConflictFor(input.io, workspacePath, homeDir, profile),
    input.io.run('openspec', ['--version'], { cwd: workspacePath, timeoutMs: OPENSPEC_VERSION_TIMEOUT_MS }),
    Promise.all(skillRoots.map((root) => input.io.list(root.path, { linkedDirectories: true })))
  ])

  let superpowers = agentConflict
  if (!superpowers) {
    for (let index = 0; index < skillRoots.length; index += 1) {
      const root = skillRoots[index]
      const match = (listedSkillRoots[index] ?? []).find(
        (entry) => entry.directory && SUPERPOWERS_SKILL_NAMES.has(entry.name.toLowerCase())
      )
      if (match) {
        const source = `${root.label}/${match.name}`
        superpowers = {
          source,
          remediation: `Remove ${source} before running OpenSpec Pilot procedures.`
        }
        break
      }
    }
  }

  const foundSkills = new Set<WorkflowSkillId>()
  let hasOrcaOpenspec = false

  for (const entries of listedSkillRoots) {
    for (const entry of entries ?? []) {
      if (!entry.directory) {
        continue
      }
      if (entry.name === 'orca-openspec') {
        hasOrcaOpenspec = true
      }
      const skill = DIR_TO_SKILL.get(entry.name)
      if (skill) foundSkills.add(skill)
    }
  }

  const openspecCli = versionOutput !== null && versionOutput.trim().length > 0
  const installedSkills = SKILL_ORDER.filter((id) => foundSkills.has(id))
  const hasExtendedProfile = foundSkills.has('continue') && foundSkills.has('verify')

  const profileHint = !openspecCli
    ? HINT_INSTALL_CLI
    : !foundSkills.has('propose') || !foundSkills.has('apply')
      ? HINT_INSTALL_SKILLS
      : !hasExtendedProfile
        ? HINT_EXTENDED_PROFILE
        : null

  return {
    superpowers,
    openspecCli,
    installedSkills,
    hasExtendedProfile,
    hasOrcaOpenspec,
    profileHint
  }
}
