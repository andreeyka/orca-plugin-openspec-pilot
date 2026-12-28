import type * as Orca from 'orca'
import type { OrcaFrameApi } from 'orca/frame'
export type Content<N> = N | string | boolean | number | undefined | null | readonly Content<N>[]
type ControlName =
  | 'Badge'
  | 'Box'
  | 'Button'
  | 'Callout'
  | 'Card'
  | 'Code'
  | 'CodeView'
  | 'Collapsible'
  | 'EmptyState'
  | 'Grid'
  | 'Heading'
  | 'IconButton'
  | 'Link'
  | 'List'
  | 'ListItem'
  | 'Progress'
  | 'Row'
  | 'Select'
  | 'Separator'
  | 'Skeleton'
  | 'Spinner'
  | 'Stack'
  | 'Switch'
  | 'Tab'
  | 'Tabs'
  | 'Text'
  | 'Textarea'
export type Options<K extends ControlName> = Omit<Parameters<(typeof Orca)[K]>[0], 'children'> & { key?: string | number }
export type Controls<N> = { [K in ControlName]: (props: Options<K>, ...children: Content<N>[]) => N } & {
  keyed: (key: string | number, child: Content<N>) => Content<N>
}
export interface UserSettings {
  modelChoice: string
  effortChoice: string
  fullView: boolean
  versionShown: boolean
}
export interface WorkspaceSettings {
  agentChoice: string
  openspecToggle: string
}
export interface PanelPosition {
  key: string
  top: number
}
export interface PanelHost {
  plugin: OrcaFrameApi['plugin']
  on: typeof Orca.on
  openExternal: NonNullable<OrcaFrameApi['shell']>['openExternal']
  locale(): string
  visible(): boolean
  scrollTop(): number
  redraw(position?: PanelPosition): void
  preferences: UserSettings
  loadWorkspace(id: string | null): Promise<WorkspaceSettings>
  saveWorkspace(id: string, key: keyof WorkspaceSettings, value: string): void
  savePlugin(key: keyof UserSettings, value: string | boolean): void
}
