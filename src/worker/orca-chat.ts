import { hasControlCharacter } from '../shared/apply'
import { createTranslator, type Locale } from '../shared/i18n/index'
import { isRecord, parseJsonObject } from '../shared/json'
import type { OrcaWorkerApi } from 'orca/worker'
import { sameTarget, type AgentModel, type AgentState, type ChatAttention, type ChatContext, type ChatTarget, type NewChatTarget, type OpenSession, type PilotTarget, type SendResult } from '../shared/protocol'
import type { Runner } from '../shared/pull-requests'

// Orca waits for the provider on the first listing; the panel keeps working meanwhile.
const MODELS_TIMEOUT_MS = 60_000
// A panel Select refuses more than 500 options.
const MAX_MODELS = 200
export const ORCA_CLI = process.env.ORCA_CLI_COMMAND || (process.platform === 'linux' ? 'orca-ide' : 'orca')

interface LocalWorkspace {
  id: string
  projectId?: string | null
  path: string
  kind: 'folder' | 'worktree'
}

function scope(workspace: LocalWorkspace): string[] {
  const useSelector = workspace.kind === 'folder' || workspace.id.startsWith('identity:')
  return ['--worktree', useSelector ? workspace.id : `path:${workspace.path}`]
}

// The layout and CLI rows use the repository and path even for an identity selector.
export function orcaWorkspaceKey(workspace: LocalWorkspace): string | null {
  if (workspace.kind === 'folder') return workspace.id
  return workspace.projectId ? `${workspace.projectId}::${workspace.path}` : null
}

async function agentCommand(run: Runner, workspace: LocalWorkspace, args: string[], timeoutMs = 10_000) {
  const raw = await run(ORCA_CLI, ['agent', ...args, '--environment', 'local', '--json'], {
    cwd: workspace.path, timeoutMs, allowNonZeroStdout: args[0] === 'send'
  }).catch(() => null)
  const envelope = parseJsonObject(raw)
  if (envelope?.ok === true && isRecord(envelope.result)) return { result: envelope.result }
  const error = envelope?.ok === false && isRecord(envelope.error) ? envelope.error : null
  return { errorCode: error?.code }
}

// A line the editor can be asked for: a whole number from 1, small enough to be a line of a document.
const MAX_LINE = 1_000_000

export const editorLine = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_LINE ? value : null

// Shows a workspace file in Orca's editor with the cursor on a line. Orca's `editor.open` has no
// position, so this goes through the CLI. False when this Orca cannot do it; the caller then opens
// the file without a position.
export async function openFileAtLine(run: Runner, workspace: LocalWorkspace, path: string, line: number): Promise<boolean> {
  const raw = await run(ORCA_CLI, [
    'file', 'open', '--path', path, '--line', String(line), ...scope(workspace), '--focus', '--environment', 'local', '--json'
  ], { cwd: workspace.path, timeoutMs: 10_000, allowNonZeroStdout: true }).catch(() => null)
  const envelope = parseJsonObject(raw)
  return envelope?.ok === true && isRecord(envelope.result) && envelope.result.opened === true
}

function isState(value: unknown): value is AgentState {
  return value === 'waiting' || value === 'done' || value === 'working' || value === 'blocked'
}

export function isSessionId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value)
}

const sessionAddress = (id: string): string => `orca_session_id:${id}`

function launchedSessionId(outcome: unknown): string | null {
  if (!isRecord(outcome) || outcome.kind !== 'structured' || !isSessionId(outcome.sessionId)) return null
  // Launch can return the chat tab handle. Both it and a session address must name the reported session.
  const { sessionId, handle } = outcome
  return handle === `structured-agent-session-${sessionId}` || handle === sessionAddress(sessionId) ? sessionId : null
}

export interface ChatContextOptions {
  owner?: PilotTarget
  readAttention?: boolean
}

