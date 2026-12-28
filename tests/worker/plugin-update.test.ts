import { assert, mockHost, mountWorker, test, type MockHost } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import { fakeFiles } from '../support/fake-files'
import { register } from '../../src/worker/handlers'
import {
  checkableRepository,
  CHECK_KEY,
  cleanDiagnostic,
  compareWithGit,
  newestVersionTag,
  OUTCOME_KEY,
  parseInstallation,
  parseUpdateAnswer,
  parseVersion,
  PENDING_KEY,
  PLUGIN_ABOUT,
  registerPluginUpdate,
  releasePageUrl,
  tagQueryArgs,
  TAG_QUERY_ENV,
  type PluginAbout,
  type PluginUpdates
} from '../../src/worker/plugin-update'
import type { RunOptions } from '../../src/shared/pull-requests'

const REPOSITORY = 'https://github.com/example-org/orca-plugin-openspec-pilot'
const ABOUT: PluginAbout = { id: 'openspec-pilot', version: '1.3.3', repository: REPOSITORY }
const KEY = 'example-org.openspec-pilot'
const CLI = 'orca'
const HOUR = 60 * 60_000

const sha = (n: number) => n.toString(16).padStart(40, 'a')
const lsRemote = (...tags: string[]) => tags.map((tag, i) => `${sha(i)}\trefs/tags/${tag}`).join('\n') + '\n'
const envelope = (result: unknown) => JSON.stringify({ ok: true, result })
const failure = (code: string, message: string) => JSON.stringify({ id: 'local', ok: false, error: { code, message } })
const listed = (...plugins: { pluginKey: string; isDev?: boolean }[]) =>
  envelope({ plugins: plugins.map((plugin) => ({ version: '1.3.3', status: 'running', execution: 'trusted-worker', isDev: false, ...plugin })) })

interface Call {
  command: string
  args: string[]
  options?: number | RunOptions
}

type Responder = (command: string, args: string[]) => string | null | Promise<string | null>

function defaultResponder(tags = lsRemote('v1.2.0', 'v1.4.0')): Responder {
  return (command, args) => {
    if (command === 'git') return tags
    if (args[0] === 'plugin' && args[1] === 'list') return listed({ pluginKey: KEY })
    if (args[0] === 'plugin' && args[1] === 'update') {
      return envelope({ status: 'updated', pluginKey: KEY, version: '1.4.0', previousVersion: '1.3.3', approval: 'kept' })
    }
    return null
  }
}

function setUp(options: {
  host?: MockHost
  storage?: Record<string, unknown>
  settings?: Record<string, boolean>
  about?: PluginAbout
  respond?: Responder
  sending?: () => boolean
} = {}) {
  const calls: Call[] = []
  const host = options.host ?? mockHost({
    storage: options.storage as Record<string, never> | undefined,
    settings: options.settings
  })
  const respond = options.respond ?? defaultResponder()
  let updates: PluginUpdates | null = null
  const main = {
    default: (orca: OrcaWorkerApi) => {
      updates = registerPluginUpdate({
        orca,
        homeDir: '/home/dev',
        cli: CLI,
        about: options.about ?? ABOUT,
        isSending: options.sending ?? (() => false),
        run: async (command, args, runOptions) => {
          calls.push({ command, args, options: runOptions })
          return respond(command, args)
        }
      })
    }
  }
  const gitCalls = () => calls.filter((call) => call.command === 'git')
  const cliCalls = (name: string) => calls.filter((call) => call.command === CLI && call.args[1] === name)
  return { host, calls, main, gitCalls, cliCalls, updates: () => updates }
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise((done) => setTimeout(done, 1))
  assert.ok(condition(), 'condition not reached')
}

