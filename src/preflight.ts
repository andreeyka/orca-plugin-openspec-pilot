import type { Files } from './changes'
import type { Runner } from './pull-requests'

export type WorkflowSkillId =
  | 'explore'
  | 'new'
  | 'continue'
  | 'propose'
  | 'ff'
  | 'update'
  | 'apply'
  | 'verify'
  | 'sync'
  | 'archive'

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

const SKILL_ORDER: readonly WorkflowSkillId[] = [
  'explore',
  'new',
  'continue',
  'propose',
  'ff',
  'update',
  'apply',
  'verify',
  'sync',
  'archive'
]

const DIR_TO_SKILL: Record<string, WorkflowSkillId> = {
  'openspec-explore': 'explore',
  'openspec-new-change': 'new',
  'openspec-continue-change': 'continue',
  'openspec-propose': 'propose',
  'openspec-ff-change': 'ff',
  'openspec-update-change': 'update',
  'openspec-apply-change': 'apply',
  'openspec-verify-change': 'verify',
  'openspec-sync-specs': 'sync',
  'openspec-archive-change': 'archive'
}

const HINT_INSTALL_CLI = 'Install OpenSpec CLI (`npm install -g @fission-ai/openspec`) and run `openspec init`.'
const HINT_INSTALL_SKILLS = 'Run `openspec config profile` and `openspec update` to install OpenSpec workflow skills.'
const HINT_EXTENDED_PROFILE =
  'Enable step-by-step continue and verify skills: `openspec config profile` then `openspec update`.'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseJsonObject(text: string | null): Record<string, unknown> | null {
  if (!text) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(text)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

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

interface SkillRoot {
  path: string
  displayPrefix: string
  universal: boolean
}

function skillRootsFor(workspacePath: string, homeDir: string, agent: string): SkillRoot[] {
  const candidates: SkillRoot[] = [
    { path: joinPath(workspacePath, '.agents/skills'), displayPrefix: '.agents/skills', universal: true }
  ]
  if (homeDir) {
    candidates.push({ path: joinPath(homeDir, '.agents/skills'), displayPrefix: '~/.agents/skills', universal: true })
  }
  if (agent === 'claude') {
    candidates.push({ path: joinPath(workspacePath, '.claude/skills'), displayPrefix: '.claude/skills', universal: false })
    if (homeDir) {
      candidates.push({ path: joinPath(homeDir, '.claude/skills'), displayPrefix: '~/.claude/skills', universal: false })
    }
  } else if (agent === 'antigravity' || agent === 'gemini') {
    if (homeDir) {
      candidates.push(
        { path: joinPath(homeDir, '.gemini/config/skills'), displayPrefix: '~/.gemini/config/skills', universal: false },
        {
          path: joinPath(homeDir, '.gemini/antigravity-cli/skills'),
          displayPrefix: '~/.gemini/antigravity-cli/skills',
          universal: false
        }
      )
    }
  }

  const seen = new Set<string>()
  return candidates.filter((root) => {
    if (seen.has(root.path)) {
      return false
    }
    seen.add(root.path)
    return true
  })
}

export async function checkPreflight(input: {
  io: Files & { run: Runner }
  workspacePath: string
  homeDir: string
  agent: string | null
}): Promise<PreflightReport> {
  const workspacePath = trimTrailingSlash(input.workspacePath)
  const homeDir = input.homeDir.trim() ? trimTrailingSlash(input.homeDir.trim()) : ''
  const agent = (input.agent ?? '').trim().toLowerCase()
  const skillRoots = skillRootsFor(workspacePath, homeDir, agent)

  const [agentConflict, versionOutput, listedSkillRoots] = await Promise.all([
    agent === 'claude'
      ? detectClaudeSuperpowers(input.io, workspacePath, homeDir)
      : agent === 'antigravity' || agent === 'gemini'
        ? detectGeminiSuperpowers(input.io, homeDir)
        : Promise.resolve(null),
    input.io.run('openspec', ['--version'], { cwd: workspacePath, timeoutMs: OPENSPEC_VERSION_TIMEOUT_MS }),
    Promise.all(skillRoots.map((root) => input.io.list(root.path)))
  ])

  let superpowers = agentConflict
  if (!superpowers) {
    for (let index = 0; index < skillRoots.length; index += 1) {
      const root = skillRoots[index]
      if (!root.universal) {
        continue
      }
      const match = (listedSkillRoots[index] ?? []).find(
        (entry) => entry.directory && SUPERPOWERS_SKILL_NAMES.has(entry.name.toLowerCase())
      )
      if (match) {
        const source = `${root.displayPrefix}/${match.name}`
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
      if (Object.prototype.hasOwnProperty.call(DIR_TO_SKILL, entry.name)) {
        foundSkills.add(DIR_TO_SKILL[entry.name])
      }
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
