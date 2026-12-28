import type { BoxProps, IconName, Size, Tone } from 'orca'
import type { Content, Controls, Options } from './surface'
import { icon } from './icons'

type Child = Content<HTMLElement>
type Appearance = { key?: string | number; tone?: Tone; size?: Size }

function append(parent: HTMLElement, value: Child): void {
  if (value instanceof HTMLElement) parent.append(value)
  else if (typeof value === 'string' || typeof value === 'number') parent.append(String(value))
  else if (Array.isArray(value)) for (const child of value) append(parent, child)
}

function tag<K extends keyof HTMLElementTagNameMap>(name: K, style: string, props: Appearance = {}, content?: Child) {
  const el = document.createElement(name)
  el.className = style
  if (props.key !== undefined) el.dataset.key = String(props.key)
  if (props.tone) el.dataset.tone = props.tone
  if (props.size) el.dataset.size = props.size
  append(el, content)
  return el
}

const length = (n: number | string) => (typeof n === 'number' ? n + 'px' : n)
const space = (v: string) => `var(--space-${v})`

function layout(kind: string, props: BoxProps & Appearance, content: Child[]) {
  const el = tag('div', kind, props, content)
  const s = el.style
  if (props.columns) {
    s.display = 'grid'
    s.gridTemplateColumns = `repeat(${props.columns}, minmax(0, 1fr))`
  }
  if (props.direction) s.flexDirection = props.direction
  if (props.align) {
    el.dataset.align = props.align
    s.alignItems = props.align
  }
  if (props.justify) s.justifyContent = props.justify === 'between' ? 'space-between' : props.justify
  if (props.wrap) s.flexWrap = 'wrap'
  if (props.grow) s.flexGrow = '1'
  if (props.shrink === false) s.flexShrink = '0'
  if (props.gap) s.gap = space(props.gap)
  if (props.padding) s.padding = space(props.padding)
  if (props.paddingX) s.paddingInline = space(props.paddingX)
  if (props.paddingY) s.paddingBlock = space(props.paddingY)
  if (props.margin) s.margin = space(props.margin)
  if (props.scroll) {
    if (props.scroll !== 'y') s.overflowX = 'auto'
    if (props.scroll !== 'x') s.overflowY = 'auto'
  }
  for (const prop of ['width', 'height', 'minWidth', 'minHeight', 'maxWidth', 'maxHeight'] as const) {
    const size = props[prop]
    if (size !== undefined) s[prop] = length(size)
  }
  if (props.radius) el.dataset.radius = props.radius
  if (props.background && props.background !== 'none') el.dataset.bg = props.background
  if (props.border) el.dataset.border = props.border === true ? 'line' : props.border
  return el
}

function button(props: Options<'Button'>, content: Child, label?: string) {
  const el = tag('button', label ? 'button icon-button' : 'button', props)
  el.type = 'button'
  el.disabled = !!props.disabled
  el.dataset.variant = props.variant ?? 'outline'
  if (props.tooltip || label) el.title = props.tooltip ?? label ?? ''
  if (label) el.setAttribute('aria-label', label)
  if (props.icon) el.append(icon(props.icon))
  if (!label) el.append(tag('span', 'caption', {}, content))
  if (props.onPress)
    el.onclick = () => {
      if (!props.disabled) void props.onPress?.()
    }
  return el
}

function labelControl(props: { label: string; labelHidden?: boolean; key?: string | number }, input: HTMLElement) {
  const label = tag('label', 'field', props)
  label.dataset.field = props.label
  if (!props.labelHidden) label.append(tag('span', 'field-label', {}, props.label))
  input.setAttribute('aria-label', props.label)
  label.append(input)
  return label
}

function select(props: Options<'Select'>) {
  const input = document.createElement('select')
  input.disabled = !!props.disabled
  const current = props.value ?? props.defaultValue
  if (props.placeholder) {
    const placeholder = new Option(props.placeholder, '')
    placeholder.disabled = true
    input.add(placeholder)
  }
  for (const item of props.options) {
    const option = new Option(item.label, item.value)
    option.disabled = !!item.disabled
    input.add(option)
  }
  if (current !== undefined) input.value = current
  input.title = input.selectedOptions[0]?.text ?? ''
  input.onchange = event => {
    if (event.currentTarget instanceof HTMLSelectElement) props.onChange?.(event.currentTarget.value)
  }
  return labelControl(props, input)
}