test('versions compare numerically and only plain vMAJOR.MINOR.PATCH tags count', () => {
  assert.deepEqual(parseVersion('1.10.0'), [1, 10, 0])
  assert.equal(parseVersion('1.5'), null)
  assert.equal(parseVersion('01.2.3'), null)
  assert.equal(newestVersionTag(lsRemote('v1.9.0', 'v1.10.0', 'v1.2.3')), 'v1.10.0')
  assert.equal(newestVersionTag(lsRemote('v1.4.0', 'v1.5.0-beta.1', 'latest', '1.6.0', 'v2.0', 'release/v3.0.0')), 'v1.4.0')
  assert.equal(newestVersionTag(''), null)
  assert.equal(newestVersionTag('garbage\nnot a line\n'), null)
  assert.equal(compareWithGit('1.3.3', 'v1.4.0'), 'newer')
  assert.equal(compareWithGit('1.4.0', 'v1.4.0'), 'same')
  assert.equal(compareWithGit('1.3.3', 'v1.1.0'), 'behind')
  assert.equal(compareWithGit('1.3.3', null), 'unknown')
  assert.equal(compareWithGit('dev', 'v1.4.0'), 'unknown')
})

test('only an https repository address without credentials is contacted, and only GitHub gets a tag page', () => {
  assert.equal(checkableRepository(REPOSITORY), REPOSITORY)
  assert.equal(checkableRepository('http://github.com/example-org/app'), null)
  assert.equal(checkableRepository('ssh://git@github.com/example-org/app.git'), null)
  assert.equal(checkableRepository('git@github.com:example-org/app.git'), null)
  assert.equal(checkableRepository('https://user:token@github.com/example-org/app'), null)
  assert.equal(checkableRepository('https://token@github.com/example-org/app'), null)
  assert.equal(checkableRepository('https://github.com/example-org/app?ref=main'), null)
  assert.equal(checkableRepository('https://github.com/example-org/app\n'), null)
  assert.equal(checkableRepository(null), null)
  assert.equal(releasePageUrl(REPOSITORY, 'v1.4.0'), `${REPOSITORY}/releases/tag/v1.4.0`)
  assert.equal(releasePageUrl(`${REPOSITORY}.git`, 'v1.4.0'), `${REPOSITORY}/releases/tag/v1.4.0`)
  assert.equal(releasePageUrl('https://gitlab.example.com/example-org/app', 'v1.4.0'), null)
  assert.equal(releasePageUrl(REPOSITORY, 'latest'), null)
})

test('the tag query disables credential helpers and prompts and allows only https or a rewrite to ssh', () => {
  assert.deepEqual(tagQueryArgs(REPOSITORY), [
    '-c', 'credential.helper=', '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always',
    '-c', 'protocol.ssh.allow=always', 'ls-remote', '--tags', '--refs', '--', REPOSITORY, 'refs/tags/v*'
  ])
  assert.deepEqual(TAG_QUERY_ENV, {
    GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes'
  })
  assert.equal(PLUGIN_ABOUT.id, 'openspec-pilot')
  assert.ok(parseVersion(PLUGIN_ABOUT.version))
  assert.ok(checkableRepository(PLUGIN_ABOUT.repository))
})

test('plugin list answers are trusted only for one validated, non-development copy', () => {
  assert.deepEqual(parseInstallation(listed({ pluginKey: KEY }, { pluginKey: 'example-org.other' }), 'openspec-pilot'), { kind: 'installed', key: KEY })
  assert.deepEqual(parseInstallation(listed({ pluginKey: 'local.openspec-pilot', isDev: true }), 'openspec-pilot'), { kind: 'dev' })
  assert.deepEqual(
    parseInstallation(listed({ pluginKey: 'local.openspec-pilot', isDev: true }, { pluginKey: KEY }), 'openspec-pilot'),
    { kind: 'several' }
  )
  assert.deepEqual(parseInstallation(listed({ pluginKey: 'bad key;rm.openspec-pilot' }), 'openspec-pilot'), { kind: 'unavailable' })
  assert.deepEqual(parseInstallation(listed({ pluginKey: 'example-org.other' }), 'openspec-pilot'), { kind: 'unavailable' })
  assert.deepEqual(parseInstallation(null, 'openspec-pilot'), { kind: 'unavailable' })
  assert.deepEqual(parseInstallation(failure('runtime_error', 'Plugin service is not available'), 'openspec-pilot'), { kind: 'unavailable' })
})

