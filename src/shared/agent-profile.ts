// Only known directory names are used for filesystem discovery. Agent IDs
// arrive from Orca and must never be interpolated into paths.
export interface AgentProfile {
  invocation: '/' | '$' | '/skill:' | 'prose'
  settings?: 'claude' | 'gemini' | 'codex' | 'opencode' | 'pi'
  skillRoots?: readonly string[]
  homeSkillRoots?: readonly string[]
}

const CLAUDE: AgentProfile = { invocation: '/', settings: 'claude', skillRoots: ['.claude/skills'] }
const GEMINI: AgentProfile = {
  invocation: 'prose',
  settings: 'gemini',
  skillRoots: ['.gemini/skills'],
  homeSkillRoots: ['.gemini/config/skills', '.gemini/antigravity-cli/skills']
}
const OPENCODE: AgentProfile = {
  invocation: '/',
  settings: 'opencode',
  skillRoots: ['.opencode/skills'],
  homeSkillRoots: ['.config/opencode/skills']
}

const PROFILES: ReadonlyMap<string, AgentProfile> = new Map<string, AgentProfile>([
  ['claude', CLAUDE],
  ['claude-agent-teams', CLAUDE],
  ['openclaude', CLAUDE],
  ['gemini', GEMINI],
  ['antigravity', GEMINI],
  ['opencode', OPENCODE],
  ['opencode2', OPENCODE],
  ['codex', { invocation: '$', settings: 'codex', skillRoots: ['.codex/skills'] }],
  ['pi', { invocation: '/skill:', settings: 'pi', skillRoots: ['.pi/skills'], homeSkillRoots: ['.pi/agent/skills'] }],
  ['kimi', { invocation: '/skill:', skillRoots: ['.kimi/skills'] }],
  ['rovo', { invocation: 'prose', skillRoots: ['.rovodev/skills'] }],
  ['rovodev', { invocation: 'prose', skillRoots: ['.rovodev/skills'] }],
  ['gsd', { invocation: 'prose' }],
  ['codeassistant', { invocation: 'prose' }],
  ['codebuddy', { invocation: '/', skillRoots: ['.codebuddy/skills'] }],
  ['devin', { invocation: '/', skillRoots: ['.devin/skills'] }],
  ['trae', { invocation: '/', skillRoots: ['.trae/skills'] }],
  ['reasonix', { invocation: '/', skillRoots: ['.reasonix/skills'] }],
  ['zcode', { invocation: '/', skillRoots: ['.zcode/skills'] }],
  ['autohand', { invocation: '/', skillRoots: ['.autohand/skills'] }],
  ['minimax-code', { invocation: '/', skillRoots: ['.minimax/skills'] }],
  ['qoder', { invocation: '/', skillRoots: ['.qoder/skills'] }],
  ['qoder-cn', { invocation: '/', skillRoots: ['.qoder/skills'] }],
  ['goose', { invocation: '/', skillRoots: ['.goose/skills'] }],
  ['kiro', { invocation: '/', skillRoots: ['.kiro/skills'] }],
  ['crush', { invocation: '/', skillRoots: ['.crush/skills'] }],
  ['aug', { invocation: '/', skillRoots: ['.augment/skills'] }],
  ['command-code', { invocation: '/', skillRoots: ['.commandcode/skills'] }],
  ['continue', { invocation: '/', skillRoots: ['.continue/skills'] }],
  ['mistral-vibe', { invocation: '/', skillRoots: ['.vibe/skills'] }],
  ['qwen-code', { invocation: '/', skillRoots: ['.qwen/skills'] }],
  ['hermes', { invocation: '/', skillRoots: ['.hermes/skills'] }],
  ['openclaw', { invocation: '/', skillRoots: ['skills'] }],
  ['grok', { invocation: '/', skillRoots: ['.grok/skills'] }]
])

export function agentProfile(agent: string | null): AgentProfile {
  return PROFILES.get(agent?.trim().toLowerCase() ?? '') ?? { invocation: '/' }
}
