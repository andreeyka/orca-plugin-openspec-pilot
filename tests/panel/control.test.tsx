import { assert, mockHost, mount, test } from 'orca/testing'
import { mock } from 'node:test'
import * as pilot from '../support/pilot'
import scenarios from './scenarios'
import type { ChatFocus, SendMessage } from '../../src/shared/protocol'

test('nested plan checks and More actions return to the section that opened them', async () => {
  const view = await mount(pilot, { host: mockHost(scenarios.reviewPlanWithSpecs), locale: 'en' })
  try {
    for (const name of ['Specs', 'Tasks']) {
      await view.press({ type: 'ListItem', text: new RegExp(name) })
      await view.press({ text: 'View' })
      assert.ok(view.find({ type: 'Heading', text: 'Plan checks' }))
      await view.press({ label: 'More actions' })
      await view.press({ label: 'Back' })
      assert.ok(view.find({ type: 'Heading', text: 'Plan checks' }))
      await view.press({ label: `Back to ${name}` })
      assert.ok(view.find({ type: 'Heading', text: name }))
      await view.press({ label: 'Back to materials' })
      assert.ok(view.find({ text: 'Materials' }))
    }
    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
  } finally {
    await view.unmount()
  }
})

test('the blocking issue link on Tasks opens the findings inside the control panel', async () => {
  const view = await mount(pilot, { host: mockHost(scenarios.reviewBlocked), locale: 'en' })
  try {
    await view.press({ type: 'ListItem', text: /Tasks/ })
    await view.press({ text: 'Review 1 blocking issue' })
    assert.ok(view.find({ type: 'Heading', text: 'Plan checks' }))
    assert.ok(view.find({ text: /Add a scenario to the queue requirement/ }))
    await view.press({ label: 'Back to Tasks' })
    assert.ok(view.find({ type: 'Heading', text: 'Tasks' }))
  } finally {
    await view.unmount()
  }
})

test('resolving the last finding returns to Tasks and a later refresh leaves the reader there', async () => {
  let scene = scenarios.workersAndFindings
  const host = mockHost({ requests: {
    ...scene.requests,
    'workspace.get': input => scene.requests['workspace.get'](input)
  } })
  const view = await mount(pilot, { host, locale: 'en' })
  try {
    await view.press({ type: 'ListItem', text: /Tasks/ })
    await view.press({ text: 'View' })
    assert.ok(view.find({ type: 'Heading', text: 'Plan checks' }))
    scene = scenarios.implementingWithWorkers
    await view.press({ label: 'Refresh' })
    assert.ok(view.find({ type: 'Heading', text: 'Tasks' }))
    assert.equal(view.find({ text: 'View' }), null)
    scene = scenarios.workersAndFindings
    await view.press({ label: 'Refresh' })
    assert.ok(view.find({ type: 'Heading', text: 'Tasks' }))
    await view.press({ label: 'Back to materials' })
    assert.ok(view.find({ text: 'Materials' }))
  } finally {
    await view.unmount()
  }
})