test('update answers map to updated, unchanged, approval, failed and unconfirmed', () => {
  assert.deepEqual(parseUpdateAnswer(envelope({ status: 'updated', version: '1.4.0', previousVersion: '1.3.3' })), {
    kind: 'updated', from: '1.3.3', to: '1.4.0'
  })
  assert.deepEqual(parseUpdateAnswer(envelope({ status: 'pinned', reason: 'pinned to commit 0123abc' })), {
    kind: 'unchanged', detail: 'pinned to commit 0123abc'
  })
  assert.deepEqual(parseUpdateAnswer(failure('approval_required', 'needs approval')), { kind: 'approval', detail: 'needs approval' })
  assert.deepEqual(parseUpdateAnswer(failure('approval_stale', 'approve again')), { kind: 'approval', detail: 'approve again' })
  assert.deepEqual(parseUpdateAnswer(failure('git_auth_failed', 'github.com refused')), { kind: 'failed', detail: 'github.com refused' })
  assert.deepEqual(parseUpdateAnswer(null), { kind: 'unconfirmed' })
  assert.deepEqual(parseUpdateAnswer('Updated, probably'), { kind: 'unconfirmed' })
  assert.equal(cleanDiagnostic('\u001b[31mred\u001b[0m\tand\u0007bell\nnext'), 'red and bell\nnext')
  assert.equal(cleanDiagnostic('x'.repeat(700))?.length, 600)
  assert.equal(cleanDiagnostic(42), null)
})

test('with the setting off nothing contacts Git until Check now, which always checks', async () => {
  const { host, main, gitCalls, cliCalls } = setUp({ settings: { checkForUpdates: false } })
  const worker = await mountWorker(main, { host })
  const idle = await worker.request('plugin.version', undefined)
  assert.equal(gitCalls().length, 0)
  assert.equal(idle.autoCheck, false)
  assert.equal(idle.check, 'never')
  assert.equal(idle.installed, '1.3.3')
  assert.equal(idle.latest, null)
  assert.equal(idle.canUpdate, false)

  const checked = await worker.request('plugin.version', { fresh: true })
  assert.equal(gitCalls().length, 1)
  const [call] = gitCalls()
  assert.deepEqual(call.args, tagQueryArgs(REPOSITORY))
  assert.deepEqual(call.options, { cwd: '/home/dev', timeoutMs: 10_000, env: TAG_QUERY_ENV })
  assert.equal(checked.check, 'ok')
  assert.equal(checked.latest, 'v1.4.0')
  assert.equal(checked.comparison, 'newer')
  assert.equal(checked.releaseUrl, `${REPOSITORY}/releases/tag/v1.4.0`)
  assert.equal(checked.canUpdate, true)
  assert.equal(cliCalls('list').length, 1)
  assert.deepEqual(cliCalls('list')[0].args, ['plugin', 'list', '--environment', 'local', '--json'])
  await worker.request('plugin.version', { fresh: true })
  assert.equal(gitCalls().length, 2)
})

test('a check from the same day is reused, a day-old one is repeated', async () => {
  const fresh = setUp({ storage: { [CHECK_KEY]: { at: Date.now() - 2 * HOUR, latest: 'v1.4.0', failed: false } } })
  const worker = await mountWorker(fresh.main, { host: fresh.host })
  const view = await worker.request('plugin.version', undefined)
  assert.equal(fresh.gitCalls().length, 0)
  assert.equal(view.latest, 'v1.4.0')
  assert.ok(view.checkedAt && Date.now() - view.checkedAt >= 2 * HOUR - 1000)

  const stale = setUp({ storage: { [CHECK_KEY]: { at: Date.now() - 25 * HOUR, latest: 'v1.3.0', failed: false } } })
  const again = await mountWorker(stale.main, { host: stale.host })
  const repeated = await again.request('plugin.version', undefined)
  assert.equal(stale.gitCalls().length, 1)
  assert.equal(repeated.latest, 'v1.4.0')
})

