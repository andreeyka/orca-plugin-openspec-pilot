import { assert, test } from 'orca/testing'
import { fakeFiles } from '../support/fake-files'
import { checkPreflight } from '../../src/openspec/preflight'
import type { RunOptions, Runner } from '../../src/shared/pull-requests'

const HOME = '/home/dev'
const WS = '/ws/demo-app'

function makeIo(tree: Record<string, string>, runResult: string | null = '2.4.0\n') {
  const calls: { command: string; args: string[]; options?: number | RunOptions }[] = []
  const run: Runner = async (command, args, options) => {
    calls.push({ command, args, options })
    return runResult
  }
  return { ...fakeFiles(tree), run, calls }
}

test('Claude global Superpowers enabled reports conflict with exact plugin key remediation', async () => {
  const io = makeIo({
    [`${HOME}/.claude/settings.json`]: JSON.stringify({
      enabledPlugins: {
        'superpowers@anthropic-plugin-directory': true
      }
    })
  })

  const report = await checkPreflight({ io, workspacePath: WS, homeDir: HOME, agent: 'claude' })

  assert.deepEqual(report.superpowers, {
    source: '~/.claude/settings.json',
    remediation:
      'claude plugin disable superpowers\n# or in .claude/settings.local.json: { "enabledPlugins": { "superpowers@anthropic-plugin-directory": false } }'
  })
})

test('Claude workspace settings.local.json disabling the plugin key overrides global true', async () => {
  const io = makeIo({
    [`${HOME}/.claude/settings.json`]: JSON.stringify({
      enabledPlugins: {
        'superpowers@anthropic-plugin-directory': true
      }
    }),
    [`${WS}/.claude/settings.local.json`]: JSON.stringify({
      enabledPlugins: {
        'superpowers@anthropic-plugin-directory': false
      }
    })
  })

  const report = await checkPreflight({ io, workspacePath: WS, homeDir: HOME, agent: 'claude' })
  assert.equal(report.superpowers, null)
})

test('Claude bare superpowers false clears earlier namespaced true and workspace plugins dir', async () => {
  const io = makeIo({
    [`${HOME}/.claude/settings.json`]: JSON.stringify({
      enabledPlugins: {
        'superpowers@anthropic-plugin-directory': true
      }
    }),
    [`${WS}/.claude/settings.json`]: JSON.stringify({
      enabledPlugins: {
        superpowers: false
      }
    }),
    [`${WS}/.claude/plugins/superpowers/plugin.json`]: '{}'
  })

  const report = await checkPreflight({ io, workspacePath: WS, homeDir: HOME, agent: 'claude' })
  assert.equal(report.superpowers, null)

  const dirOnlyIo = makeIo({
    [`${WS}/.claude/plugins/superpowers/plugin.json`]: '{}'
  })
  const dirOnly = await checkPreflight({ io: dirOnlyIo, workspacePath: WS, homeDir: HOME, agent: 'Claude' })
  assert.deepEqual(dirOnly.superpowers, {
    source: '.claude/plugins/superpowers',
    remediation: 'claude plugin disable superpowers\n# or in .claude/settings.local.json: { "enabledPlugins": { "superpowers": false } }'
  })
})

test('malformed JSON in Claude settings.local.json does not throw and preserves global detection', async () => {
  const io = makeIo({
    [`${HOME}/.claude/settings.json`]: JSON.stringify({
      enabledPlugins: {
        'superpowers@anthropic-plugin-directory': true
      }
    }),
    [`${WS}/.claude/settings.local.json`]: '{ "enabledPlugins": { broken json'
  })

  const report = await checkPreflight({ io, workspacePath: WS, homeDir: HOME, agent: 'claude' })
  assert.ok(report.superpowers !== null)
  assert.equal(report.superpowers.source, '~/.claude/settings.json')
  assert.ok(report.superpowers.remediation.includes('superpowers@anthropic-plugin-directory'))
})