test('the visible control follows tab changes without a status event and keeps the plan summary', async () => {
  const { requests } = scenarios.questionInActiveTab
  let focus: ChatFocus = { kind: 'chat', sessionId: 'chat-43' }
  let checks = 0
  const host = mockHost({ requests: {
    ...requests,
    'chat.context': input => ({ ...requests['chat.context'](input), focus }),
    'chat.focus': () => { checks++; return focus }
  } })
  mock.timers.enable({ apis: ['setInterval'] })
  try {
    const view = await mount(pilot, { host, locale: 'ru-RU', visible: true })
    try {
      const question = { text: /Which copy should we keep/ }
      assert.ok(view.find({ text: 'ЭТАП 3 ИЗ 5' }))
      assert.ok(view.find({ text: 'Ревью плана' }))
      assert.ok(view.find({ text: '2 требования · 1 сценарий' }))
      assert.ok(view.find({ type: 'Text', text: 'NOTE-42' }))
      assert.ok(view.find({ type: 'Text', text: 'feat/note-42-offline-sync' }))
      assert.equal(view.find({ type: 'Button', text: /NOTE-42/ }), null)
      assert.ok(view.find({ type: 'Text', text: 'Merge conflicts' }))
      assert.equal(view.find({ text: 'Активный чат' }), null)
      assert.equal(view.findAll({ type: 'Spinner', label: 'Работает' }).length, 1)
      assert.equal(view.find({ text: /занят|Агент работает/ }), null)
      assert.equal(view.find(question), null)
      await view.setVisible(false)
      focus = { kind: 'chat', sessionId: 'chat-42' }
      mock.timers.tick(2_000)
      await view.settled()
      assert.equal(checks, 0)
      await view.setVisible(true)
      mock.timers.tick(2_000)
      await view.settled()
      assert.ok(checks > 0)
      assert.ok(view.find(question))
      assert.ok(view.find({ text: '2 требования · 1 сценарий' }))
      assert.ok(view.find({ text: 'Материалы' }))
      assert.equal(view.find({ type: 'Select' }), null)
      assert.equal(view.find({ type: 'Spinner', label: 'Работает' }), null)
      assert.ok(view.find({ type: 'Text', text: '● Ждёт ответа' }))
      assert.equal(view.find({ text: 'Merge conflicts' }), null)
      assert.ok(view.find({ type: 'Text', text: /Offline sync and conflict resolution/ }))
      assert.equal(view.find({ type: 'ListItem', text: /Offline sync and conflict resolution/ }), null)
      await view.press({ label: 'Другие действия' })
      assert.ok(view.find({ text: 'feat/note-42-offline-sync' }))
      assert.ok(view.find({ text: 'Изменение · note-42-offline-sync' }))
      assert.deepEqual(view.errors, [])
      assert.deepEqual(view.warnings, [])
    } finally {
      await view.unmount()
    }
  } finally {
    mock.timers.reset()
  }
})

test('a tab change during the agent read resamples the selected chat without waiting for a status event', async () => {
  const first = scenarios.questionInActiveTab.requests
  const last = scenarios.multipleChats.requests
  let reads = 0
  const host = mockHost({ requests: {
    ...first,
    'chat.focus': () => reads > 1 ? last['chat.focus']() : first['chat.focus'](),
    'chat.context': input => {
      reads++
      if (reads === 1) return first['chat.context'](input)
      const selected = last['chat.context'](input)
      return reads === 2 ? { ...selected, context: { kind: 'switching' as const } } : selected
    }
  } })
  const view = await mount(pilot, { host })
  try {
    assert.ok(view.find({ text: /Which copy should we keep/ }))
    await view.press({ label: 'Refresh' })
    assert.equal(reads, 3)
    assert.ok(view.find({ text: 'Merge conflicts' }))
    assert.equal(view.find({ text: /Which copy should we keep/ }), null)
    assert.equal(view.find({ type: 'Skeleton' }), null)
    assert.deepEqual(view.errors, [])
  } finally {
    await view.unmount()
  }
})

for (const missing of ['layout', 'listing', 'request', 'confirmation', 'persistent'] as const) {
  test(`the control keeps the skeleton through a missing chat sample: ${missing}`, async () => {
    const first = scenarios.questionInActiveTab.requests
    const second = scenarios.multipleChats.requests
    const issue = 'The selected chat cannot be confirmed'
    let reads = 0
    let sends = 0
    const host = mockHost({ requests: {
      ...first,
      'chat.focus': () => missing === 'confirmation' && reads === 2 ? { kind: 'unavailable' } : second['chat.focus'](),
      'chat.context': input => {
        reads++
        if (reads === 1) return first['chat.context'](input)
        const target = second['chat.context'](input)
        if (missing === 'persistent' || (reads === 2 && missing === 'listing')) {
          return { ...target, context: { kind: 'unavailable', problem: issue } }
        }
        if (reads === 2 && missing === 'layout') return { ...target, focus: { kind: 'unavailable' } }
        if (reads === 2 && missing === 'request') throw new Error(issue)
        return target
      },
      'message.send': () => { sends++; return { kind: 'uncertain' } }
    } })
    mock.timers.enable({ apis: ['setInterval'] })
    try {
      const view = await mount(pilot, { host, visible: true, locale: 'en' })
      try {
        await view.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'p1', state: 'working', receivedAt: 1 })
        const checkLoading = () => {
          assert.ok(view.find({ type: 'Skeleton' }), 'Waiting for a confirmed chat must keep the skeleton')
          assert.ok(view.find({ text: 'Materials' }), 'Materials stay available during the retry')
          assert.equal(view.find({ text: /Which copy should we keep|Could not confirm|cannot be confirmed/ }), null)
          assert.equal(view.find({ type: 'Button', text: /…$/ }), null)
        }
        checkLoading()
        const tick = async () => {
          mock.timers.tick(500)
          await view.settled()
        }
        if (missing === 'listing') {
          await view.setVisible(false)
          await tick()
          assert.equal(reads, 2)
          await view.setVisible(true)
        }
        await tick()
        if (missing === 'persistent') {
          checkLoading()
          await tick()
          assert.ok(view.find({ text: issue }), 'An unresolved chat must show the reason')
          assert.equal(view.findAll({ type: 'Button', text: /…$/ }).some(action => !action.disabled), false)
          assert.equal(view.find({ text: 'Merge conflicts' }), null)
          assert.equal(reads, 4)
          await tick()
          assert.equal(reads, 4)
        } else {
          assert.ok(view.find({ text: 'Merge conflicts' }), 'The confirmed chat replaces the placeholders')
          assert.equal(view.find({ text: issue }), null)
        }
        assert.equal(view.find({ type: 'Skeleton' }), null)
        assert.equal(sends, 0)
        assert.deepEqual(view.errors, [])
      } finally {
        await view.unmount()
      }
    } finally {
      mock.timers.reset()
    }
  })
}