test('an unreachable host is named, keeps the installed version and waits an hour before retrying on its own', async () => {
  const { host, main, gitCalls, cliCalls } = setUp({ respond: (command) => (command === 'git' ? null : null) })
  const worker = await mountWorker(main, { host })
  const failed = await worker.request('plugin.version', undefined)
  assert.equal(failed.check, 'failed')
  assert.equal(failed.installed, '1.3.3')
  assert.equal(failed.latest, null)
  assert.equal(failed.canUpdate, false)
  assert.match(failed.checkProblem ?? '', /github\.com/)
  assert.equal(cliCalls('list').length, 0)
  await worker.request('plugin.version', undefined)
  assert.equal(gitCalls().length, 1)
  await worker.request('plugin.version', { fresh: true })
  assert.equal(gitCalls().length, 2)

  const later = setUp({ storage: { [CHECK_KEY]: { at: Date.now() - 2 * HOUR, latest: null, failed: true } } })
  const retry = await mountWorker(later.main, { host: later.host })
  await retry.request('plugin.version', undefined)
  assert.equal(later.gitCalls().length, 1)
})

test('concurrent checks share one tag query', async () => {
  const gate = deferred<string | null>()
  const { host, main, gitCalls } = setUp({ respond: (command) => (command === 'git' ? gate.promise : listed({ pluginKey: KEY })) })
  const worker = await mountWorker(main, { host })
  const first = worker.request('plugin.version', { fresh: true })
  const second = worker.request('plugin.version', { fresh: true })
  await waitFor(() => gitCalls().length === 1)
  gate.resolve(lsRemote('v1.4.0'))
  const [a, b] = await Promise.all([first, second])
  assert.equal(gitCalls().length, 1)
  assert.equal(a.latest, 'v1.4.0')
  assert.equal(b.latest, 'v1.4.0')
})

test('an unsafe repository address is never contacted', async () => {
  const { host, main, gitCalls } = setUp({ about: { ...ABOUT, repository: 'https://user:token@github.com/example-org/app' } })
  const worker = await mountWorker(main, { host })
  const view = await worker.request('plugin.version', { fresh: true })
  assert.equal(gitCalls().length, 0)
  assert.equal(view.check, 'unsafe')
  assert.ok(view.checkProblem)
})

test('Git behind or equal offers no update and does not ask Orca for the plugin list', async () => {
  const behind = setUp({ respond: defaultResponder(lsRemote('v1.0.0', 'v1.1.0')) })
  const worker = await mountWorker(behind.main, { host: behind.host })
  const view = await worker.request('plugin.version', undefined)
  assert.equal(view.comparison, 'behind')
  assert.equal(view.latest, 'v1.1.0')
  assert.equal(view.canUpdate, false)
  assert.equal(view.releaseUrl, null)
  assert.equal(behind.cliCalls('list').length, 0)

  const same = setUp({ respond: defaultResponder(lsRemote('v1.3.3')) })
  const current = await mountWorker(same.main, { host: same.host })
  assert.equal((await current.request('plugin.version', undefined)).comparison, 'same')

  const none = setUp({ respond: defaultResponder('') })
  const empty = await mountWorker(none.main, { host: none.host })
  const untagged = await empty.request('plugin.version', undefined)
  assert.equal(untagged.check, 'ok')
  assert.equal(untagged.latest, null)
  assert.equal(untagged.comparison, 'unknown')
})

