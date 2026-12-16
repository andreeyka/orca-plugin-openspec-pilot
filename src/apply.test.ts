import { assert, test } from 'orca/testing'
import { applyText, buildCommand, buildTargetPrefix, translateOpsx } from './apply'

const ticket = { key: 'PROJ-7', url: null }

test('fills the change and the ticket into the command', () => {
  assert.deepEqual(applyText('/opsx:apply {change}', 'add-dark-mode', null), { text: '/opsx:apply add-dark-mode' })
  assert.deepEqual(applyText('/work {ticket}', 'proj-7-dark-mode', ticket), { text: '/work PROJ-7' })
})

test('a command that needs a ticket refuses a change without one', () => {
  assert.ok('refused' in applyText('/work {ticket}', 'add-dark-mode', null))
})

test('a change name with a control character is never typed', () => {
  for (const name of ['x\r!rm -rf ~', 'x\nsecond line', 'x\u001b[2J', `x${String.fromCharCode(0x2028)}y`]) {
    assert.ok('refused' in applyText('/opsx:apply {change}', name, null), JSON.stringify(name))
  }
})

test('translates OpenSpec 2.4 canonical /opsx commands into each agent skill invocation syntax', () => {
  assert.equal(translateOpsx('/opsx:continue proj-7', 'claude'), '/openspec-continue-change proj-7')
  assert.equal(translateOpsx('/opsx:continue proj-7', 'codex'), '$openspec-continue-change proj-7')
  assert.equal(translateOpsx('/opsx:propose proj-7', 'kimi'), '/skill:openspec-propose proj-7')
  assert.equal(translateOpsx('/opsx:verify proj-7', 'antigravity'), 'Use the openspec-verify-change skill: proj-7')
  assert.equal(translateOpsx('/opsx:explore', 'gemini'), 'Use the openspec-explore skill')
  assert.equal(
    translateOpsx('If every task is done, run /opsx:archive proj-7.', 'antigravity'),
    'If every task is done, run the openspec-archive-change skill proj-7.'
  )
  assert.equal(translateOpsx('/opsx:unknown-cmd proj-7', 'codex'), '/opsx:unknown-cmd proj-7')
})

test('buildCommand substitutes artifact, branch, change, ticket and task and translates for target agent', () => {
  assert.deepEqual(
    buildCommand(
      '/opsx:continue {change} -- {artifact} on {branch}',
      { change: 'proj-7', ticket, artifact: 'specs', branch: 'feat/proj-7' },
      'codex'
    ),
    { text: '$openspec-continue-change proj-7 -- specs on feat/proj-7' }
  )
  assert.ok(
    'refused' in buildCommand('/opsx:continue {change} {artifact}', { change: 'proj-7', artifact: 'specs\nrm' }, 'claude')
  )
})

test('buildTargetPrefix formats a clean pointer and rejects any control character', () => {
  assert.deepEqual(buildTargetPrefix('proj-42', 'specs/webhooks/spec.md', 'Requirement: Idempotency'), {
    text: 'Regarding openspec/changes/proj-42/specs/webhooks/spec.md (Requirement: Idempotency): '
  })
  assert.deepEqual(buildTargetPrefix('changes/archive/2026-12-17-proj-42', 'design.md', null), {
    text: 'Regarding openspec/changes/archive/2026-12-17-proj-42/design.md: '
  })
  for (const hostile of ['Req\r\n!id', 'Req\nnext', 'Req\u001b[31m', `Req${String.fromCharCode(0x2029)}`]) {
    assert.ok('refused' in buildTargetPrefix('proj-42', 'specs/webhooks/spec.md', hostile), JSON.stringify(hostile))
  }
})
