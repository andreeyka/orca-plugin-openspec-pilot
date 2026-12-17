import { isRecord, parseJsonObject } from './json'
import type { OrcaWorkerApi } from 'orca/worker'
import type { AgentState, ChatContext, ChatTarget, NewChatTarget, OpenSession, SendResult } from './protocol'
import type { Runner } from './pull-requests'

const SESSION_PREFIX = 'orca_session_id:'
const ORCA = process.env.ORCA_CLI_COMMAND || (process.platform === 'linux' ? 'orca-ide' : 'orca')

interface LocalWorkspace {
  id: string
  path: string
  kind: 'folder' | 'worktree'
}

// The workspace list may prefix the CLI's worktree ID with the workspace kind.
export function matchesWorkspaceId(workspace: LocalWorkspace, id: string): boolean {
  return workspace.id === id || workspace.id === `${workspace.kind}:${id}`
}

function scope(workspace: LocalWorkspace): string[] {
  return ['--worktree', workspace.kind === 'folder' ? workspace.id : `path:${workspace.path}`]
}

async function agentCommand(run: Runner, workspace: LocalWorkspace, args: string[], timeoutMs = 10_000) {
  const raw = await run(ORCA, ['agent', ...args, '--environment', 'local', '--json'], { cwd: workspace.path, timeoutMs })
  const envelope = parseJsonObject(raw)
  return envelope?.ok === true && isRecord(envelope.result) ? envelope.result : null
}

function isState(value: unknown): value is AgentState {
  return value === 'waiting' || value === 'done' || value === 'working' || value === 'blocked'
}

const UNAVAILABLE = 'Could not confirm the chat in this workspace. Check the local Orca CLI and refresh.'

export async function chatContext(
  orca: OrcaWorkerApi,
  run: Runner,
  workspace: LocalWorkspace
): Promise<ChatContext> {
  const [{ agents }, live] = await Promise.all([
    orca.host.call('agents.list', { workspaceId: workspace.id }),
    agentCommand(run, workspace, ['list', ...scope(workspace)])
  ])
  const sessions: OpenSession[] = []
  if (Array.isArray(live?.agents)) {
    const seen = new Set<string>()
    for (const row of live.agents) {
      if (!isRecord(row)) return { kind: 'unavailable', problem: UNAVAILABLE }
      if (row.kind !== 'chat') continue
      if (row.hostId !== 'local' || typeof row.agent !== 'string' || !row.agent ||
          (workspace.kind === 'worktree' && (typeof row.worktreeId !== 'string' || !matchesWorkspaceId(workspace, row.worktreeId))) ||
          typeof row.orcaSessionId !== 'string' || !row.orcaSessionId || seen.has(row.orcaSessionId) || !isState(row.state)) {
        return { kind: 'unavailable', problem: UNAVAILABLE }
      }
      seen.add(row.orcaSessionId)
      sessions.push({
        target: { kind: 'chat', agent: row.agent, sessionId: row.orcaSessionId },
        title: typeof row.title === 'string' ? row.title : '',
        state: row.state
      })
    }
  }
  if (live?.truncated || agents.filter((agent) => !agent.terminalId).length > sessions.length) {
    return { kind: 'unavailable', problem: UNAVAILABLE }
  }
  if (sessions.length) return { kind: 'current', sessions }
  // Never mix terminals with native chats, or offer a new launch over an open chat.
  for (const agent of agents) {
    if (!agent.terminalId) continue
    sessions.push({
      target: { kind: 'terminal', terminalId: agent.terminalId, agent: agent.agent },
      title: agent.title ?? '',
      state: agent.state
    })
  }
  if (sessions.length) return { kind: 'current', sessions }
  if (!Array.isArray(live?.agents)) return { kind: 'unavailable', problem: UNAVAILABLE }
  const available = await agentCommand(run, workspace, ['installed', ...scope(workspace)])
  if (!Array.isArray(available?.agents)) return { kind: 'unavailable', problem: UNAVAILABLE }
  const installed: Extract<ChatContext, { kind: 'start' }>['agents'] = []
  for (const row of available.agents) {
    if (!isRecord(row) || typeof row.id !== 'string' || !row.id || typeof row.name !== 'string') continue
    installed.push({ id: row.id, name: row.name, preferred: row.default === true })
  }
  return installed.length
    ? { kind: 'start', agents: installed }
    : { kind: 'unavailable', problem: 'Install a chat agent in Orca and refresh.' }
}

export async function sendToChat(
  run: Runner,
  workspace: LocalWorkspace,
  target: ChatTarget | NewChatTarget,
  text: string
): Promise<SendResult> {
  let opened: ChatTarget | undefined
  let sessionId: string
  if (target.kind === 'new') {
    // Orca can fall back to a terminal. Keep user input out of the launch until
    // the host confirms a structured chat handle.
    const launch = await agentCommand(run, workspace, [
      'launch', ...scope(workspace), '--agent', target.agent, '--surface', 'chat', '--focus'
    ], 20_000)
    const outcome = launch?.outcome
    if (!isRecord(outcome) || outcome.kind !== 'structured' || typeof outcome.handle !== 'string' ||
        !outcome.handle.startsWith(SESSION_PREFIX) || outcome.handle.length === SESSION_PREFIX.length) {
      return { sent: false, message: 'Orca did not confirm a new chat. No message sent. Check the agent’s chat support and refresh.' }
    }
    sessionId = outcome.handle.slice(SESSION_PREFIX.length)
    opened = { kind: 'chat', agent: target.agent, sessionId }
  } else {
    sessionId = target.sessionId
  }
  const result = await agentCommand(run, workspace, [
    'send', '--id', SESSION_PREFIX + sessionId, `--text=${text}`
  ], 15_000)
  const receipt = result?.receipt
  if (result?.status !== 'accepted' || !isRecord(receipt) || receipt.orcaSessionId !== sessionId) {
    return { sent: false, opened, message: 'Delivery was not confirmed. Check the chat before sending again.' }
  }
  return {
    sent: true,
    opened,
    message: receipt.delivery === 'admitted_queued' ? 'Message queued in chat.' : opened ? 'Chat started.' : 'Sent to chat.'
  }
}