test('a development folder, several copies, a bad key or no Orca CLI block the update with an explanation', async () => {
  const cases: [string | null, RegExp][] = [
    [listed({ pluginKey: 'local.openspec-pilot', isDev: true }), /development folder/],
    [listed({ pluginKey: 'local.openspec-pilot', isDev: true }, { pluginKey: KEY }), /more than one copy/],
    [listed({ pluginKey: 'evil key.openspec-pilot' }), /plugin list/],
    [null, /could not get the plugin list/]
  ]
  for (const [answer, reason] of cases) {
    const { host, main, cliCalls } = setUp({
      respond: (command, args) => (command === 'git' ? lsRemote('v1.4.0') : args[1] === 'list' ? answer : null)
    })
    const worker = await mountWorker(main, { host })
    const view = await worker.request('plugin.version', undefined)
    assert.equal(view.comparison, 'newer')
    assert.equal(view.canUpdate, false)
    assert.match(view.updateBlocker ?? '', reason)
    const press = await worker.request('plugin.update', undefined)
    assert.equal(press.started, false)
    assert.match(press.message, reason)
    assert.equal(cliCalls('update').length, 0)
  }
})

test('a successful update reports once, clears the pending record and never approves anything', async () => {
  const gate = deferred<string | null>()
  const { host, main, calls, cliCalls } = setUp({
    respond: (command, args) => (args[1] === 'update' ? gate.promise : defaultResponder()(command, args))
  })
  const worker = await mountWorker(main, { host })
  assert.equal((await worker.request('plugin.version', undefined)).canUpdate, true)
  const press = await worker.request('plugin.update', { locale: 'en' })
  assert.equal(press.started, true)
  assert.match(press.message, /v1\.4\.0/)
  assert.deepEqual(cliCalls('update')[0].args, ['plugin', 'update', KEY, '--environment', 'local', '--json'])
  assert.deepEqual(cliCalls('update')[0].options, { timeoutMs: 600_000, allowNonZeroStdout: true })
  const pending = host.data().storage[PENDING_KEY] as Record<string, unknown>
  assert.equal(pending.from, '1.3.3')
  assert.equal(pending.key, KEY)

  const running = await worker.request('plugin.version', undefined)
  assert.equal(running.updating, true)
  assert.equal(running.canUpdate, false)
  const again = await worker.request('plugin.update', undefined)
  assert.equal(again.started, false)
  assert.match(again.message, /already running/)
  assert.equal(cliCalls('update').length, 1)

  gate.resolve(envelope({ status: 'updated', pluginKey: KEY, version: '1.4.0', previousVersion: '1.3.3', approval: 'kept' }))
  await waitFor(() => worker.posts.filter((post) => post.event === 'plugin.version.changed').length === 2)
  // The record stays so the worker Orca restarts with 1.4.0 reports the update to the reloaded panel.
  assert.equal((host.data().storage[PENDING_KEY] as { done: boolean }).done, true)
  const reported = await worker.request('plugin.version', undefined)
  assert.equal(reported.updating, false)
  assert.deepEqual(reported.outcome, { tone: 'success', message: 'Updated from 1.3.3 to 1.4.0.', detail: null, command: null })
  assert.equal((await worker.request('plugin.version', undefined)).outcome, null)
  assert.ok(calls.every((call) => !call.args.some((arg) => arg.includes('approve'))))
})

