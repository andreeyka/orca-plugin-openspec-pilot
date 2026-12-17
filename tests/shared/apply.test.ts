import { assert, test } from 'orca/testing'
import { buildCommand, buildTargetPrefix, composeMessage, translateOpsx } from '../../src/shared/apply'

const ticket = { key: 'PROJ-7', url: null }

test('fills the change and the ticket into the command', () => {
  assert.deepEqual(buildCommand('/opsx:apply {change}', { change: 'add-dark-mode', ticket: null }), { text: '/opsx:apply add-dark-mode' })
  assert.deepEqual(buildCommand('/work {ticket}', { change: 'proj-7-dark-mode', ticket }), { text: '/work PROJ-7' })
})

test('a command that needs a ticket refuses a change without one', () => {
  assert.ok('refused' in buildCommand('/work {ticket}', { change: 'add-dark-mode', ticket: null }))
})

test('a change name with a control character is never typed', () => {
  for (const name of ['x\r!rm -rf ~', 'x\nsecond line', 'x\u001b[2J', `x${String.fromCharCode(0x2028)}y`]) {
    assert.ok('refused' in buildCommand('/opsx:apply {change}', { change: name, ticket: null }), JSON.stringify(name))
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

test('buildCommand substitutes artifact, branch, change and ticket and translates for target agent', () => {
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

test('the installed providers use their own command syntax without translating any user input', () => {
  for (const { agents, prefix } of [
    { agents: ['claude', 'claude-agent-teams', 'openclaude', 'opencode', 'opencode2', 'dsh'], prefix: '/' },
    { agents: ['codex'], prefix: '$' },
    { agents: ['kimi', 'pi'], prefix: '/skill:' },
    { agents: ['antigravity', 'gemini', 'rovo'], prefix: 'Use the ' }
  ]) {
    for (const agent of agents) {
      const expected = `${prefix}openspec-explore${prefix === 'Use the ' ? ' skill' : ''}`
      const command = translateOpsx('/opsx:explore', agent)
      assert.equal(command, expected, agent)
      assert.deepEqual(composeMessage(command, '/opsx:verify', false), { text: `${expected}\n\n/opsx:verify` })
    }
  }
})

test('native chats accept line breaks but terminal input stays on one line and rejects controls', () => {
  assert.deepEqual(composeMessage('/plan', '   ', true), { text: '/plan' })
  assert.deepEqual(composeMessage('/plan', ' only docs ', true), { text: '/plan only docs' })
  assert.deepEqual(composeMessage('', 'Line one\nLine two', false), { text: 'Line one\nLine two' })
  assert.ok('refused' in composeMessage('/plan', 'Line one\nLine two', true))
  for (const terminal of [true, false]) {
    for (const text of ['', '  ', '\u001b[2J', 'a\rb', 'a\u2028b', 'a\u0000b', 'x'.repeat(8001)]) {
      assert.ok('refused' in composeMessage('', text, terminal))
    }
  }
})

test('Russian locale localizes refusals while keeping commands and target prefixes in English', () => {
  const command = buildCommand('/opsx:explore {change}', { change: 'add-dark-mode' }, 'claude', 'ru')
  assert.deepEqual(command, { text: '/openspec-explore add-dark-mode' })

  const missingTicket = buildCommand('/opsx:apply {ticket}', { change: 'add-dark-mode', ticket: null }, 'claude', 'ru')
  assert.ok('refused' in missingTicket && /тикета/.test(missingTicket.refused))

  const pointer = buildTargetPrefix('add-dark-mode', 'specs/ui/spec.md', 'Requirement: Theme', 'ru')
  assert.deepEqual(pointer, { text: 'Regarding openspec/changes/add-dark-mode/specs/ui/spec.md (Requirement: Theme): ' })

  const badPointer = buildTargetPrefix('add-dark-mode', 'tasks.md', 'bad\nline', 'ru')
  assert.ok('refused' in badPointer && /управляющий символ/.test(badPointer.refused))

  const multilineTerminal = composeMessage('/plan', 'Первая\nВторая', true, 'ru')
  assert.ok('refused' in multilineTerminal && /одну строку/.test(multilineTerminal.refused))

  const russianNote = composeMessage('/openspec-explore add-dark-mode', 'Сделай перевод', false, 'ru')
  assert.deepEqual(russianNote, { text: '/openspec-explore add-dark-mode\n\nСделай перевод' })
})
