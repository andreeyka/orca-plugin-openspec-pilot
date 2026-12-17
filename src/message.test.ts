import { assert, test } from 'orca/testing'
import { needsConfirmation, type GuidedIntent } from './message'
import type { ConfirmMode, PilotStep, ProcedureId, WorkspaceSnapshot } from './protocol'

function snapshot(mode: ConfirmMode, step: PilotStep | null, sessionLocked = true): WorkspaceSnapshot {
  return {
    confirmBeforeSend: mode,
    sessionLocked,
    task: step ? { step } : null
  } as WorkspaceSnapshot
}

const procedure = (id: ProcedureId): GuidedIntent => ({ kind: 'procedure', change: 'add-dark-mode', procedure: id })
const TASK: GuidedIntent = { kind: 'task', change: 'add-dark-mode', task: '1.1 store the flag' }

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
  assert.equal(reviewed('review-plan', TASK), true)
  assert.equal(reviewed('review-plan', procedure('update')), false)
  assert.equal(reviewed('review-plan', procedure('explore')), false)

  assert.equal(reviewed('apply', procedure('apply')), false)
  assert.equal(reviewed('apply', TASK), false)
  assert.equal(reviewed('apply', procedure('update')), false)
  assert.equal(reviewed('verify-finish', procedure('apply')), false)
  assert.equal(reviewed('verify-finish', procedure('verify')), false)

  for (const step of ['review-plan', 'apply', 'verify-finish'] as const) {
    assert.equal(reviewed(step, procedure('parallel')), true)
    assert.equal(reviewed(step, procedure('finish')), true)
  }
})

test('the review setting can ask for every guided action or for none', () => {
  for (const intent of [procedure('finish'), procedure('continue'), TASK]) {
    for (const locked of [true, false]) {
      assert.equal(needsConfirmation(snapshot('always', 'apply', locked), intent), true)
      assert.equal(needsConfirmation(snapshot('never', 'review-plan', locked), intent), false)
    }
  }
})
