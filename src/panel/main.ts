import type { OrcaFrameApi } from 'orca/frame'
import { createTranslator, resolveLocale, type MessageKey } from '../shared/i18n/index'
import { renderDocument } from './document'
import { htmlControls } from './html'
import { createPilot } from './pilot'
import { preferences } from './preferences'
import type { PanelPosition } from './surface'

export async function startPanel(api: OrcaFrameApi, root: HTMLElement, notice: HTMLElement) {
  let pending = false
  let closed = false
  let visible = true
  const locale = () => resolveLocale(api.locale)
  const warn = (key: MessageKey) => {
    notice.textContent = createTranslator(locale())(key)
    notice.hidden = false
  }
  const persisted = preferences(api.storage, () => warn('panel.preferences'))

  async function openExternal(url: string) {
    if (!api.shell) return { opened: false, reason: 'consent-unavailable' } as const
    return api.shell.openExternal(url)
  }
  const html = htmlControls(url => {
    void openExternal(url)
      .then(result => {
        if (!result.opened && result.reason !== 'cancelled') warn('panel.link')
      })
      .catch(() => warn('panel.link'))
  })
  let destination: PanelPosition | undefined
  function redraw(position?: PanelPosition) {
    if (position) destination = position
    if (pending || closed) return
    pending = true
    queueMicrotask(() => {
      pending = false
      if (closed) return
      const next = destination
      destination = undefined
      try {
        document.documentElement.lang = locale()
        renderDocument(root, panel.render())
        if (next) {
          const target = root.querySelector<HTMLButtonElement>(`button[data-key="${CSS.escape(next.key)}"]`)
          window.scrollTo(0, next.top)
          target?.focus({ preventScroll: true })
          target?.scrollIntoView({ block: 'nearest' })
        }
      } catch (error) {
        warn('panel.error')
        console.error(error)
      }
    })
  }
  const panel = createPilot(html, {
    preferences: await persisted.loadPlugin(),
    loadWorkspace: persisted.loadWorkspace,
    savePlugin: persisted.savePlugin,
    saveWorkspace: persisted.saveWorkspace,
    plugin: api.plugin,
    on: (name, handler) => api.on(name, handler),
    visible: () => visible && !document.hidden,
    locale,
    openExternal,
    scrollTop: () => window.scrollY,
    redraw
  })
  function onKeydown(event: KeyboardEvent) {
    if (
      event.key !== 'Escape' ||
      event.defaultPrevented ||
      event.isComposing ||
      event.repeat ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return
    if (event.target instanceof Element && event.target.closest('input, select, textarea, [contenteditable]')) return
    const back = root.querySelector<HTMLButtonElement>('button[data-key=material-back], button[data-key=menu-close]')
    if (!back) return
    event.preventDefault()
    back.click()
  }
  document.addEventListener('keydown', onKeydown)
  const observer = new IntersectionObserver(entries => {
    visible = entries.some(entry => entry.isIntersecting)
  })
  observer.observe(root)
  const theme = api.on('theme', () => redraw())
  panel.start()
  redraw()
  return () => {
    closed = true
    document.removeEventListener('keydown', onKeydown)
    observer.disconnect()
    theme.dispose()
    panel.dispose()
  }
}
