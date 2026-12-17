import manifest from '../../orca-plugin.json' with { type: 'json' }
import type { OrcaWorkerApi } from 'orca/worker'
import { createTranslator, resolveLocale, type Locale } from '../shared/i18n/index'
import { isRecord, parseJsonObject } from '../shared/json'
import type { PluginUpdateOutcome, PluginVersionView } from '../shared/protocol'
import type { Runner } from '../shared/pull-requests'

/** What the running plugin knows about itself, from the manifest it was loaded with. */
export interface PluginAbout {
  id: string
  version: string
  repository: string | null
}

export const PLUGIN_ABOUT: PluginAbout = {
  id: manifest.id,
  version: manifest.version,
  repository: typeof manifest.repository === 'string' ? manifest.repository : null
}

export type Version = readonly [number, number, number]

const NUMBER = '(0|[1-9]\\d{0,8})'
const VERSION = new RegExp(`^${NUMBER}\\.${NUMBER}\\.${NUMBER}$`)
const VERSION_TAG = new RegExp(`^v${NUMBER}\\.${NUMBER}\\.${NUMBER}$`)

export function parseVersion(text: string): Version | null {
  const match = VERSION.exec(text.trim())
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

export function compareVersions(first: Version, second: Version): number {
  for (let index = 0; index < 3; index++) {
    if (first[index] !== second[index]) return first[index] - second[index]
  }
  return 0
}

/** The newest plain `vMAJOR.MINOR.PATCH` tag in `git ls-remote --tags --refs` output. */
export function newestVersionTag(lsRemote: string): string | null {
  let newest: { tag: string; version: Version } | null = null
  for (const line of lsRemote.split('\n')) {
    const name = /^[0-9a-f]{7,64}\trefs\/tags\/(\S+)$/.exec(line.trim())?.[1]
    if (!name || !VERSION_TAG.test(name)) continue
    const version = parseVersion(name.slice(1))
    if (version && (!newest || compareVersions(version, newest.version) > 0)) newest = { tag: name, version }
  }
  return newest?.tag ?? null
}

export type Comparison = PluginVersionView['comparison']

/** Where the version on Git stands relative to the installed one. */
export function compareWithGit(installed: string, tag: string | null): Comparison {
  const local = parseVersion(installed)
  const remote = tag && VERSION_TAG.test(tag) ? parseVersion(tag.slice(1)) : null
  if (!local || !remote) return 'unknown'
  const order = compareVersions(remote, local)
  return order > 0 ? 'newer' : order === 0 ? 'same' : 'behind'
}

/** An `https` address without credentials, query or fragment, or null when it must not be contacted. */
export function checkableRepository(address: string | null): string | null {
  if (!address || address !== address.trim() || /[\s\u0000-\u001f\u007f]/.test(address)) return null
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.search || url.hash) return null
  if (/@/.test(address.slice('https://'.length))) return null
  return address
}