test('Antigravity and Gemini detect ~/.gemini/config/plugins/superpowers unless disabled, and Codex ignores it', async () => {
  const activeIo = makeIo({
    [`${HOME}/.gemini/config/plugins/superpowers/plugin.json`]: JSON.stringify({ name: 'superpowers' })
  })

  const antigravity = await checkPreflight({ io: activeIo, workspacePath: WS, homeDir: HOME, agent: 'antigravity' })
  assert.deepEqual(antigravity.superpowers, {
    source: '~/.gemini/config/plugins/superpowers',
    remediation: 'Set "plugins": { "superpowers": { "enabled": false } } in ~/.gemini/config/config.json'
  })

  const gemini = await checkPreflight({ io: activeIo, workspacePath: WS, homeDir: HOME, agent: 'gemini' })
  assert.deepEqual(gemini.superpowers, antigravity.superpowers)

  const codex = await checkPreflight({ io: activeIo, workspacePath: WS, homeDir: HOME, agent: 'codex' })
  assert.equal(codex.superpowers, null)

  const disabledByConfigIo = makeIo({
    [`${HOME}/.gemini/config/plugins/superpowers/plugin.json`]: JSON.stringify({ name: 'superpowers' }),
    [`${HOME}/.gemini/config/config.json`]: JSON.stringify({
      plugins: {
        superpowers: { enabled: false }
      }
    })
  })
  const cleared = await checkPreflight({ io: disabledByConfigIo, workspacePath: WS, homeDir: HOME, agent: 'antigravity' })
  assert.equal(cleared.superpowers, null)

  const malformedConfigIo = makeIo({
    [`${HOME}/.gemini/config/plugins/superpowers/plugin.json`]: JSON.stringify({ name: 'superpowers' }),
    [`${HOME}/.gemini/config/config.json`]: '{not-json'
  })
  const malformed = await checkPreflight({ io: malformedConfigIo, workspacePath: WS, homeDir: HOME, agent: 'gemini' })
  assert.equal(malformed.superpowers?.source, '~/.gemini/config/plugins/superpowers')

  const disabledByPluginJsonIo = makeIo({
    [`${HOME}/.gemini/config/plugins/superpowers/plugin.json`]: JSON.stringify({ disabled: true })
  })
  const disabledByManifest = await checkPreflight({
    io: disabledByPluginJsonIo,
    workspacePath: WS,
    homeDir: HOME,
    agent: 'antigravity'
  })
  assert.equal(disabledByManifest.superpowers, null)
})

test('universal .agents/skills/using-superpowers conflict is detected across agents', async () => {
  const workspaceSkillIo = makeIo({
    [`${WS}/.agents/skills/using-superpowers/SKILL.md`]: '# using-superpowers'
  })
  for (const agent of ['codex', 'claude', 'antigravity', null]) {
    const report = await checkPreflight({ io: workspaceSkillIo, workspacePath: WS, homeDir: HOME, agent })
    assert.ok(report.superpowers !== null)
    assert.equal(report.superpowers.source, '.agents/skills/using-superpowers')
    assert.ok(report.superpowers.remediation.includes('Remove .agents/skills/using-superpowers'))
  }

  const homeSkillIo = makeIo({
    [`${HOME}/.agents/skills/superpowers/SKILL.md`]: '# superpowers'
  })
  const homeReport = await checkPreflight({ io: homeSkillIo, workspacePath: WS, homeDir: HOME, agent: 'kimi' })
  assert.ok(homeReport.superpowers !== null)
  assert.equal(homeReport.superpowers.source, '~/.agents/skills/superpowers')
})

