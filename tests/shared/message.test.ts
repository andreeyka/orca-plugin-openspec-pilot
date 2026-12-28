import { assert, test } from 'orca/testing'
import { agentBlocker, needsConfirmation, type GuidedIntent } from '../../src/shared/message'
import type { ConfirmMode, PilotStep, ProcedureId, WorkspaceSnapshot } from '../../src/shared/protocol'

test('only done allows terminal input while a native chat can also accept input in waiting', () => {
  assert.equal(agentBlocker('terminal', 'done'), null)
  assert.equal(agentBlocker('terminal', 'working'), 'blockers.terminalWorking')
  assert.equal(agentBlocker('terminal', 'waiting'), 'blockers.terminalWaiting')
  assert.equal(agentBlocker('terminal', 'blocked'), 'blockers.terminalBlocked')
  for (const state of [null, undefined]) {
    assert.equal(agentBlocker('terminal', state), 'worker.targetClosedOrUnavailable')
  }
  assert.equal(agentBlocker('chat', 'done'), null)
  assert.equal(agentBlocker('chat', 'waiting'), null)
  assert.equal(agentBlocker('chat', 'working'), 'blockers.agent.working')
  assert.equal(agentBlocker('chat', 'blocked'), 'blockers.agent.blocked')
})

function snapshot(mode: ConfirmMode, step: PilotStep | null, sessionLocked = true): WorkspaceSnapshot {
  return {
    confirmBeforeSend: mode,
    sessionLocked,
    task: step ? { step } : null
  } as WorkspaceSnapshot
}

const procedure = (id: ProcedureId): GuidedIntent => ({ kind: 'procedure', change: 'add-dark-mode', procedure: id })

test('only the first guided message, the start of implementation, parallel workers and finishing ask for review', () => {
  const reviewed = (step: PilotStep | null, intent: GuidedIntent, locked = true) =>
    needsConfirmation(snapshot('irreversible', step, locked), intent)

  // Before the lock every guided action is the one that locks the workspace.
  for (const id of ['init', 'explore', 'new', 'propose'] as const) {
    assert.equal(reviewed(null, procedure(id), false), true)
  }
  for (const id of ['explore', 'continue', 'propose', 'ff'] as const) {
    assert.equal(reviewed('start', procedure(id)), false)
    assert.equal(reviewed('build-plan', procedure(id)), false)
  }

  assert.equal(reviewed('review-plan', procedure('apply')), true)
  assert.equal(reviewed('review-plan', procedure('update')), false)
  assert.equal(reviewed('review-plan', procedure('explore')), false)

  assert.equal(reviewed('apply', procedure('apply')), false)
  assert.equal(reviewed('apply', procedure('update')), false)
  assert.equal(reviewed('verify-finish', procedure('apply')), false)
  assert.equal(reviewed('verify-finish', procedure('verify')), false)

  for (const step of ['review-plan', 'apply', 'verify-finish'] as const) {
    assert.equal(reviewed(step, procedure('parallel')), true)
    assert.equal(reviewed(step, procedure('finish')), true)
  }
})

test('a repeated plan request always opens review without changing the other procedures', () => {
  const waiting = { ...snapshot('never', 'start'), pendingPlan: 'add-dark-mode' }
  assert.equal(needsConfirmation(waiting, procedure('propose')), true)
  assert.equal(needsConfirmation(waiting, procedure('ff')), true)
  assert.equal(needsConfirmation(waiting, procedure('explore')), false)
})

test('the review setting can ask for every guided action or for none', () => {
  for (const intent of [procedure('finish'), procedure('continue')]) {
    for (const locked of [true, false]) {
      assert.equal(needsConfirmation(snapshot('always', 'apply', locked), intent), true)
      assert.equal(needsConfirmation(snapshot('never', 'review-plan', locked), intent), false)
    }
  }
})