const stages = [
  { scenario: 'setupRequired', action: 'Set up OpenSpec…' },
  { scenario: 'step0FreshWorkspace', action: 'Create plan…' },
  { scenario: 'boundStart', action: 'Create plan…' },
  { scenario: 'buildingPlan', action: 'Complete plan…' },
  { scenario: 'reviewBlocked', action: 'Revise plan…' },
  { scenario: 'reviewWithoutFindings', action: 'Start implementation…' },
  { scenario: 'implementingBeforeFirstRun', action: 'Continue implementation…' },
  { scenario: 'verifyingBeforeArchive', action: 'Verify result…' },
  { scenario: 'sealedCompletedWorkspace', action: null },
  { scenario: 'permissionRequired', action: null },
  { scenario: 'questionInActiveTab', action: null },
  { scenario: 'multipleChats', action: null },
  { scenario: 'terminalWaiting', action: null },
  { scenario: 'busyChat', action: null }
] as const

for (const { scenario, action } of stages) {
  test(`control panel suggests one eligible procedure or holds dispatch in ${scenario}`, async () => {
    const sent: SendMessage[] = []
    const view = await mount(pilot, { host: mockHost({ requests: {
      ...scenarios[scenario].requests,
      'message.send': input => {
        sent.push(input)
        return { kind: 'uncertain' }
      }
    } }) })
    try {
      const actions = view.findAll({ type: 'Button', text: /…$/ })
      assert.deepEqual(actions.map(entry => entry.text), action ? [action] : [])
      assert.equal(view.find({ type: 'Textarea' }), null)
      if (action) {
        await view.press(actions[0])
        assert.ok(view.find({ text: 'Review assignment' }))
        assert.equal(view.find({ type: 'Textarea' }), null)
        await view.press({ text: 'Cancel' })
      }
      assert.deepEqual(sent, [])
      assert.deepEqual(view.errors, [])
      assert.deepEqual(view.warnings, [])
      assert.deepEqual(view.refusals, [])
    } finally {
      await view.unmount()
    }
  })
}

test('verification and archiving are distinct actions and neither advances the stage on preview', async () => {
  const view = await mount(pilot, { host: mockHost(scenarios.verifyingBeforeArchive) })
  try {
    await view.press({ text: 'Verify result…' })
    await view.toggle({ label: 'Full message' })
    assert.match(String(view.find({ type: 'CodeView' })?.props.code), /openspec-verify-change/)
    await view.press({ text: 'Cancel' })
    await view.press({ label: 'More actions' })
    await view.press({ text: 'Verify and archive…' })
    await view.toggle({ label: 'Full message' })
    assert.match(String(view.find({ type: 'CodeView' })?.props.code), /archive/)
    await view.press({ text: 'Cancel' })
    assert.ok(view.find({ text: 'Verify result…' }))
    assert.deepEqual(view.errors, [])
  } finally {
    await view.unmount()
  }
})