test('OpenSpec CLI, core vs extended workflow profile, and orca-openspec skill detection', async () => {
  const noCliIo = makeIo({}, null)
  const noCli = await checkPreflight({ io: noCliIo, workspacePath: WS, homeDir: HOME, agent: 'codex' })
  assert.equal(noCli.openspecCli, false)
  assert.deepEqual(noCli.installedSkills, [])
  assert.equal(noCli.hasExtendedProfile, false)
  assert.equal(noCli.hasOrcaOpenspec, false)
  assert.equal(noCli.profileHint, 'Install OpenSpec CLI (`npm install -g @fission-ai/openspec`) and run `openspec init`.')
  assert.deepEqual(noCliIo.calls, [
    { command: 'openspec', args: ['--version'], options: { cwd: WS, timeoutMs: 5_000 } }
  ])

  const cliOnlyIo = makeIo({}, '2.4.0\n')
  const cliOnly = await checkPreflight({ io: cliOnlyIo, workspacePath: WS, homeDir: HOME, agent: 'codex' })
  assert.equal(cliOnly.openspecCli, true)
  assert.equal(cliOnly.profileHint, 'Run `openspec config profile` and `openspec update` to install OpenSpec workflow skills.')

  const coreOnlyIo = makeIo(
    {
      [`${WS}/.agents/skills/openspec-propose/SKILL.md`]: '',
      [`${WS}/.agents/skills/openspec-apply-change/SKILL.md`]: '',
      [`${WS}/.agents/skills/openspec-archive-change/SKILL.md`]: '',
      [`${WS}/.agents/skills/openspec-explore/SKILL.md`]: ''
    },
    '2.4.0\n'
  )
  const coreOnly = await checkPreflight({ io: coreOnlyIo, workspacePath: WS, homeDir: HOME, agent: 'claude' })
  assert.equal(coreOnly.openspecCli, true)
  assert.deepEqual(coreOnly.installedSkills, ['explore', 'propose', 'apply', 'archive'])
  assert.equal(coreOnly.hasExtendedProfile, false)
  assert.equal(coreOnly.hasOrcaOpenspec, false)
  assert.equal(
    coreOnly.profileHint,
    'Enable step-by-step continue and verify skills: `openspec config profile` then `openspec update`.'
  )

  const extendedIo = makeIo(
    {
      [`${WS}/.agents/skills/openspec-propose/SKILL.md`]: '',
      [`${WS}/.agents/skills/openspec-apply-change/SKILL.md`]: '',
      [`${HOME}/.claude/skills/openspec-continue-change/SKILL.md`]: '',
      [`${WS}/.claude/skills/openspec-verify-change/SKILL.md`]: '',
      [`${HOME}/.agents/skills/orca-openspec/SKILL.md`]: ''
    },
    '2.4.0\n'
  )
  const extended = await checkPreflight({ io: extendedIo, workspacePath: WS, homeDir: HOME, agent: 'claude' })
  assert.equal(extended.openspecCli, true)
  assert.deepEqual(extended.installedSkills, ['continue', 'propose', 'apply', 'verify'])
  assert.equal(extended.hasExtendedProfile, true)
  assert.equal(extended.hasOrcaOpenspec, true)
  assert.equal(extended.profileHint, null)

  const geminiSkillsIo = makeIo(
    {
      [`${HOME}/.gemini/config/skills/openspec-propose/SKILL.md`]: '',
      [`${HOME}/.gemini/config/skills/openspec-apply-change/SKILL.md`]: '',
      [`${HOME}/.gemini/antigravity-cli/skills/openspec-continue-change/SKILL.md`]: '',
      [`${HOME}/.gemini/antigravity-cli/skills/openspec-verify-change/SKILL.md`]: '',
      [`${HOME}/.gemini/antigravity-cli/skills/orca-openspec/SKILL.md`]: ''
    },
    '2.4.0\n'
  )
  const geminiSkills = await checkPreflight({ io: geminiSkillsIo, workspacePath: WS, homeDir: HOME, agent: 'antigravity' })
  assert.deepEqual(geminiSkills.installedSkills, ['continue', 'propose', 'apply', 'verify'])
  assert.equal(geminiSkills.hasExtendedProfile, true)
  assert.equal(geminiSkills.hasOrcaOpenspec, true)
  assert.equal(geminiSkills.profileHint, null)
})