/** GitHub's page for a tag, or null for other hosts and unexpected paths. */
export function releasePageUrl(repository: string | null, tag: string): string | null {
  const address = checkableRepository(repository)
  if (!address || !VERSION_TAG.test(tag)) return null
  const url = new URL(address)
  if (url.hostname !== 'github.com') return null
  const path = url.pathname.replace(/\/+$/, '').replace(/\.git$/, '')
  return /^\/[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/.test(path) ? `https://github.com${path}/releases/tag/${tag}` : null
}

export const TAG_QUERY_TIMEOUT_MS = 10_000
/**
 * No terminal prompt, no askpass helper and SSH in batch mode: a host that wants a
 * password or a host key confirmation fails instead of asking.
 */
export const TAG_QUERY_ENV: Record<string, string> = {
  GIT_TERMINAL_PROMPT: '0',
  GIT_ASKPASS: '',
  SSH_ASKPASS: '',
  GIT_SSH_COMMAND: 'ssh -o BatchMode=yes'
}

/** Only https, or ssh when the user's Git configuration rewrites the address to it. */
export function tagQueryArgs(repository: string): string[] {
  return [
    '-c', 'credential.helper=',
    '-c', 'protocol.allow=never',
    '-c', 'protocol.https.allow=always',
    '-c', 'protocol.ssh.allow=always',
    'ls-remote', '--tags', '--refs', '--', repository, 'refs/tags/v*'
  ]
}

export type TagCheck = { ok: true; latest: string | null } | { ok: false }

export async function readNewestTag(run: Runner, repository: string, cwd: string): Promise<TagCheck> {
  const output = await run('git', tagQueryArgs(repository), { cwd, timeoutMs: TAG_QUERY_TIMEOUT_MS, env: TAG_QUERY_ENV })
  return output === null ? { ok: false } : { ok: true, latest: newestVersionTag(output) }
}

export type Installation =
  | { kind: 'installed'; key: string }
  | { kind: 'dev' }
  | { kind: 'several' }
  | { kind: 'unavailable' }

export const CLI_TIMEOUT_MS = 10_000
export const UPDATE_TIMEOUT_MS = 600_000

export const listArgs = (): string[] => ['plugin', 'list', '--environment', 'local', '--json']
export const updateArgs = (key: string): string[] => ['plugin', 'update', key, '--environment', 'local', '--json']

function keyPattern(id: string): RegExp {
  return new RegExp(`^[A-Za-z0-9][A-Za-z0-9-]*\\.${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
}

/** This plugin's entry in `plugin list --json`, when exactly one copy is installed outside a development folder. */
export function parseInstallation(output: string | null, id: string): Installation {
  const envelope = parseJsonObject(output)
  const plugins = envelope?.ok === true && isRecord(envelope.result) ? envelope.result.plugins : null
  if (!Array.isArray(plugins)) return { kind: 'unavailable' }
  const copies = plugins.filter(
    (entry): entry is Record<string, unknown> =>
      isRecord(entry) && typeof entry.pluginKey === 'string' && entry.pluginKey.endsWith(`.${id}`)
  )
  if (copies.length > 1) return { kind: 'several' }
  const [copy] = copies
  if (!copy) return { kind: 'unavailable' }
  if (copy.isDev === true) return { kind: 'dev' }
  return keyPattern(id).test(copy.pluginKey as string) ? { kind: 'installed', key: copy.pluginKey as string } : { kind: 'unavailable' }
}

export type UpdateAnswer =
  | { kind: 'updated'; from: string | null; to: string }
  | { kind: 'unchanged'; detail: string | null }
  | { kind: 'approval'; detail: string | null }
  | { kind: 'failed'; detail: string | null }
  | { kind: 'unconfirmed' }

const MAX_DIAGNOSTIC = 600

/** Orca's own words, without terminal escapes or control characters, and of bounded length. */
export function cleanDiagnostic(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ')
    .trim()
  if (!text) return null
  return text.length > MAX_DIAGNOSTIC ? `${text.slice(0, MAX_DIAGNOSTIC - 1)}…` : text
}

export function parseUpdateAnswer(output: string | null): UpdateAnswer {
  const envelope = parseJsonObject(output)
  if (envelope?.ok === true && isRecord(envelope.result)) {
    const { status, version, previousVersion, reason } = envelope.result
    if (status === 'updated' && typeof version === 'string') {
      return { kind: 'updated', from: typeof previousVersion === 'string' ? previousVersion : null, to: version }
    }
    return typeof status === 'string' ? { kind: 'unchanged', detail: cleanDiagnostic(reason) } : { kind: 'unconfirmed' }
  }
  if (envelope?.ok === false && isRecord(envelope.error)) {
    const { code, message } = envelope.error
    const detail = cleanDiagnostic(message)
    return code === 'approval_required' || code === 'approval_stale' ? { kind: 'approval', detail } : { kind: 'failed', detail }
  }
  return { kind: 'unconfirmed' }
}

export const CHECK_KEY = 'plugin-update:check'
export const PENDING_KEY = 'plugin-update:pending'
export const OUTCOME_KEY = 'plugin-update:outcome'
export const SUCCESS_TTL_MS = 24 * 60 * 60_000
export const FAILURE_TTL_MS = 60 * 60_000
export const PENDING_TTL_MS = 24 * 60 * 60_000

interface StoredCheck {
  at: number
  latest: string | null
  failed: boolean
}

interface StoredPending {
  from: string
  to: string | null
  key: string
  startedAt: number
  /** An unfinished update was already reported. */
  reported: boolean
  /** Orca answered that it installed the new version; the restarted worker reports it. */
  done: boolean
}

interface StoredOutcome {
  kind: UpdateAnswer['kind'] | 'unfinished'
  from: string
  to: string | null
  detail: string | null
  key: string | null
}

function parseCheck(raw: unknown): StoredCheck | null {
  if (!isRecord(raw) || typeof raw.at !== 'number' || typeof raw.failed !== 'boolean') return null
  const latest = typeof raw.latest === 'string' && VERSION_TAG.test(raw.latest) ? raw.latest : null
  return { at: raw.at, latest, failed: raw.failed }
}

function parsePending(raw: unknown): StoredPending | null {
  if (!isRecord(raw) || typeof raw.from !== 'string' || typeof raw.startedAt !== 'number' || typeof raw.key !== 'string') {
    return null
  }
  return {
    from: raw.from,
    to: typeof raw.to === 'string' ? raw.to : null,
    key: raw.key,
    startedAt: raw.startedAt,
    reported: raw.reported === true,
    done: raw.done === true
  }
}

const bareVersion = (tag: string | null): string | null => (tag ? tag.replace(/^v/, '') : null)

/** A word the user can paste into a POSIX shell. */
function shellWord(word: string): string {
  return /^[A-Za-z0-9_./@:+=-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`
}

const OUTCOME_KINDS = new Set(['updated', 'unchanged', 'approval', 'failed', 'unconfirmed', 'unfinished'])

function parseOutcome(raw: unknown): StoredOutcome | null {
  if (!isRecord(raw) || typeof raw.kind !== 'string' || !OUTCOME_KINDS.has(raw.kind) || typeof raw.from !== 'string') {
    return null
  }
  return {
    kind: raw.kind as StoredOutcome['kind'],
    from: raw.from,
    to: typeof raw.to === 'string' ? raw.to : null,
    detail: typeof raw.detail === 'string' ? raw.detail : null,
    key: typeof raw.key === 'string' ? raw.key : null
  }
}

export interface PluginUpdateDeps {
  orca: OrcaWorkerApi
  run: Runner
  /** Directory the tag query runs in, outside any workspace's Git configuration. */
  homeDir: string
  /** The local Orca CLI executable. */
  cli: string
  about?: PluginAbout
  /** True while a message is being delivered: an update would restart the worker under it. */
  isSending: () => boolean
}

export interface PluginUpdates {
  updating(): boolean
}

export function registerPluginUpdate(deps: PluginUpdateDeps): PluginUpdates {
  const { orca, run, homeDir, cli, isSending } = deps
  const about = deps.about ?? PLUGIN_ABOUT
  let checking: Promise<void> | null = null
  // The last check, in case storage fails: Check now still shows it and the daily limit holds.
  let remembered: StoredCheck | null = null
  // `starting` covers the checks before the CLI runs; only `running` holds messages back.
  let starting = false
  let running = false
  // This worker still runs the old code after Orca answered `updated`; it reports that once.
  let reportedOldUpdate = false

  async function stored<T>(key: string, parse: (raw: unknown) => T | null): Promise<T | null> {
    try {
      return parse(await orca.storage.get(key))
    } catch {
      return null
    }
  }

  async function save(key: string, value: StoredCheck | StoredPending | StoredOutcome | null): Promise<void> {
    try {
      if (value === null) await orca.storage.delete(key)
      else await orca.storage.set(key, { ...value })
    } catch {
      // Version information is advisory; storage problems must not break the panel.
    }
  }

  const changed = () => orca.panels.post('plugin.version.changed', { at: Date.now() })

  /**
   * Turns an update record left by this or an earlier worker into a reported outcome.
   * Returns the record while an update another worker started may still be running.
   */
  async function settle(): Promise<{ waiting: StoredPending | null; reported: boolean }> {
    if (running) return { waiting: null, reported: false }
    const pending = await stored(PENDING_KEY, parsePending)
    if (!pending) return { waiting: null, reported: false }
    const age = Date.now() - pending.startedAt
    if (pending.from !== about.version) {
      await save(OUTCOME_KEY, { kind: 'updated', from: pending.from, to: about.version, detail: null, key: pending.key })
      await save(PENDING_KEY, null)
      return { waiting: null, reported: true }
    }
    if (age > PENDING_TTL_MS || age < 0) {
      await save(PENDING_KEY, null)
      return { waiting: null, reported: false }
    }
    if (pending.done) return { waiting: null, reported: false }
    if (age < UPDATE_TIMEOUT_MS) return { waiting: pending, reported: false }
    if (pending.reported) return { waiting: null, reported: false }
    await save(OUTCOME_KEY, { kind: 'unfinished', from: pending.from, to: pending.to, detail: null, key: pending.key })
    await save(PENDING_KEY, { ...pending, reported: true })
    return { waiting: null, reported: true }
  }

  // Orca restarts the worker when an update replaces the plugin's files. The new
  // worker reports what happened to an update the previous one started, and tells
  // a panel that outlived the restart to read the version again.
  const ready = settle().then(({ reported }) => {
    if (reported) changed()
  })

  async function autoCheckEnabled(): Promise<boolean> {
    try {
      return (await orca.settings.get('checkForUpdates')) !== false
    } catch {
      return true
    }
  }

  function newest(first: StoredCheck | null, second: StoredCheck | null): StoredCheck | null {
    if (!first || !second) return first ?? second
    return first.at >= second.at ? first : second
  }

  async function lastCheck(): Promise<StoredCheck | null> {
    return newest(await stored(CHECK_KEY, parseCheck), remembered)
  }

  function check(): Promise<void> {
    checking ??= (async () => {
      const repository = checkableRepository(about.repository)
      if (!repository) return
      const result = await readNewestTag(run, repository, homeDir)
      remembered = result.ok ? { at: Date.now(), latest: result.latest, failed: false } : { at: Date.now(), latest: null, failed: true }
      await save(CHECK_KEY, remembered)
    })().finally(() => {
      checking = null
    })
    return checking
  }

  function due(last: StoredCheck | null): boolean {
    if (!last) return true
    const age = Date.now() - last.at
    return age < 0 || age > (last.failed ? FAILURE_TTL_MS : SUCCESS_TTL_MS)
  }

  function hostOf(repository: string | null): string {
    const address = checkableRepository(repository)
    return address ? new URL(address).hostname : ''
  }

  function describeOutcome(outcome: StoredOutcome, locale: Locale): PluginUpdateOutcome {
    const tr = createTranslator(locale)
    const command = outcome.key ? `${shellWord(cli)} plugin update ${outcome.key}` : null
    const to = outcome.to ?? '?'
    switch (outcome.kind) {
      case 'updated':
        return { tone: 'success', message: tr('pluginUpdate.outcome.updated', { from: outcome.from, to }), detail: null, command: null }
      case 'unchanged':
        return { tone: 'neutral', message: tr('pluginUpdate.outcome.unchanged'), detail: outcome.detail, command: null }
      case 'approval':
        return { tone: 'warning', message: tr('pluginUpdate.outcome.approval', { to }), detail: outcome.detail, command }
      case 'failed':
        return { tone: 'danger', message: tr('pluginUpdate.outcome.failed', { from: outcome.from }), detail: outcome.detail, command }
      case 'unconfirmed':
        return { tone: 'warning', message: tr('pluginUpdate.outcome.unconfirmed'), detail: null, command }
      case 'unfinished':
        return { tone: 'warning', message: tr('pluginUpdate.outcome.unfinished', { from: outcome.from, to }), detail: null, command }
    }
  }

  async function installationBlocker(locale: Locale): Promise<{ key: string | null; blocker: string | null }> {
    const tr = createTranslator(locale)
    const installation = parseInstallation(await run(cli, listArgs(), { timeoutMs: CLI_TIMEOUT_MS }), about.id)
    const shownCli = shellWord(cli)
    switch (installation.kind) {
      case 'installed': return { key: installation.key, blocker: null }
      case 'dev': return { key: null, blocker: tr('pluginUpdate.blocker.dev') }
      case 'several': return { key: null, blocker: tr('pluginUpdate.blocker.several', { cli: shownCli }) }
      case 'unavailable': return { key: null, blocker: tr('pluginUpdate.blocker.unavailable', { cli: shownCli }) }
    }
  }

  async function takeOutcome(): Promise<StoredOutcome | null> {
    const outcome = await stored(OUTCOME_KEY, parseOutcome)
    if (!outcome) return null
    if (outcome.kind === 'updated' && outcome.to !== about.version) {
      if (reportedOldUpdate) return null
      reportedOldUpdate = true
      return outcome
    }
    await save(OUTCOME_KEY, null)
    return outcome
  }

  async function view(input: { fresh?: boolean; locale?: Locale } | undefined): Promise<PluginVersionView> {
    const locale = resolveLocale(input?.locale)
    const tr = createTranslator(locale)
    await ready
    const { waiting } = await settle()
    const autoCheck = await autoCheckEnabled()
    const repository = checkableRepository(about.repository)
    let last = await lastCheck()
    if (repository && (input?.fresh === true || (autoCheck && due(last)))) {
      await check()
      last = await lastCheck()
    }
    const latest = last && !last.failed ? last.latest : null
    const comparison = compareWithGit(about.version, latest)
    let updateBlocker: string | null = null
    let canUpdate = false
    if (comparison === 'newer' && !running && !starting) {
      if (waiting) {
        updateBlocker = tr('pluginUpdate.blocker.pending')
      } else {
        const found = await installationBlocker(locale)
        updateBlocker = found.blocker
        canUpdate = found.key !== null
      }
    }
    const outcome = await takeOutcome()
    return {
      installed: about.version,
      latest,
      comparison,
      checkedAt: last?.at ?? null,
      check: !repository ? 'unsafe' : !last ? 'never' : last.failed ? 'failed' : 'ok',
      checkProblem: !repository
        ? tr('pluginUpdate.check.unsafe')
        : last?.failed ? tr('pluginUpdate.check.unreachable', { host: hostOf(about.repository) }) : null,
      autoCheck,
      releaseUrl: latest && comparison === 'newer' ? releasePageUrl(about.repository, latest) : null,
      canUpdate,
      updateBlocker,
      updating: running,
      outcome: outcome ? describeOutcome(outcome, locale) : null
    }
  }

  async function finish(outcome: StoredOutcome): Promise<void> {
    await save(OUTCOME_KEY, outcome)
    const pending = outcome.kind === 'updated' ? await stored(PENDING_KEY, parsePending) : null
    // Keep the record after a success: the panel reloads with the restarted worker,
    // which reports the update again from it.
    await save(PENDING_KEY, pending ? { ...pending, done: true } : null)
    running = false
    changed()
  }

  async function start(input: { locale?: Locale } | undefined): Promise<{ started: boolean; message: string }> {
    const locale = resolveLocale(input?.locale)
    const tr = createTranslator(locale)
    if (running || starting) return { started: false, message: tr('pluginUpdate.refused.running') }
    if (isSending()) return { started: false, message: tr('pluginUpdate.refused.sending') }
    starting = true
    try {
      await ready
      if ((await settle()).waiting) return { started: false, message: tr('pluginUpdate.blocker.pending') }
      const last = await lastCheck()
      const latest = last && !last.failed ? last.latest : null
      if (compareWithGit(about.version, latest) !== 'newer') {
        return { started: false, message: tr('pluginUpdate.refused.nothingNewer') }
      }
      const { key, blocker } = await installationBlocker(locale)
      if (!key) return { started: false, message: blocker ?? tr('pluginUpdate.blocker.unavailable', { cli: shellWord(cli) }) }
      if (isSending()) return { started: false, message: tr('pluginUpdate.refused.sending') }
      running = true
      const to = bareVersion(latest)
      await save(PENDING_KEY, { from: about.version, to, key, startedAt: Date.now(), reported: false, done: false })
      changed()
      // Answer now: Orca may restart this worker before the update reports back.
      void run(cli, updateArgs(key), { timeoutMs: UPDATE_TIMEOUT_MS, allowNonZeroStdout: true })
        .then(parseUpdateAnswer, (): UpdateAnswer => ({ kind: 'unconfirmed' }))
        .then((answer) =>
          finish({
            kind: answer.kind,
            from: about.version,
            to: answer.kind === 'updated' ? answer.to : to,
            detail: 'detail' in answer ? answer.detail : null,
            key
          })
        )
      return { started: true, message: tr('pluginUpdate.started', { to: latest ?? '' }) }
    } catch {
      running = false
      return { started: false, message: tr('pluginUpdate.outcome.unconfirmed') }
    } finally {
      starting = false
    }
  }

  orca.panels.handle('plugin.version', (input) => view(input))
  orca.panels.handle('plugin.update', (input) => start(input))

  return { updating: () => running }
}