test('nothing new, approval, a Git failure, a timeout and garbage each explain themselves', async () => {
  const cases: [string | null, Partial<{ tone: string; message: RegExp; detail: string | null; command: string | null }>][] = [
    [envelope({ status: 'pinned', pluginKey: KEY, version: '1.3.3', reason: 'pinned to commit 0123abc' }),
      { tone: 'neutral', message: /nothing new/, detail: 'pinned to commit 0123abc', command: null }],
    [failure('approval_required', 'OpenSpec Pilot 1.4.0 asks for new access'),
      { tone: 'warning', message: /needs your approval/, detail: 'OpenSpec Pilot 1.4.0 asks for new access', command: `${CLI} plugin update ${KEY}` }],
    [failure('git_auth_failed', 'github.com refused the credentials'),
      { tone: 'danger', message: /1\.3\.3 is still installed/, detail: 'github.com refused the credentials', command: `${CLI} plugin update ${KEY}` }],
    [null, { tone: 'warning', message: /did not confirm/, detail: null, command: `${CLI} plugin update ${KEY}` }],
    ['not json', { tone: 'warning', message: /did not confirm/, detail: null }]
  ]
  for (const [answer, expected] of cases) {
    const { host, main, calls } = setUp({
      respond: (command, args) => (args[1] === 'update' ? answer : defaultResponder()(command, args))
    })
    const worker = await mountWorker(main, { host })
    await worker.request('plugin.version', undefined)
    assert.equal((await worker.request('plugin.update', undefined)).started, true)
    await waitFor(() => worker.posts.filter((post) => post.event === 'plugin.version.changed').length === 2)
    const { outcome, updating, installed } = await worker.request('plugin.version', undefined)
    assert.equal(updating, false)
    assert.equal(installed, '1.3.3')
    assert.ok(outcome)
    if (expected.tone) assert.equal(outcome.tone, expected.tone)
    if (expected.message) assert.match(outcome.message, expected.message)
    if ('detail' in expected) assert.equal(outcome.detail, expected.detail)
    if ('command' in expected) assert.equal(outcome.command, expected.command)
    assert.ok(calls.every((call) => !call.args.includes('--approve')))
    assert.equal((await worker.request('plugin.update', undefined)).started, true)
  }
})

test('no update starts during message delivery or without a newer version on Git', async () => {
  let sending = true
  const { host, main, cliCalls } = setUp({ sending: () => sending })
  const worker = await mountWorker(main, { host })
  await worker.request('plugin.version', undefined)
  const refused = await worker.request('plugin.update', undefined)
  assert.equal(refused.started, false)
  assert.match(refused.message, /message is sent/)
  assert.equal(cliCalls('update').length, 0)
  sending = false

  const same = setUp({ respond: defaultResponder(lsRemote('v1.3.3')) })
  const current = await mountWorker(same.main, { host: same.host })
  await current.request('plugin.version', undefined)
  const nothing = await current.request('plugin.update', undefined)
  assert.equal(nothing.started, false)
  assert.match(nothing.message, /no newer version/)
  assert.equal(same.cliCalls('update').length, 0)
})

test('a restarted worker reports an update its predecessor started, once', async () => {
  const host = mockHost({})
  const first = setUp({ host, respond: (command, args) => (args[1] === 'update' ? new Promise<null>(() => undefined) : defaultResponder()(command, args)) })
  const before = await mountWorker(first.main, { host })
  await before.request('plugin.version', undefined)
  assert.equal((await before.request('plugin.update', undefined)).started, true)
  await before.deactivate()

  const after = setUp({ host, about: { ...ABOUT, version: '1.4.0' }, respond: defaultResponder(lsRemote('v1.4.0')) })
  const worker = await mountWorker(after.main, { host })
  const view = await worker.request('plugin.version', undefined)
  assert.equal(view.installed, '1.4.0')
  assert.equal(view.comparison, 'same')
  assert.equal(view.outcome?.tone, 'success')
  assert.equal(view.outcome?.message, 'Updated from 1.3.3 to 1.4.0.')
  assert.equal(host.data().storage[PENDING_KEY], undefined)
  assert.equal((await worker.request('plugin.version', undefined)).outcome, null)
})