// A newly opened chat tab exists in Orca's layout and responds to `agent read` before its
// first turn appears in `agent list`. Only admit a verified focused chat in this workspace:
// an empty start-session (`entries: []`, `limited: false`) is ready; an active turn reports
// its live state; an unlisted transcript with history and no live state stays unknown.
export function unlistedFocusedSession(
  raw: unknown,
  sessionId: string,
  readAttention = true
): OpenSession | null {
  if (!isRecord(raw) || raw.orcaSessionId !== sessionId || raw.kind !== 'chat' ||
      raw.source !== 'chat' || typeof raw.agent !== 'string' || !raw.agent || !Array.isArray(raw.entries)) {
    return null
  }
  const target: ChatTarget = { kind: 'chat', agent: raw.agent, sessionId }
  if (isState(raw.state)) {
    if (raw.state === 'done' && (raw.entries.length > 0 || raw.limited !== false)) return null
    const attention: ChatAttention | undefined =
      raw.state === 'blocked' ? { kind: 'approval' }
      : raw.state === 'waiting' ? { kind: 'question', text: readAttention ? lastQuestion(raw, target) : null }
      : undefined
    return { target, title: '', state: raw.state, ...(attention ? { attention } : {}) }
  }
  if (raw.state === undefined && raw.entries.length === 0 && raw.limited === false) {
    return { target, title: '', state: 'done' }
  }
  return null
}

export async function chatContext(
  orca: OrcaWorkerApi,
  run: Runner,
  workspace: LocalWorkspace,
  locale?: Locale,
  focusedSessionId?: string,
  pinnedTerminalId?: string,
  options?: ChatContextOptions
): Promise<ChatContext> {
  const tr = createTranslator(locale)
  const [listed, { result: live }] = await Promise.all([
    orca.host.call('agents.list', { workspaceId: workspace.id }).catch(() => null),
    agentCommand(run, workspace, ['list', ...scope(workspace)])
  ])
  // The host can reject the whole listing if a terminal has no valid state.
  if (!listed) return { kind: 'unavailable', problem: tr('worker.targetClosedOrUnavailable') }
  const { agents } = listed
  const sessions: OpenSession[] = []
  let paneKey: string | undefined
  const worktreeId = orcaWorkspaceKey(workspace)
  if (Array.isArray(live?.agents)) {
    const seen = new Set<string>()
    for (const row of live.agents) {
      if (!isRecord(row)) return { kind: 'unavailable', problem: tr('orcaChat.unavailable') }
      if (pinnedTerminalId && row.kind === 'terminal' && row.terminalHandle === pinnedTerminalId) {
        if (paneKey || row.hostId !== 'local' || row.worktreeId !== worktreeId ||
            typeof row.paneKey !== 'string' || !row.paneKey) {
          return { kind: 'unavailable', problem: tr('orcaChat.unavailable') }
        }
        paneKey = row.paneKey
      }
      if (row.kind !== 'chat') continue
      if (row.hostId !== 'local' || typeof row.agent !== 'string' || !row.agent ||
          (workspace.kind === 'worktree' && (!worktreeId || row.worktreeId !== worktreeId)) ||
          !isSessionId(row.orcaSessionId) || seen.has(row.orcaSessionId) || !isState(row.state)) {
        return { kind: 'unavailable', problem: tr('orcaChat.unavailable') }
      }
      seen.add(row.orcaSessionId)
      const target: ChatTarget = { kind: 'chat', agent: row.agent, sessionId: row.orcaSessionId }
      const session: OpenSession = {
        target,
        title: typeof row.title === 'string' ? row.title : '',
        state: row.state
      }
      sessions.push(session)
    }
  }
  if (live?.truncated || agents.filter((agent) => !agent.terminalId).length > sessions.length) {
    return { kind: 'unavailable', problem: tr('orcaChat.unavailable') }
  }
  // Native chats take precedence until a terminal owns the workspace. Then both
  // inventories must agree about its handle and the live pane it represents.
  if (pinnedTerminalId && (Boolean(paneKey) !== agents.some(agent => agent.terminalId === pinnedTerminalId))) {
    return { kind: 'unavailable', problem: tr('orcaChat.unavailable') }
  }
  const owner = options?.owner
  const ownerPresent = Boolean(owner && (
    owner.kind === 'chat'
      ? sessions.some(entry => sameTarget(entry.target, owner))
      : agents.some(agent => agent.terminalId === owner.terminalId)
  ))
  const focusedOwned = !owner || (owner.kind === 'chat' && owner.sessionId === focusedSessionId)
  const readAttention = options?.readAttention !== false && focusedOwned
  let resolvedByRead = false
  if (focusedSessionId && isSessionId(focusedSessionId) && (focusedOwned || !ownerPresent) &&
      Array.isArray(live?.agents) && !sessions.some(item => item.target.kind === 'chat' && item.target.sessionId === focusedSessionId)) {
    const { result } = await agentCommand(run, workspace, ['read', '--id', sessionAddress(focusedSessionId), '--limit', '1'])
    const unstarted = unlistedFocusedSession(result, focusedSessionId, readAttention)
    if (unstarted) {
      sessions.push(unstarted)
      resolvedByRead = true
    }
  }
  const nativeChats = sessions.length > 0
  for (const agent of agents) {
    if (!agent.terminalId || (pinnedTerminalId ? agent.terminalId !== pinnedTerminalId : nativeChats)) continue
    sessions.push({
      target: { kind: 'terminal', terminalId: agent.terminalId, agent: agent.agent },
      ...(paneKey ? { paneKey } : {}),
      title: agent.title ?? '',
      state: agent.state
    })
  }
  if (sessions.length) {
    // Never read the transcript of a background tab or of an ambiguous agent listing.
    if (readAttention && !resolvedByRead) {
      const selected = sessions.find(item => item.target.kind === 'chat' && item.target.sessionId === focusedSessionId)
      if (selected && selected.target.kind === 'chat') {
        const attention = await chatAttention(run, workspace, selected.target, selected.state)
        if (attention) selected.attention = attention
      }
    }
    return { kind: 'current', sessions }
  }
  if (!Array.isArray(live?.agents)) return { kind: 'unavailable', problem: tr('orcaChat.unavailable') }
  const { result: available } = await agentCommand(run, workspace, ['installed', ...scope(workspace)])
  if (!Array.isArray(available?.agents)) return { kind: 'unavailable', problem: tr('orcaChat.unavailable') }
  const installed: Extract<ChatContext, { kind: 'start' }>['agents'] = []
  for (const row of available.agents) {
    if (!isRecord(row) || typeof row.id !== 'string' || !row.id || typeof row.name !== 'string') continue
    installed.push({ id: row.id, name: row.name, preferred: row.default === true })
  }
  return installed.length
    ? { kind: 'start', agents: installed }
    : { kind: 'unavailable', problem: tr('orcaChat.installAgent') }
}