test('a shared Superpowers installation blocks every Orca profile, including provider aliases', async () => {
  const io = makeIo({ [`${WS}/.agents/skills/using-superpowers/SKILL.md`]: '# Conflict' })
  const agents = [
    'claude', 'claude-agent-teams', 'codebuddy', 'openclaude', 'codex', 'devin', 'ante',
    'trae', 'muse', 'dsh', 'reasonix', 'zcode', 'autohand', 'opencode',
    'opencode2', 'mimo-code', 'minimax-code', 'pi', 'omp', 'prime-agent', 'qoder',
    'qoder-cn', 'gemini', 'antigravity', 'aider', 'goose', 'amp', 'kilo',
    'kiro', 'crush', 'aug', 'cline', 'codebuff', 'freebuff', 'command-code',
    'continue', 'cursor', 'droid', 'kimi', 'mistral-vibe', 'qwen-code', 'rovo',
    'hermes', 'openclaw', 'copilot', 'grok', 'jcode'
  ]
  for (const agent of agents) {
    const report = await checkPreflight({ io, workspacePath: WS, homeDir: HOME, agent })
    assert.equal(report.superpowers?.source, '.agents/skills/using-superpowers', agent)
  }
})

test('agent-specific Superpowers settings are isolated to the selected provider and its aliases', async () => {
  for (const example of [
    { agents: ['claude-agent-teams', 'openclaude'], file: '.claude/settings.json',
      content: '{"enabledPlugins":{"superpowers@example":true}}' },
    { agents: ['codex'], file: '.codex/config.toml', content: '[plugins."superpowers@example"]\nenabled = true' },
    { agents: ['pi'], file: '.pi/agent/settings.json', content: '{"packages":["git:github.com/example-org/superpowers"]}' },
    { agents: ['opencode', 'opencode2'], file: '.config/opencode/opencode.json',
      content: '{"plugin":["superpowers@git+https://github.com/example-org/superpowers.git"]}' },
    { agents: ['kimi'], file: '.kimi/skills/using-superpowers/SKILL.md', content: '# Conflict' },
    { agents: ['rovo'], file: '.rovodev/skills/superpowers/SKILL.md', content: '# Conflict' }
  ]) {
    const io = makeIo({ [`${HOME}/${example.file}`]: example.content })
    for (const agent of example.agents) {
      const report = await checkPreflight({ io, workspacePath: WS, homeDir: HOME, agent })
      assert.equal(report.superpowers?.source, `~/${example.file.replace('/SKILL.md', '')}`, agent)
    }
    assert.equal((await checkPreflight({ io, workspacePath: WS, homeDir: HOME, agent: 'dsh' })).superpowers, null)
  }
})

test('disabled local Codex plugin overrides the same plugin globally and independent sections are ignored', async () => {
  const io = makeIo({
    [`${HOME}/.codex/config.toml`]: '[plugins."superpowers@example"]\nenabled = true\n',
    [`${WS}/.codex/config.toml`]: '[plugins."superpowers@example"]\nenabled = false # disable\n[plugins."other"]\nenabled = true'
  })
  const report = await checkPreflight({ io, workspacePath: WS, homeDir: HOME, agent: 'codex' })
  assert.equal(report.superpowers, null)
})

test('checkPreflight localizes hints and remediation text in Russian', async () => {
  const io = makeIo(
    { [`${HOME}/.claude/settings.json`]: '{"enabledPlugins":{"superpowers@example":true}}' },
    null
  )
  const report = await checkPreflight({ io, workspacePath: WS, homeDir: HOME, agent: 'claude', locale: 'ru' })
  assert.ok(report.superpowers?.remediation.includes('# или в .claude/settings.local.json'))
  assert.ok(report.profileHint?.includes('Установите OpenSpec CLI'))
})
