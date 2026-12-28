// Standalone browser checks for the actual HTML entry. All Orca calls stay in memory.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const output = process.env.PILOT_SHOTS
const manifest = JSON.parse(await readFile(join(root, 'orca-plugin.json'), 'utf8'))
const [panel] = manifest.contributes.panels
assert.equal(panel.ui, 'html')
assert.equal(panel.id, 'openspec-pilot')
const url = 'https://pilot.example.com/'
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
const errors = []
const page = await browser.newPage()
page.setDefaultTimeout(3000)
page.on('pageerror', error => errors.push(error.message))
page.on('console', message => {
  if (message.type() === 'error') errors.push(message.text())
})
const cache = new Map()
await page.route('**/*', async route => {
  const request = route.request().url()
  if (!request.startsWith(url)) return route.abort()
  let path = resolve(root, decodeURIComponent(new URL(request).pathname.slice(1)))
  if (!path.startsWith(root + sep)) return route.abort()
  if (!extname(path)) path += existsSync(path + '.ts') ? '.ts' : '/index.ts'
  if (!cache.has(path)) {
    const source = await readFile(path, 'utf8')
    const body = path.endsWith('.ts') ? stripTypeScriptTypes(source) : source
    const contentType = path.endsWith('.html')
      ? 'text/html'
      : path.endsWith('.css')
        ? 'text/css'
        : path.endsWith('.json')
          ? 'application/json'
          : 'text/javascript'
    cache.set(path, { body, contentType: contentType + ';charset=utf-8' })
  }
  return route.fulfill(cache.get(path))
})