// Only surface a question at the end of the latest assistant message. A later user
// message or tool entry supersedes it. A question in a finished reply is advisory.
export function lastQuestion(raw: unknown, target: ChatTarget): string | null {
  if (!isRecord(raw) || raw.orcaSessionId !== target.sessionId || raw.agent !== target.agent ||
      raw.kind !== 'chat' || raw.source !== 'chat' || !Array.isArray(raw.entries)) return null
  const entry = raw.entries.at(-1)
  if (!isRecord(entry) || entry.kind !== 'message' || entry.role !== 'assistant' ||
      entry.shortened === true || typeof entry.text !== 'string') return null
  const lines = entry.text.trim().split(/\r?\n/u).map(line => line.trim())
  let end = lines.length - 1
  // A final question can be followed by a list of choices. Never promote a question
  // from earlier in a reply if the agent went on to answer it or resumed work.
  const questionEnd = /[?？][*_»”"')\]]*$/u
  const listItem = /^(?:[-*•]|\d+[.)]|\p{L}[.)])\s+/u
  while (end > 0 && !questionEnd.test(lines[end]) && (!lines[end] || listItem.test(lines[end]))) end--
  if (!questionEnd.test(lines[end])) return null
  let start = end
  while (start > 0 && lines[start - 1]) start--
  const paragraph = lines.slice(start, end + 1).join(' ')
  if (paragraph.includes('```') || lines.slice(0, start).filter(line => line.startsWith('```')).length % 2) return null
  const question = paragraph.length <= 480 ? paragraph : `…${paragraph.slice(-479)}`
  const withChoices = [question, ...lines.slice(end + 1).filter(Boolean)].join('\n')
  return withChoices.length <= 480 ? withChoices : question
}