function textarea(props: Options<'Textarea'>) {
  const input = document.createElement('textarea')
  input.rows = props.rows ?? 3
  input.value = props.value ?? props.defaultValue ?? ''
  input.readOnly = !props.onChange
  input.disabled = !!props.disabled
  if (props.invalid) input.setAttribute('aria-invalid', 'true')
  if (props.maxLength != null) input.maxLength = props.maxLength
  if (props.placeholder) input.placeholder = props.placeholder
  input.oninput = event => {
    if (event.currentTarget instanceof HTMLTextAreaElement) props.onChange?.(event.currentTarget.value)
  }
  if (props.onSubmit)
    input.onkeydown = function (event) {
      if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.isComposing || event.repeat) return
      event.preventDefault()
      const field = event.currentTarget
      if (field instanceof HTMLTextAreaElement && !field.disabled) props.onSubmit?.(field.value)
    }
  return labelControl(props, input)
}

function disclosure(props: Options<'Collapsible'>, content: Child) {
  if (!props.onChange) {
    const details = tag('details', 'preview', props)
    details.open = props.defaultOpen ?? false
    details.append(tag('summary', 'summary', {}, props.title))
    append(details, content)
    return details
  }
  const container = tag('div', 'section', props)
  const toggle = button(
    {
      icon: props.open ? 'collapse' : 'expand',
      variant: 'ghost',
      disabled: props.disabled,
      onPress: () => props.onChange?.(!props.open)
    },
    props.title
  )
  toggle.setAttribute('aria-expanded', String(!!props.open))
  container.append(toggle)
  if (props.open) append(container, content)
  return container
}

function tabs(props: Options<'Tabs'>, content: Child) {
  const group = tag('div', 'inspector', props, content)
  const bar = tag('div', 'tab-list')
  bar.setAttribute('role', 'tablist')
  bar.setAttribute('aria-label', props.label)
  const active = props.value ?? props.defaultValue ?? group.firstElementChild?.getAttribute('data-tab')
  for (const panel of Array.from(group.children)) {
    if (!(panel instanceof HTMLElement)) continue
    const value = panel.dataset.tab
    if (!value) continue
    const selected = value === active
    const tab = button(
      { key: value, variant: 'ghost', disabled: panel.hasAttribute('inert'), onPress: () => props.onChange?.(value) },
      panel.getAttribute('aria-label')
    )
    tab.setAttribute('role', 'tab')
    tab.setAttribute('aria-controls', panel.id)
    tab.setAttribute('aria-selected', String(selected))
    tab.tabIndex = selected ? 0 : -1
    bar.append(tab)
    panel.hidden = !selected
  }
  bar.onkeydown = event => {
    if (!(event.currentTarget instanceof HTMLElement)) return
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
    const at = items.findIndex(item => item === event.target)
    if (at === -1) return
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : event.key === 'ArrowLeft'
            ? (at + items.length - 1) % items.length
            : event.key === 'ArrowRight'
              ? (at + 1) % items.length
              : null
    if (next === null) return
    event.preventDefault()
    items[next].focus()
    items[next].click()
  }
  group.prepend(bar)
  return group
}

function titled(parent: HTMLElement, title?: string, description?: string, symbol?: IconName) {
  if (title || symbol) {
    const line = tag('div', 'title')
    if (symbol) line.append(icon(symbol))
    if (title) line.append(title)
    parent.append(line)
  }
  if (description) parent.append(tag('div', 'description', {}, description))
}