try {
  if (output) await mkdir(output, { recursive: true })
  // Install the in-memory host before running the unmodified manifest entry.
  await page.addInitScript(() => {
    const listeners = new Map()
    function on(name, callback) {
      listeners.set(name, callback)
      return {
        dispose() {
          listeners.delete(name)
        }
      }
    }
    const values = new Map()
    const calls = []
    const pending = new Map()
    let scene
    window.fixture = {
      calls,
      values,
      hold(...names) {
        for (const name of names) pending.set(name, Promise.withResolvers())
      },
      release(name, error) {
        const request = pending.get(name)
        pending.delete(name)
        if (error) request.reject(new Error(error))
        else request.resolve()
      },
      change(next) {
        scene = next
      },
      event(name, event) {
        return listeners.get(name)?.(event)
      }
    }
    window.orca = {
      locale: 'ru-RU',
      on,
      storage: {
        async get(key) {
          return values.get(key) ?? null
        },
        async set(key, value) {
          values.set(key, value)
        }
      },
      shell: {
        async openExternal(url) {
          calls.push(['external', url])
          return { opened: true }
        }
      },
      plugin: {
        on,
        async request(name, input) {
          if (!scene) scene = (await import('/tests/panel/scenarios.ts')).default.reviewWithoutFindings
          calls.push([name, input])
          if (name === 'message.send') return { kind: 'uncertain' }
          if (name === 'change.edit') return { opened: true, message: 'Opened' }
          if (name === 'workspace.bind') return { bound: true, message: 'Bound' }
          if (name === 'workspace.reset') return { reset: true, message: 'Reset' }
          const response = scene?.requests[name]
          if (response === undefined) {
            console.error('No mock for ' + name)
            throw new Error('No mock for ' + name)
          }
          const result = typeof response === 'function' ? response(input) : response
          if (pending.has(name)) await pending.get(name).promise
          return structuredClone(result)
        }
      }
    }
  })
  await page.goto(url + panel.entry)
  await page.waitForSelector('#pilot[aria-busy=false] [data-key=stage]')
  const names = await page.evaluate(async () => {
    const scenarios = (await import('/tests/panel/scenarios.ts')).default
    const { startPanel } = await import('/src/panel/main.ts')
    window.testScenes = scenarios
    window.remount = async () => {
      window.dispatchEvent(new PageTransitionEvent('pagehide'))
      const root = document.querySelector('#pilot')
      root.replaceChildren()
      root.setAttribute('aria-busy', 'true')
      const dispose = await startPanel(window.orca, root, document.querySelector('#notice'))
      window.addEventListener('pagehide', dispose, { once: true })
      await new Promise(resolve => setTimeout(resolve, 0))
      window.scrollTo(0, 0)
    }
    window.show = async (name, locale, full) => {
      const scene = scenarios[name]
      if (!scene) throw new Error('Unknown fixture ' + name)
      const { values, change, calls } = window.fixture
      change(scene)
      values.clear()
      calls.length = 0
      window.orca.locale = locale
      const saved = scene.persisted
      if (full ?? saved?.plugin?.fullView) values.set('panel.fullView', true)
      if (saved?.plugin?.versionCard) values.set('panel.versionShown', true)
      if (saved?.plugin?.newChatModel) values.set('panel.modelChoice', saved.plugin.newChatModel)
      if (saved?.plugin?.newChatEffort) values.set('panel.effortChoice', saved.plugin.newChatEffort)
      const id = scene.requests['workspace.get']?.()?.workspaceId
      if (saved?.workspace?.openspecEnabled) values.set('panel.openspecToggle.' + id, saved.workspace.openspecEnabled)
      if (saved?.workspace?.destination) values.set('panel.agentChoice.' + id, saved.workspace.destination)
      await window.remount()
    }
    return Object.keys(scenarios)
  })
  async function show(name, locale = 'ru-RU', full) {
    await page.evaluate(args => window.show(...args), [name, locale, full])
    await page.waitForSelector('#pilot[aria-busy=false]')
    assert.equal(await page.locator('#notice').isVisible(), false, name)
    assert.equal(await page.locator('#pilot > *').count(), 1, name + ' missing frame')
    assert.equal(
      await page.locator('#pilot').evaluate(root => root.innerText.trim().length > 0),
      true,
      name + ' empty frame'
    )
    assert.equal(await page.locator('button button, button select, button textarea').count(), 0, name + ' nested controls')
    assert.equal(await page.locator('body').evaluate(el => el.scrollWidth <= innerWidth), true, name + ' overflows')
    assert.equal(
      await page.evaluate(() =>
        window.fixture.calls.some(([k]) =>
          [
            'message.send',
            'change.edit',
            'workspace.bind',
            'workspace.attach',
            'workspace.reset',
            'plugin.update',
            'external'
          ].includes(k)
        )
      ),
      false,
      name + ' changed data on render'
    )
  }
  async function shot(name) {
    if (output) await page.screenshot({ path: join(output, name + '.png'), animations: 'disabled', fullPage: true })
  }
  async function checkTitles() {
    const branch = page.locator('[data-key=workspace-branch]')
    assert.equal(await branch.locator('.icon-branch').isVisible(), true)
    assert.equal(await branch.locator('.text').getAttribute('title'), await branch.textContent())
    for (const key of ['workspace-title', 'chat-title']) {
      const label = page.locator(`[data-key=${key}]`)
      const original = await label.textContent()
      assert.ok(original)
      assert.equal(await label.getAttribute('title'), original)
      assert.equal(await label.evaluate(el => !!el.closest('button, summary, [role=button], [tabindex]')), false)
      const lines = () => label.evaluate(el => Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)))
      assert.equal(await lines(), 2, key)
      if (key === 'chat-title') assert.equal(await label.evaluate(el => el.scrollHeight > el.clientHeight), true)
      await label.click()
      assert.equal(await lines(), 2, key)
      assert.equal(await label.textContent(), original)
    }
    assert.equal(await page.locator('[data-key=recipient] button, [data-key=recipient] select').count(), 0)
  }
  const working = page.locator('[data-key=recipient] [data-key=agent-summary] .spinner[data-key=agent-status]')
  async function checkAgentCard(scene, locale) {
    const agent = page.locator('[data-key=recipient]')
    const summary = agent.locator('[data-key=agent-summary]')
    const status = summary.locator('[data-key=agent-status]')
    assert.equal(await agent.count(), 1, scene)
    assert.equal(await page.locator('[data-key=agent-status]').count(), 1, scene)
    assert.equal(await status.isVisible(), true)
    assert.equal(await agent.locator('[data-key=chat-title]').isVisible(), true)
    assert.equal(
      await summary.evaluate(row => Math.abs(row.firstElementChild.offsetTop - row.lastElementChild.offsetTop) < 6),
      true,
      scene + ' wraps its status'
    )
    assert.equal(await page.locator('[data-key=agent-actions] > .spinner, [data-key=primary]').count(), 0)
    assert.equal(await page.locator('[data-key=stage] ~ [data-key=agent-actions] ~ [data-key=materials]').count(), 1)
    if (scene === 'busyChat') {
      assert.equal(await working.getAttribute('role'), 'status')
      assert.equal(await working.innerText(), locale === 'en' ? 'Working' : 'Работает')
      assert.equal(await page.locator('#pilot .spinner').count(), 1)
      assert.doesNotMatch(await page.locator('#pilot').innerText(), /занят|Агент работает|busy|Agent is working/i)
    } else {
      assert.equal(await working.count(), 0)
      assert.equal(await agent.locator('[data-key=request][role=status]').count(), 1)
      assert.equal(await page.locator('[data-key=request] > .title').count(), 0)
      if (scene === 'questionInActiveTab') assert.match(await agent.innerText(), /Which copy should we keep/)
    }
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const material = id => page.locator(`[data-key=materials] button[data-key=${id}]`)
  const focused = locator => locator.evaluate(el => el === document.activeElement)
  async function checkNavigation(width, locale) {
    await show('workersAndFindings', locale, false)
    const back = button(locale === 'en' ? 'Back to materials' : 'Назад к материалам')
    const heading = page.locator('[data-key=material-page] > [data-key=material-heading]')
    for (const id of ['documents', 'specs', 'tasks', 'review', 'workers', 'requests']) {
      const row = material(id)
      const name = await row.locator('.text').first().innerText()
      await row.click()
      await page.mouse.move(0, 0)
      assert.equal(await heading.getByRole('heading', { level: 1 }).innerText(), name)
      assert.equal(await heading.getByRole('button').count(), 1)
      assert.equal(await back.locator('svg').count(), 1)
      assert.equal(await focused(back), true, id)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, id)
      if (output && ['documents', 'specs', 'tasks'].includes(id)) {
        await page.locator('#pilot').screenshot({ path: join(output, `${id}-${width}.png`), animations: 'disabled' })
      }
      await back.click()
      assert.equal(await focused(row), true, id)
    }
    assert.equal(
      await page.evaluate(() => window.fixture.calls.some(([k]) => k === 'message.send' || k === 'change.edit')),
      false
    )
  }
  for (const [width, locale, theme] of [
    [320, 'ru-RU', 'light'],
    [500, 'en', 'dark'],
    [800, 'ru-RU', 'light']
  ]) {
    await page.setViewportSize({ width, height: 880 })
    await page.evaluate(value => {
      document.documentElement.className = value
    }, theme)
    for (const name of names) {
      await show(name, locale)
      if (name === 'longWorkspace' && width === 320) await checkTitles()
      if (['busyChat', 'questionInActiveTab', 'permissionRequired'].includes(name)) await checkAgentCard(name, locale)
      if (
        [
          'questionInActiveTab',
          'busyChat',
          'reviewWithoutFindings',
          'fullReview',
          'implementingWithWorkers',
          'permissionRequired',
          'reviewPlanWithSpecs',
          'sealedCompletedWorkspace',
          'longWorkspace',
          'newChatWithModels'
        ].includes(name)
      )
        await shot(`${name}-${width}`)
      const currentFull = await page.locator('[data-key=workbench]').isVisible()
      await show(name, locale, !currentFull)
      if (name === 'longWorkspace' && width === 320) await checkTitles()
    }
    await checkNavigation(width, locale)
    console.log(`${names.length} cases with both view settings and six material pages at ${width} px (${locale}, ${theme})`)
  }
  // Only a visible Materials card gets a second column. Check both sides of the breakpoint.
  const materials = page.locator('[data-key=materials]')
  const bounds = key => page.locator(`[data-key=${key}]`).boundingBox()
  for (const width of [719, 720]) {
    await page.setViewportSize({ width, height: 560 })
    await show('nativeChatAgent')
    const workspace = await bounds('workspace')
    assert.equal(await materials.count(), 0)
    for (const key of ['stage', 'recipient', 'primary']) {
      assert.equal((await bounds(key)).width, workspace.width, `${key} should fill the panel at ${width}px`)
    }
    await show('sealedCompletedWorkspace')
    const stage = await bounds('stage')
    const card = await materials.boundingBox()
    const title = await materials.getByRole('heading', { level: 2 }).boundingBox()
    assert.ok(title.y > card.y)
    if (width >= 720) {
      const step = await page.locator('[data-key=stage] > .row > .text').boundingBox()
      assert.ok(card.x >= stage.x + stage.width)
      assert.equal(card.y, stage.y)
      assert.equal(title.y, step.y)
    } else {
      assert.equal(stage.width, workspace.width)
      assert.equal(card.width, workspace.width)
      assert.ok(card.y >= stage.y + stage.height)
    }
  }
  if (output) {
    await page.setViewportSize({ width: 440, height: 880 })
    for (const theme of ['dark', 'light']) {
      await page.evaluate(value => {
        document.documentElement.className = value
      }, theme)
      for (const [name, file] of [
        ['reviewPlanWithSpecs', 'board'],
        ['implementingWithWorkers', 'in-review'],
        ['sealedCompletedWorkspace', 'merged']
      ]) {
        await show(name, 'en', true)
        await shot(`${file}-${theme}`)
      }
    }
    await page.setViewportSize({ width: 500, height: 780 })
    await show('reviewWithoutFindings')
    await shot('review-ru')
    await show('questionInActiveTab')
    await shot('question-ru')
    await show('fullReview')
    await shot('full-ru')
    await show('longWorkspace')
    await shot('titles-ru')
  }
  await page.setViewportSize({ width: 360, height: 820 })
  await show('noFocusedWorkspace', 'en')
  assert.equal(await page.getByText('No workspace focused').isVisible(), true)
  await show('workspaceNotLocal', 'en')
  assert.equal(await page.getByText('Workspace not found').isVisible(), true)
  await show('newChatWithModels', 'en')
  const model = page.getByRole('combobox', { name: 'Model', exact: true })
  const effort = page.getByRole('combobox', { name: 'Reasoning effort' })
  assert.equal(await model.inputValue(), 'codex-default')
  assert.equal(await effort.inputValue(), 'high')
  await effort.selectOption('medium')
  await model.selectOption('codex-fast')
  assert.equal(await effort.count(), 0)
  await page.evaluate(() => window.remount())
  assert.equal(await model.inputValue(), 'codex-fast')
  await model.selectOption('codex-default')
  assert.equal(await effort.inputValue(), 'medium')
  await show('step0FreshWorkspace', 'en', true)
  const toggle = page.getByRole('switch', { name: 'OpenSpec' })
  await toggle.uncheck()
  await page.evaluate(() => window.remount())
  assert.equal(await toggle.isChecked(), false)
  await toggle.check()
  assert.equal(await toggle.isChecked(), true)
  await show('workersAndFindings', 'en', true)
  const tabs = page.getByRole('tab')
  assert.equal(await tabs.count(), 5)
  for (const tab of await tabs.all()) {
    await tab.click()
    const current = page.getByRole('tabpanel')
    assert.equal(await current.count(), 1)
    assert.equal(await current.getAttribute('id'), await tab.getAttribute('aria-controls'))
  }
  await show('archivedWithMergeRequests', 'en', true)
  await page.locator('[aria-controls=inspector-requests]').click()
  await page.getByRole('tabpanel').getByRole('button').first().click()
  assert.equal(await page.evaluate(() => window.fixture.calls.filter(([k]) => k === 'external').length), 1)
  await show('reviewWithoutFindings', 'en')
  await material('documents').click()
  await page.getByRole('button').filter({ hasText: 'proposal.md' }).click()
  assert.equal(await page.evaluate(() => window.fixture.calls.find(([k]) => k === 'change.edit')?.[1].path), 'proposal.md')
  await show('reviewWithoutFindings', 'en')
  await button('Start implementation…').click()
  await button('Add a condition').click()
  const field = page.getByRole('textbox')
  await field.fill('Keep <b>this</b> literal')
  await field.press('Control+Enter')
  await field.evaluate(el => {
    el.setSelectionRange(2, 7)
    window.inputNode = el
    // Exercise removal of a transient notice immediately above the editor.
    el.closest('label').before(document.createElement('aside'))
  })
  await page.evaluate(() => window.fixture.event('agent.status.changed', {}))
  await page.waitForFunction(() => window.inputNode.closest('label').previousElementSibling?.localName !== 'aside')
  assert.deepEqual(
    await field.evaluate(el => [
      el === window.inputNode,
      el === document.activeElement,
      el.selectionStart,
      el.selectionEnd
    ]),
    [true, true, 2, 7]
  )
  await page.locator('summary').click()
  assert.match(await page.locator('pre').innerText(), /Keep <b>this<[/]b> literal/)
  assert.equal(await page.locator('pre b').count(), 0)
  await shot('review-order')
  await button('Cancel').click()
  await button('Start implementation…').click()
  assert.equal(await field.inputValue(), 'Keep <b>this</b> literal')
  assert.equal(await page.evaluate(() => window.fixture.calls.some(([k]) => k === 'message.send')), false)
  await button('Start implementation').click()
  assert.equal(await page.evaluate(() => window.fixture.calls.filter(([k]) => k === 'message.send').length), 1)
  const request = await page.evaluate(() => window.fixture.calls.find(([k]) => k === 'message.send')[1])
  assert.equal(request.follow, true)
  assert.equal(request.target.sessionId, 'chat-42')
  assert.equal(request.intent.procedure, 'apply')
  assert.equal(request.note, 'Keep <b>this</b> literal')
  await show('reviewWithoutFindings', 'en')
  await button('Start implementation…').click()
  await button('Add a condition').click()
  await field.fill('First chat only')
  await page.evaluate(() => {
    window.fixture.change(window.testScenes.multipleChats)
    window.fixture.event('agent.status.changed', {})
  })
  await working.waitFor()
  assert.equal(await field.count(), 0)
  assert.equal(
    await page
      .locator('#pilot')
      .innerText()
      .then(value => value.includes('First chat only')),
    false
  )
  assert.equal(await page.evaluate(() => window.fixture.calls.some(([k]) => k === 'message.send')), false)
  await show('step0OpenspecOff', 'en', true)
  await field.fill('Test message')
  await field.press('Control+Enter')
  assert.equal(await page.evaluate(() => window.fixture.calls.filter(([k]) => k === 'message.send').length), 1)
  await show('reviewWithoutFindings', 'en')
  await material('tasks').click()
  await shot('tasks')
  await button('Back to materials').click()
  await button('More actions').click()
  await button('Full view').click()
  await page.getByRole('tab').nth(1).click()
  assert.equal(await page.getByRole('tab').nth(1).getAttribute('aria-selected'), 'true')
  await page.getByRole('tab').nth(1).press('Home')
  assert.equal(await page.getByRole('tab').first().getAttribute('aria-selected'), 'true')
  assert.equal(await page.evaluate(() => window.fixture.values.get('panel.fullView')), true)
  await page.evaluate(() => window.remount())
  assert.equal(await page.getByRole('tablist').isVisible(), true)
  await button('Control panel').click()
  assert.equal(await page.evaluate(() => window.fixture.values.get('panel.fullView')), false)
  const skeleton = page.locator('.skeleton[data-key=agent-actions]')
  const release = (name, error) => page.evaluate(args => window.fixture.release(...args), [name, error])
  const requested = name => page.waitForFunction(name => window.fixture.calls.some(([k]) => k === name), name)
  for (const [width, theme, from] of [
    [320, 'light', 'busyChat'],
    [360, 'light', 'questionInActiveTab'],
    [500, 'dark', 'reviewWithoutFindings'],
    [800, 'light', 'questionInActiveTab']
  ]) {
    await page.setViewportSize({ width, height: 740 })
    await page.evaluate(value => {
      document.documentElement.className = value
    }, theme)
    await show(from)
    const before = await materials.boundingBox()
    await shot('before-switch-' + width)
    await page.evaluate(() => {
      window.fixture.calls.length = 0
      window.fixture.hold('chat.context', 'workspace.get')
      window.fixture.change(window.testScenes.multipleChats)
    })
    await skeleton.waitFor()
    const checkLoading = async () => {
      assert.equal(await page.locator('[data-key=stage]').isVisible(), true)
      assert.equal(await materials.boundingBox().then(rect => rect.y), before.y)
      assert.equal(await materials.getByRole('button').first().isEnabled(), true)
      assert.equal(await page.locator('[data-key=recipient], [data-key=agent-status]').count(), 0)
      assert.equal((await skeleton.locator('.skeleton-bar:visible').count()) >= 2, true)
      assert.equal(await page.locator('[data-key=request], [data-key=primary], [data-key=agent-actions] button').count(), 0)
      assert.equal(await skeleton.getAttribute('role'), 'status')
      assert.ok(await skeleton.getAttribute('aria-label'))
      assert.doesNotMatch(
        await page.locator('#pilot').innerText(),
        /Which copy|Offline sync and conflict|Merge conflicts|Проверяем агента/
      )
    }
    await checkLoading()
    await shot('switching-' + width)
    await release('chat.context')
    await requested('workspace.get')
    await checkLoading()
    await release('workspace.get')
    await working.waitFor()
    assert.equal(await page.locator('.skeleton, select').count(), 0)
    assert.equal(await page.locator('[data-key=chat-title]').innerText(), 'Merge conflicts')
    await shot('after-switch-' + width)
    // Updating the status of this same session must not replace its controls.
    await page.evaluate(() => {
      window.fixture.calls.length = 0
      window.fixture.hold('workspace.get')
      window.fixture.event('agent.status.changed', {})
    })
    await requested('workspace.get')
    assert.equal(await page.locator('.skeleton').count(), 0)
    await release('workspace.get')
    assert.equal(await page.evaluate(() => window.fixture.calls.some(([k]) => k === 'message.send')), false)
  }

  // Sample every DOM update. The tab layout and the agent listing can lag on separate ticks.
  await page.setViewportSize({ width: 360, height: 700 })
  await show('questionInActiveTab')
  await page.evaluate(() => {
    const { requests } = window.testScenes.multipleChats
    const panel = document.querySelector('#pilot')
    const warnings = []
    const observer = new MutationObserver(() => {
      for (const el of panel.querySelectorAll(
        '[data-key=agent-actions] .text[data-tone=warning], .text[data-tone=danger]'
      )) {
        warnings.push(el.textContent)
      }
    })
    observer.observe(panel, { subtree: true, childList: true, characterData: true })
    window.switchWarnings = () => {
      observer.disconnect()
      return warnings
    }
    let samples = 0
    window.fixture.calls.length = 0
    window.fixture.change({
      requests: {
        ...requests,
        'chat.context': input => {
          const next = requests['chat.context'](input)
          samples++
          if (samples === 1) return { ...next, focus: { kind: 'unavailable' } }
          if (samples === 2) return { ...next, context: { kind: 'unavailable', problem: 'Chat unavailable' } }
          return next
        }
      }
    })
  })
  await skeleton.waitFor()
  await page.evaluate(() => window.fixture.event('board.changed', {}))
  await shot('confirming-chat')
  await working.waitFor()
  assert.deepEqual(await page.evaluate(() => window.switchWarnings()), [])
  assert.equal(await page.locator('[data-key=chat-title]').innerText(), 'Merge conflicts')
  assert.equal(await page.evaluate(() => window.fixture.calls.filter(([k]) => k === 'chat.context').length), 3)
  assert.equal(await page.evaluate(() => window.fixture.calls.filter(([k]) => k === 'workspace.get').length), 1)
  assert.equal(await page.evaluate(() => window.fixture.calls.some(([k]) => k === 'message.send')), false)

  // The active tab changes back before the slower command lookup completes.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await show('questionInActiveTab')
  await page.evaluate(() => {
    window.fixture.calls.length = 0
    window.fixture.hold('workspace.get')
    window.fixture.change(window.testScenes.multipleChats)
    window.fixture.event('agent.status.changed', {})
  })
  await requested('workspace.get')
  await skeleton.waitFor()
  assert.equal(
    await skeleton
      .locator('span')
      .first()
      .evaluate(el => getComputedStyle(el).animationName),
    'none'
  )
  await page.evaluate(() => {
    window.fixture.calls.length = 0
    window.fixture.hold('chat.context')
    window.fixture.change(window.testScenes.questionInActiveTab)
    window.fixture.release('workspace.get')
  })
  await requested('chat.context')
  assert.equal(await skeleton.isVisible(), true)
  assert.doesNotMatch(await page.locator('#pilot').innerText(), /Merge conflicts/)
  await release('chat.context')
  await page.locator('[data-key=request]').waitFor()
  assert.equal(await page.locator('.skeleton').count(), 0)
  assert.equal(await page.evaluate(() => window.fixture.calls.some(([k]) => k === 'message.send')), false)
  // The same chat can ask a blocking question or finish with an optional question.
  // Only the detail and availability of the next action should change.
  await page.setViewportSize({ width: 440, height: 590 })
  await show('reviewWithoutFindings')
  const header = page.locator('[data-key=agent-summary]')
  const headerPosition = await header.boundingBox()
  const question = 'Какую версию заметки сохранить при конфликте?'
  for (const [state, attention, label, file] of [
    ['working', undefined, 'Работает', 'working'],
    ['waiting', { kind: 'question', text: question }, '● Ждёт ответа', 'question'],
    ['blocked', { kind: 'approval' }, '● Ждёт подтверждения', 'approval'],
    ['done', { kind: 'reply', text: question }, '● Свободен', 'reply'],
    ['done', undefined, '● Свободен', 'ready']
  ]) {
    await page.evaluate(
      ({ state, attention }) => {
        const { requests } = window.testScenes.reviewWithoutFindings
        window.fixture.change({
          requests: {
            ...requests,
            'chat.context': input => {
              const live = structuredClone(requests['chat.context'](input))
              Object.assign(live.context.sessions[0], { title: 'Синхронизация заметок без сети', state, attention })
              return live
            }
          }
        })
        window.fixture.event('agent.status.changed', {})
      },
      { state, attention }
    )
    await header.getByText(label, { exact: true }).waitFor()
    const detail = page.locator('[data-key=recipient] [data-key=question]')
    await detail.waitFor({ state: attention?.kind === 'reply' ? 'visible' : 'detached' })
    assert.deepEqual(await header.boundingBox(), headerPosition)
    assert.equal(await page.getByText(question, { exact: true }).count(), attention?.text ? 1 : 0)
    assert.equal(await page.locator('[data-key=request]').isVisible(), state === 'waiting' || state === 'blocked')
    assert.equal(await page.locator('[data-key=primary]').isVisible(), state === 'done')
    assert.equal(await page.locator('[data-key=agent-status]').count(), 1)
    if (state === 'working')
      assert.equal(await working.evaluate(el => getComputedStyle(el, '::before').animationName), 'none')
    await shot('agent-' + file)
  }
  assert.equal(await page.evaluate(() => window.fixture.calls.some(([k]) => k === 'message.send')), false)
  await page.emulateMedia({ reducedMotion: 'no-preference' })

  // The stage and materials also need replacing when the workspace changes.
  await page.evaluate(() => {
    window.fixture.hold('chat.context')
    window.fixture.change(window.testScenes.multipleChats)
    window.fixture.event('workspace.changed', { context: { workspaceId: 'other' } })
  })
  await page.locator('#pilot[aria-busy=true] [data-key=loading] .skeleton').first().waitFor()
  assert.equal(await page.locator('[data-key=stage], [data-key=request], #pilot button').count(), 0)
  await shot('switching-workspace')
  await release('chat.context')
  await working.waitFor()
  assert.equal(await page.locator('#pilot').getAttribute('aria-busy'), 'false')

  // The manual selector stays available even when a previous lookup is pending.
  await page.setViewportSize({ width: 420, height: 780 })
  await show('multipleChats', 'en', true)
  const picker = page.getByRole('combobox', { name: 'Workspace chat' })
  await picker.selectOption('chat:chat-42')
  await page.evaluate(() => window.fixture.hold('workspace.get'))
  await picker.selectOption('chat:chat-43')
  await page.locator('[data-key=actions] .skeleton').first().waitFor()
  await picker.selectOption('chat:chat-42')
  await release('workspace.get', 'Stale request failed')
  await page.locator('.skeleton').first().waitFor({ state: 'detached' })
  assert.equal(await picker.inputValue(), 'chat:chat-42')
  assert.doesNotMatch(await page.locator('#pilot').innerText(), /Stale request failed/)
  await page.evaluate(() => window.fixture.hold('workspace.get'))
  await picker.selectOption('chat:chat-43')
  await release('workspace.get', 'Workspace unavailable')
  await page.getByText('Workspace unavailable', { exact: true }).waitFor()
  assert.equal(await page.locator('.skeleton').count(), 0)
  await button('Refresh').click()
  await page.getByText('Workspace unavailable', { exact: true }).waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => window.fixture.calls.some(([k]) => k === 'message.send')), false)
  await page.setViewportSize({ width: 380, height: 610 })
  await show('pendingPlan')
  await page.locator('[data-key=plan-missing]').waitFor()
  assert.equal(await button('Составить план…').count(), 0)
  await shot('plan-waiting')
  await button('Проверить файлы').click()
  await button('Другие действия').click()
  await button('Повторить запрос плана…').waitFor()
  assert.equal(await page.evaluate(() => window.fixture.calls.some(([k]) => k === 'message.send')), false)

  // Even in full view, a second tab for the same provider cannot take over an open session.
  await show('pinnedOther', 'ru-RU', true)
  await page.getByText('Переключитесь в чат Codex').waitFor()
  assert.equal(await page.locator('[data-key=stage], select, textarea').count(), 0)
  assert.equal(await page.locator('button').count(), 1)
  await shot('owner-other')
  await page.evaluate(() => {
    window.fixture.change(window.testScenes.pinnedMissing)
    window.fixture.event('agent.status.changed', {})
  })
  await button('Перенести Pilot сюда…').waitFor()
  await shot('owner-missing')
  await button('Перенести Pilot сюда…').click()
  await button('Закрепить').waitFor()
  await shot('owner-confirm')
  await button('Отмена').click()
  assert.equal(await page.evaluate(() => window.fixture.calls.some(([k]) => k === 'workspace.attach')), false)
  await page.evaluate(() => {
    window.fixture.change({
      requests: {
        ...window.testScenes.pinnedMissing.requests,
        'workspace.attach': () => {
          window.fixture.change(window.testScenes.pinnedMoved)
          return { attached: true, message: 'Pilot закреплён за этим чатом.' }
        }
      }
    })
  })
  await button('Перенести Pilot сюда…').click()
  await button('Закрепить').click()
  await page.locator('[data-key=workbench]').waitFor()
  assert.equal(await page.locator('select').count(), 0)
  assert.deepEqual(
    await page.evaluate(() =>
      window.fixture.calls.flatMap(([k, input]) =>
        k === 'workspace.attach' ? [[input.previous.sessionId, input.target.sessionId]] : []
      )
    ),
    [['chat-42', 'chat-43']]
  )
  assert.equal(await page.evaluate(() => window.fixture.calls.some(([k]) => k === 'message.send')), false)
  await page.setViewportSize({ width: 340, height: 240 })
  await show('reviewPlanWithSpecs', 'ru-RU', false)
  const specs = material('specs')
  await specs.focus()
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  const scrollTop = () => page.evaluate(() => window.scrollY)
  const original = await scrollTop()
  assert.ok(original > 0)
  await specs.press('Enter')
  assert.equal(await scrollTop(), 0)
  await page.evaluate(() => window.scrollTo(0, 110))
  assert.ok((await scrollTop()) > 90)
  assert.equal((await page.locator('[data-key=material-heading]').boundingBox()).y, 0)
  await page.evaluate(() => window.scrollTo(0, 0))
  const view = button('Смотреть')
  await view.click()
  assert.equal(await focused(button('Назад в раздел «Требования»')), true)
  await button('Другие действия').click()
  await page.keyboard.press('Escape')
  assert.equal(await focused(button('Другие действия')), true)
  await page.keyboard.press('Escape')
  assert.equal(await focused(view), true)
  await page.keyboard.press('Escape')
  assert.equal(await focused(specs), true)
  assert.equal(await scrollTop(), original)
  assert.equal(await page.evaluate(() => window.fixture.calls.some(([k]) => k === 'message.send')), false)
  console.log('HTML actions passed')
  assert.deepEqual(errors, [])
} catch (error) {
  console.error(errors.slice(0, 4))
  if (output) await page.screenshot({ path: join(output, 'error.png'), fullPage: true })
  throw error
} finally {
  await browser.close()
}
