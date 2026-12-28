// Refresh an HTML panel without recreating the focused input, losing its undo
// history or closing a native disclosure every time the worker posts a change.
function sameElement(current: Element, next: Element): boolean {
  return (
    current.localName === next.localName &&
    current.classList[0] === next.classList[0] &&
    current.getAttribute('data-key') === next.getAttribute('data-key') &&
    current.getAttribute('data-field') === next.getAttribute('data-field') &&
    current.getAttribute('data-tab') === next.getAttribute('data-tab')
  )
}

function updateElement(current: HTMLElement, next: HTMLElement): void {
  const preserveOpen = current instanceof HTMLDetailsElement && current.open
  for (const name of current.getAttributeNames()) {
    if (!next.hasAttribute(name) && !(preserveOpen && name === 'open')) current.removeAttribute(name)
  }
  for (const name of next.getAttributeNames()) {
    const value = next.getAttribute(name)
    if (value !== null && current.getAttribute(name) !== value) current.setAttribute(name, value)
  }
  current.onclick = next.onclick
  current.onchange = next.onchange
  current.oninput = next.oninput
  current.onkeydown = next.onkeydown
  if (current instanceof HTMLTextAreaElement && next instanceof HTMLTextAreaElement) {
    if (current.value !== next.value) current.value = next.value
    return
  }
  if (current instanceof HTMLInputElement && next instanceof HTMLInputElement) current.checked = next.checked
  const value = next instanceof HTMLSelectElement ? next.value : null
  updateChildren(current, Array.from(next.childNodes))
  if (value !== null && current instanceof HTMLSelectElement && current.value !== value) current.value = value
}

function updateChildren(parent: HTMLElement, nodes: Node[]) {
  let child = parent.firstChild
  // A banner may disappear while the user is typing. Skip obsolete siblings
  // before the matching element without detaching that element or its inputs.
  for (const next of nodes) {
    if (child && next instanceof HTMLElement && !(child instanceof HTMLElement && sameElement(child, next))) {
      let match: ChildNode | null = child.nextSibling
      while (match && !(match instanceof HTMLElement && sameElement(match, next))) match = match.nextSibling
      if (match) {
        while (child && child !== match) {
          const old: ChildNode = child
          child = old.nextSibling
          old.remove()
        }
      }
    }
    if (child instanceof HTMLElement && next instanceof HTMLElement && sameElement(child, next)) {
      updateElement(child, next)
    } else if (child instanceof Text && next instanceof Text) {
      if (child.data !== next.data) child.data = next.data
    } else if (child && child.isEqualNode(next) && !(child instanceof HTMLElement)) {
      // Static graphics do not carry event handlers.
    } else {
      parent.insertBefore(next, child)
      continue
    }
    child = child.nextSibling
  }
  while (child) {
    const old = child
    child = old.nextSibling
    old.remove()
  }
}

export function renderDocument(root: HTMLElement, view: HTMLElement) {
  const previous = root.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.getAttribute('aria-controls')
  // Keep neighbouring controls still while a keyed placeholder replaces its content.
  view.querySelectorAll<HTMLElement>('.skeleton[data-key]').forEach(placeholder => {
    const key = placeholder.dataset.key
    if (!key) return
    const current = root.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)
    const height = current?.getBoundingClientRect().height
    if (height) placeholder.style.height = `${height}px`
  })
  updateChildren(root, [view])
  root.setAttribute('aria-busy', String(view.dataset.key === 'loading'))
  const active = root.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
  if (active && previous !== active.getAttribute('aria-controls')) {
    active.parentElement?.scrollTo({ left: Math.max(0, active.offsetLeft - 8) })
  }
}
