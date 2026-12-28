import * as orca from 'orca'
import { createPilot } from '../../src/panel/pilot'
import type { Controls } from '../../src/panel/surface'
export { PILOT_STEPS, cleanTitle, plain, singleFlight, RECHECK_MS } from '../../src/panel/pilot'

// Exercise the same presentations, handlers and request flow with Orca's event and gesture test kit.
// The HTML document, keyboard interaction and focus retention are covered by the browser tests.
const element =
  (tag: unknown) =>
  (props: object, ...children: orca.OrcaNode[]) =>
    orca.h(tag, props, ...children)
const controls: Controls<orca.OrcaElement> = {
  Badge: element(orca.Badge),
  Box: element(orca.Box),
  Button: element(orca.Button),
  Callout: element(orca.Callout),
  Card: element(orca.Card),
  Code: element(orca.Code),
  CodeView: element(orca.CodeView),
  Collapsible: element(orca.Collapsible),
  EmptyState: element(orca.EmptyState),
  Grid: element(orca.Grid),
  Heading: element(orca.Heading),
  IconButton: element(orca.IconButton),
  Link: element(orca.Link),
  List: element(orca.List),
  ListItem: element(orca.ListItem),
  Progress: element(orca.Progress),
  Row: element(orca.Row),
  Select: element(orca.Select),
  Separator: element(orca.Separator),
  Skeleton: element(orca.Skeleton),
  Spinner: element(orca.Spinner),
  Stack: element(orca.Stack),
  Switch: element(orca.Switch),
  Tab: element(orca.Tab),
  Tabs: element(orca.Tabs),
  Text: element(orca.Text),
  Textarea: element(orca.Textarea),
  keyed: (key, child) => orca.h(() => child, { key })
}

const revision = orca.atom(0)
const destination = orca.atom('destination', '', { persist: 'workspace' })
const openspecEnabled = orca.atom('openspecEnabled', '', { persist: 'workspace' })
const model = orca.atom('newChatModel', '', { persist: 'plugin' })
const effort = orca.atom('newChatEffort', '', { persist: 'plugin' })
const fullView = orca.atom('fullView', false, { persist: 'plugin' })
const version = orca.atom('versionCard', false, { persist: 'plugin' })
let panel: ReturnType<typeof createPilot<orca.OrcaElement>>

export function setup(ctx: orca.PanelContext) {
  panel = createPilot(controls, {
    plugin: orca.plugin,
    on: orca.on,
    locale: () => orca.env.locale,
    visible: () => orca.read(ctx.visible),
    openExternal: url => orca.shell.openExternal(url),
    scrollTop: () => 0,
    redraw: () => orca.update(revision, value => value + 1),
    preferences: {
      modelChoice: orca.read(model),
      effortChoice: orca.read(effort),
      fullView: orca.read(fullView),
      versionShown: orca.read(version)
    },
    async loadWorkspace() {
      return { agentChoice: orca.read(destination), openspecToggle: orca.read(openspecEnabled) }
    },
    saveWorkspace(_id, key, value) {
      orca.set(key === 'agentChoice' ? destination : openspecEnabled, value)
    },
    savePlugin(key, value) {
      if (typeof value === 'boolean') orca.set(key === 'fullView' ? fullView : version, value)
      else orca.set(key === 'modelChoice' ? model : effort, value)
    }
  })
  ctx.subscriptions.push(panel)
  panel.start()
}

export default function Pilot() {
  orca.read(revision)
  return panel.render()
}

export function FullPanel() {
  orca.read(revision)
  return panel.renderFull()
}