test('after a restart a recent update may still run, an old one is reported unfinished once, a later success still reports', async () => {
  const recent = { from: '1.3.3', to: '1.4.0', key: KEY, startedAt: Date.now() - 60_000, reported: false, done: false }
  const busy = mockHost({ storage: { [PENDING_KEY]: recent } })
  const waiting = setUp({ host: busy })
  const meanwhile = await mountWorker(waiting.main, { host: busy })
  const held = await meanwhile.request('plugin.version', undefined)
  assert.equal(held.outcome, null)
  assert.equal(held.canUpdate, false)
  assert.match(held.updateBlocker ?? '', /may still be running/)
  const refused = await meanwhile.request('plugin.update', undefined)
  assert.equal(refused.started, false)
  assert.match(refused.message, /may still be running/)
  assert.equal(waiting.cliCalls('update').length, 0)
  assert.equal(waiting.cliCalls('list').length, 0)

  const stale = { ...recent, startedAt: Date.now() - 11 * 60_000 }
  const host = mockHost({ storage: { [PENDING_KEY]: stale } })
  const first = setUp({ host })
  const worker = await mountWorker(first.main, { host })
  const view = await worker.request('plugin.version', { locale: 'ru' })
  assert.ok(worker.posts.some((post) => post.event === 'plugin.version.changed'))
  assert.equal(view.outcome?.tone, 'warning')
  assert.equal(view.outcome?.message, 'Обновление до 1.4.0 не сообщило о результате, установлена по-прежнему 1.3.3. Выполните эту команду в терминале, чтобы повторить.')
  assert.equal(view.outcome?.command, `${CLI} plugin update ${KEY}`)
  assert.equal(view.canUpdate, true)
  assert.equal((host.data().storage[PENDING_KEY] as { reported: boolean }).reported, true)
  await worker.deactivate()

  const second = setUp({ host })
  const quiet = await mountWorker(second.main, { host })
  assert.equal((await quiet.request('plugin.version', undefined)).outcome, null)
  await quiet.deactivate()

  const third = setUp({ host, about: { ...ABOUT, version: '1.4.0' } })
  const updated = await mountWorker(third.main, { host })
  assert.equal((await updated.request('plugin.version', undefined)).outcome?.message, 'Updated from 1.3.3 to 1.4.0.')

  const old = mockHost({ storage: { [PENDING_KEY]: { ...recent, startedAt: Date.now() - 25 * HOUR } } })
  const expired = setUp({ host: old })
  const fresh = await mountWorker(expired.main, { host: old })
  assert.equal((await fresh.request('plugin.version', undefined)).outcome, null)
  assert.equal(old.data().storage[PENDING_KEY], undefined)
  assert.equal(old.data().storage[OUTCOME_KEY], undefined)
})

test('a success answered before the restart is shown once by the old worker and again by the new one', async () => {
  const host = mockHost({})
  const first = setUp({ host })
  const before = await mountWorker(first.main, { host })
  await before.request('plugin.version', undefined)
  assert.equal((await before.request('plugin.update', undefined)).started, true)
  await waitFor(() => before.posts.filter((post) => post.event === 'plugin.version.changed').length === 2)
  assert.equal((await before.request('plugin.version', undefined)).outcome?.tone, 'success')
  assert.equal((await before.request('plugin.version', undefined)).outcome, null)
  await before.deactivate()

  const after = setUp({ host, about: { ...ABOUT, version: '1.4.0' }, respond: defaultResponder(lsRemote('v1.4.0')) })
  const worker = await mountWorker(after.main, { host })
  assert.equal((await worker.request('plugin.version', undefined)).outcome?.message, 'Updated from 1.3.3 to 1.4.0.')
  assert.ok(worker.posts.some((post) => post.event === 'plugin.version.changed'))
  assert.equal((await worker.request('plugin.version', undefined)).outcome, null)
  assert.equal(host.data().storage[PENDING_KEY], undefined)
  assert.equal(host.data().storage[OUTCOME_KEY], undefined)
})

test('when storage fails the last check is kept in memory and the daily limit still holds', async () => {
  const host = mockHost({
    results: {
      'storage.set': () => { throw new Error('Storage unavailable') },
      'storage.get': () => { throw new Error('Storage unavailable') }
    }
  })
  const { main, gitCalls } = setUp({ host })
  const worker = await mountWorker(main, { host })
  const checked = await worker.request('plugin.version', { fresh: true })
  assert.equal(checked.latest, 'v1.4.0')
  assert.equal(checked.check, 'ok')
  assert.equal((await worker.request('plugin.version', undefined)).latest, 'v1.4.0')
  assert.equal(gitCalls().length, 1)
})