test('switching workspaces in control view retries through layout lag without flashing a focus warning', async () => {
  const first = scenarios.step0FreshWorkspace.requests
  const second = scenarios.multipleChats.requests
  let currentWorkspace: 'first' | 'second' = 'first'
  let secondReads = 0
  const host = mockHost({ requests: {
    ...first,
    'workspace.get': input => (currentWorkspace === 'first' ? first : second)['workspace.get'](input),
    'chat.focus': () => currentWorkspace === 'first' ? { kind: 'outside' } : second['chat.focus'](),
    'chat.context': input => {
      if (currentWorkspace === 'first') return first['chat.context'](input)
      secondReads++
      const target = second['chat.context'](input)
      return secondReads === 1 ? { ...target, focus: { kind: 'unavailable' } } : target
    }
  } })
  mock.timers.enable({ apis: ['setInterval'] })
  try {
    const view = await mount(pilot, { host, visible: true, locale: 'en' })
    try {
      assert.ok(view.find({ text: 'Create plan…' }))
      currentWorkspace = 'second'
      await view.emit('workspace.changed', {
        context: { workspaceId: 'w2', displayName: 'NOTE-42', branch: 'feat/note-42-offline-sync', terminals: [] }
      })
      assert.equal(secondReads, 1)
      assert.ok(view.find({ type: 'Skeleton' }))
      assert.equal(view.find({ text: /Could not confirm the active chat/ }), null)
      mock.timers.tick(500)
      await view.settled()
      assert.equal(secondReads, 2)
      assert.ok(view.find({ text: 'Merge conflicts' }))
      assert.equal(view.find({ text: /Could not confirm the active chat/ }), null)
      assert.equal(view.find({ type: 'Skeleton' }), null)
      assert.deepEqual(view.errors, [])
    } finally {
      await view.unmount()
    }
  } finally {
    mock.timers.reset()
  }
})

test('switching to an unfocused or non-local workspace settles immediately without focus retries', async () => {
  const first = scenarios.multipleChats.requests
  const remote = scenarios.workspaceNotLocal.requests
  let switched = false
  let remoteReads = 0
  const host = mockHost({ requests: {
    ...first,
    'workspace.get': input => (switched ? remote : first)['workspace.get'](input),
    'chat.focus': () => switched ? { kind: 'unavailable' } : first['chat.focus'](),
    'chat.context': input => {
      if (!switched) return first['chat.context'](input)
      remoteReads++
      return { workspaceId: null, context: { kind: 'unavailable', problem: 'Remote workspace unsupported.' } }
    }
  } })
  const view = await mount(pilot, { host, visible: true, locale: 'en' })
  try {
    assert.ok(view.find({ text: 'Merge conflicts' }))
    switched = true
    await view.emit('workspace.changed', {
      context: { workspaceId: 'remote-1', displayName: 'Remote', branch: 'main', terminals: [] }
    })
    assert.equal(remoteReads, 1)
    assert.equal(view.find({ type: 'EmptyState' })?.props.title, 'Workspace not found')
    assert.equal(view.find({ type: 'Skeleton' }), null)
    assert.deepEqual(view.errors, [])
  } finally {
    await view.unmount()
  }
})

test('an unresolved focused chat quietly recovers after a slow startup without spamming focus checks', async () => {
  const first = scenarios.questionInActiveTab.requests
  const second = scenarios.multipleChats.requests
  const issue = 'Could not confirm the active chat.'
  let reads = 0
  let ready = false
  const host = mockHost({ requests: {
    ...first,
    'chat.focus': () => second['chat.focus'](),
    'chat.context': input => {
      reads++
      if (reads === 1) return first['chat.context'](input)
      const target = second['chat.context'](input)
      return ready ? target : { ...target, context: { kind: 'unavailable', problem: issue } }
    }
  } })
  mock.timers.enable({ apis: ['setInterval'] })
  try {
    const view = await mount(pilot, { host, visible: true, locale: 'en' })
    try {
      const tick = async () => {
        mock.timers.tick(500)
        await view.settled()
      }
      await view.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'p1', state: 'working', receivedAt: 1 })
      await tick()
      await tick()
      assert.ok(view.find({ text: issue }))
      assert.equal(reads, 4)
      ready = true
      for (let i = 0; i < 5; i++) {
        await tick()
        assert.equal(reads, 4)
      }
      await tick()
      assert.equal(reads, 5)
      assert.ok(view.find({ text: 'Merge conflicts' }))
      assert.equal(view.find({ text: issue }), null)
      assert.deepEqual(view.errors, [])
    } finally {
      await view.unmount()
    }
  } finally {
    mock.timers.reset()
  }
})