async function chatAttention(
  run: Runner, workspace: LocalWorkspace, target: ChatTarget, state: AgentState
): Promise<ChatAttention | null> {
  if (state === 'working') return null
  if (state === 'blocked') return { kind: 'approval' }
  const { result } = await agentCommand(run, workspace, ['read', '--id', sessionAddress(target.sessionId), '--limit', '1'])
  // A finished assistant turn can still leave the host waiting for a person's choice.
  const text = result?.state === state || result?.state === 'done' ? lastQuestion(result, target) : null
  if (state === 'waiting') return { kind: 'question', text }
  return text ? { kind: 'reply', text } : null
}

const cleanText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' && !hasControlCharacter(value) ? value : null

// The models and reasoning efforts an agent takes at launch. Null when the agent takes
// no model there, the provider listed none or the listing did not arrive in time.
export async function agentModels(run: Runner, workspace: LocalWorkspace, agent: string): Promise<AgentModel[] | null> {
  const { result } = await agentCommand(run, workspace, ['models', '--agent', agent, ...scope(workspace)], MODELS_TIMEOUT_MS)
  if (!Array.isArray(result?.models)) return null
  const models: AgentModel[] = []
  const seen = new Set<string>()
  for (const row of result.models) {
    const id = isRecord(row) ? cleanText(row.id) : null
    if (!isRecord(row) || !id || seen.has(id) || models.length === MAX_MODELS) continue
    seen.add(id)
    const efforts: AgentModel['efforts'] = []
    for (const entry of Array.isArray(row.efforts) ? row.efforts : []) {
      const value = cleanText(isRecord(entry) ? entry.value : entry)
      if (!value || efforts.some((known) => known.id === value)) continue
      efforts.push({ id: value, label: (isRecord(entry) ? cleanText(entry.label) : null) ?? value })
    }
    models.push({ id, label: cleanText(row.label) ?? id, preferred: row.isDefault === true, efforts })
  }
  return models.length ? models : null
}

export async function sendToChat(
  run: Runner,
  workspace: LocalWorkspace,
  target: ChatTarget | NewChatTarget,
  text: string,
  locale?: Locale
): Promise<SendResult> {
  const tr = createTranslator(locale)
  let chat: ChatTarget
  if (target.kind === 'new') {
    // Orca can fall back to a terminal. Keep user input out of the launch until
    // the host confirms a structured chat handle.
    // The handler matched both against the worker's own listing; `=` keeps a value from reading as a flag.
    const options = target.model
      ? [`--model=${target.model}`, ...(target.effort ? [`--effort=${target.effort}`] : [])]
      : []
    const { result: launch } = await agentCommand(run, workspace, [
      'launch', ...scope(workspace), '--agent', target.agent, '--surface', 'chat', '--focus', ...options
    ], 20_000)
    const sessionId = launchedSessionId(launch?.outcome)
    if (!sessionId) {
      return { kind: 'refused', reason: tr('orcaChat.launchNotConfirmed') }
    }
    chat = { kind: 'chat', agent: target.agent, sessionId }
  } else {
    chat = target
  }
  const { result, errorCode } = await agentCommand(run, workspace, [
    'send', '--id', sessionAddress(chat.sessionId), `--text=${text}`
  ], 15_000)
  const opened = target.kind === 'new' ? chat : undefined
  // The CLI can return a structured error on non-zero exit. Only positive
  // refusals prove nothing was sent. Timeouts and unfamiliar errors do not.
  if (result?.status === 'refused' || result?.status === 'rejected' ||
      errorCode === 'incompatible_runtime' || errorCode === 'invalid_argument') {
    return { kind: 'refused', opened, reason: tr('orcaChat.refused') }
  }
  const receipt = result?.receipt
  if (result?.status !== 'accepted' || !isRecord(receipt) || receipt.orcaSessionId !== chat.sessionId) {
    return { kind: 'uncertain', opened }
  }
  return {
    kind: 'confirmed', target: chat, lock: 'none',
    delivery: receipt.delivery === 'admitted_queued' ? 'queued' : 'accepted'
  }
}