test('a check stored with a future time counts as due, and the preflight does not hold messages back', async () => {
  const future = setUp({ storage: { [CHECK_KEY]: { at: Date.now() + 5 * HOUR, latest: 'v1.3.0', failed: false } } })
  const worker = await mountWorker(future.main, { host: future.host })
  assert.equal((await worker.request('plugin.version', undefined)).latest, 'v1.4.0')
  assert.equal(future.gitCalls().length, 1)

  const gate = deferred<string | null>()
  const slow = setUp({
    storage: { [CHECK_KEY]: { at: Date.now(), latest: 'v1.4.0', failed: false } },
    respond: (command, args) => (args[1] === 'list' ? gate.promise : defaultResponder()(command, args))
  })
  const mounted = await mountWorker(slow.main, { host: slow.host })
  const pressing = mounted.request('plugin.update', undefined)
  await waitFor(() => slow.cliCalls('list').length >= 1)
  assert.equal(slow.updates()?.updating(), false)
  gate.resolve(listed({ pluginKey: KEY }))
  assert.equal((await pressing).started, true)
  assert.equal(slow.updates()?.updating(), true)
})

test('a CLI path with spaces is quoted in the command shown to the user', async () => {
  const host = mockHost({})
  const calls: Call[] = []
  const main = {
    default: (orca: OrcaWorkerApi) => {
      registerPluginUpdate({
        orca, homeDir: '/home/dev', cli: '/Applications/Orca Beta/bin/orca', about: ABOUT, isSending: () => false,
        run: async (command, args, options) => {
          calls.push({ command, args, options })
          return args[1] === 'update' ? failure('approval_required', 'needs approval') : defaultResponder()(command, args)
        }
      })
    }
  }
  const worker = await mountWorker(main, { host })
  await worker.request('plugin.version', undefined)
  await worker.request('plugin.update', undefined)
  await waitFor(() => worker.posts.filter((post) => post.event === 'plugin.version.changed').length === 2)
  const { outcome } = await worker.request('plugin.version', undefined)
  assert.equal(outcome?.command, `'/Applications/Orca Beta/bin/orca' plugin update ${KEY}`)
  assert.equal(outcome?.message, 'Version 1.4.0 asks for more access and needs your approval. Run this command in a terminal: Orca lists the new access and how to approve it.')
})

test('the full worker serves plugin.version without a focused workspace and refuses messages during an update', async () => {
  const calls: string[][] = []
  const gate = deferred<string | null>()
  const host = mockHost({
    results: {
      'workspace.readContext': () => null,
      'workspace.list': { workspaces: [], truncated: false }
    }
  })
  const io = {
    readFocus: async () => ({ kind: 'unavailable' } as const),
    ...fakeFiles({}),
    homeDir: '/home/dev',
    plugin: ABOUT,
    watch: () => () => undefined,
    run: async (command: string, args: string[]) => {
      calls.push([command, ...args])
      if (args[0] === 'plugin' && args[1] === 'update') return gate.promise
      return defaultResponder()(command, args)
    }
  }
  const worker = await mountWorker({ default: (orca: OrcaWorkerApi) => register(orca, io) }, { host })
  const snapshot = await worker.request('workspace.get', undefined)
  assert.equal(snapshot.workspaceId, null)
  const view = await worker.request('plugin.version', undefined)
  assert.equal(view.canUpdate, true)
  assert.equal((await worker.request('plugin.update', undefined)).started, true)
  const send = await worker.request('message.send', {
    planRevision: null,
    workspaceId: 'w1', target: { kind: 'chat', agent: 'claude', sessionId: 's1' }, intent: { kind: 'free' }, command: '', note: 'hi'
  })
  assert.equal(send.kind, 'refused')
  assert.match(send.kind === 'refused' ? send.reason : '', /updating/)
  gate.resolve(null)
  await waitFor(() => worker.posts.filter((post) => post.event === 'plugin.version.changed').length === 2)
  assert.ok(calls.every((call) => call[0] !== 'orca-ide' || !call.includes('--approve')))
})