export function htmlControls(openExternal: (url: string) => void): Controls<HTMLElement> {
  return {
    keyed(key, child) {
      if (child instanceof HTMLElement) child.dataset.key = String(key)
      return child
    },
    Box: (props, ...children) => layout('box', props, children),
    Row: (props, ...children) => layout('row', props, children),
    Stack: (props, ...children) => layout('stack', props, children),
    Grid: (props, ...children) => {
      const el = layout('grid', props, children)
      if (props.minItemWidth) el.dataset.min = props.minItemWidth
      return el
    },
    Text(props, ...children) {
      const el = tag('span', 'text', props, children)
      if (props.muted) el.classList.add('muted')
      if (props.truncate) {
        el.classList.add('truncate')
        el.title = el.textContent
      }
      if (props.weight) el.dataset.weight = props.weight
      return el
    },
    Badge: (props, ...children) => tag('span', 'badge', props, children),
    Heading: (props, ...children) =>
      tag(props.level === 1 ? 'h1' : props.level === 2 ? 'h2' : 'h3', 'heading', props, children),
    Button: (props, ...children) => button(props, children),
    IconButton: props => button(props, null, props.label),
    Separator: props => tag('hr', 'rule', props),
    Card(props, ...children) {
      const card = tag('section', 'card', props)
      titled(card, props.title, props.description)
      append(card, children)
      return card
    },
    Callout(props, ...children) {
      const box = tag('aside', 'callout', props)
      box.setAttribute('role', props.tone === 'danger' ? 'alert' : 'status')
      titled(box, props.title, undefined, props.icon)
      append(box, children)
      return box
    },
    EmptyState(props, ...children) {
      const box = tag('section', 'empty', props)
      titled(box, props.title, props.description, props.icon)
      append(box, children)
      return box
    },
    List(props, ...children) {
      const list = tag('div', 'list', props, children)
      list.setAttribute('role', 'group')
      if (props.label) list.setAttribute('aria-label', props.label)
      return list
    },
    ListItem(props, ...children) {
      const el = props.onPress ? tag('button', 'list-item', props) : tag('div', 'list-item', props)
      if (el instanceof HTMLButtonElement) {
        el.type = 'button'
        el.disabled = !!props.disabled
        el.onclick = () => {
          void props.onPress?.()
        }
      }
      if (props.current) el.setAttribute('aria-current', 'true')
      if (props.icon) el.append(icon(props.icon))
      if (props.title || props.description) {
        const text = tag('div', 'item-title')
        titled(text, props.title, props.description)
        el.append(text)
      }
      append(el, children)
      return el
    },
    Select: select,
    Textarea: textarea,
    Switch(props) {
      const input = document.createElement('input')
      input.type = 'checkbox'
      input.setAttribute('role', 'switch')
      input.disabled = !!props.disabled
      input.checked = props.checked ?? props.defaultChecked ?? false
      input.onchange = event => {
        if (event.currentTarget instanceof HTMLInputElement) props.onChange?.(event.currentTarget.checked)
      }
      const el = labelControl(props, input)
      el.classList.add('switch')
      return el
    },
    Collapsible: (props, ...children) => disclosure(props, children),
    Tabs: (props, ...children) => tabs(props, children),
    Tab(props, ...children) {
      const panel = tag('div', 'tab-panel', props, children)
      panel.id = 'inspector-' + props.value
      panel.dataset.tab = props.value
      panel.setAttribute('role', 'tabpanel')
      panel.setAttribute('aria-label', props.label)
      panel.inert = !!props.disabled
      return panel
    },
    Link(props, ...children) {
      return button(
        {
          ...props,
          variant: 'ghost',
          onPress:
            props.onPress ??
            (() => {
              if (props.href) openExternal(props.href)
            })
        },
        children
      )
    },
    Code: (props, ...children) => tag(props.block ? 'pre' : 'code', 'code', props, children),
    CodeView: props => tag('pre', 'source', props, props.code),
    Skeleton(props) {
      const el = tag('div', 'skeleton', props)
      el.dataset.shape = props.shape ?? 'text'
      if (props.label) {
        el.setAttribute('role', 'status')
        el.setAttribute('aria-label', props.label)
      } else {
        el.setAttribute('aria-hidden', 'true')
      }
      for (let i = 0; i < (props.lines ?? 1); i++) el.append(tag('span', 'skeleton-bar'))
      return el
    },
    Spinner(props) {
      const el = tag('div', 'spinner', props, props.labelHidden ? null : props.label)
      el.setAttribute('role', 'status')
      el.setAttribute('aria-label', props.label)
      el.title = props.label
      return el
    },
    Progress(props) {
      const el = tag('progress', 'progress', props)
      el.max = 100
      if (props.value !== undefined) el.value = props.value
      el.setAttribute('aria-label', props.label)
      return props.labelHidden ? el : labelControl(props, el)
    }
  }
}
