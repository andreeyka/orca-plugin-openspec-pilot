import type { IconName } from 'orca'

// Stroke icons share a 24 px grid and inherit the current theme's text colour.
const paths: Record<IconName, string> = {
  activity: 'M2 12h5l3-8 4 16 3-8h5',
  'bar-chart-3': 'M4 3v17h17M9 15V9m5 6V5m5 10v-4',
  bell: 'M5 10a7 7 0 1 1 14 0v4l2 3H3l2-3zM10 20q2 3 4 0',
  blocks: 'M3 3h7v7H3zM3 14h7v7H3zM14 14h7v7h-7zM17 2l5 5-5 5-5-5z',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  bot: 'M4 7h16v13H4zM12 7V3H9M8 12v2m8-2v2M2 12v3m20-3v3',
  bug: 'M6 8h12v7a6 6 0 0 1-12 0zM8 8V6a4 4 0 0 1 8 0v2M6 10 3 7m3 7H2m4 3-3 3M18 10l3-3m-3 7h4m-4 3 3 3M12 13v8',
  calendar: 'M3 5h18v16H3zM3 10h18M8 3v4m8-4v4',
  cloud: 'M6 19a5 5 0 0 1-1-10 7 7 0 0 1 14 2 4 4 0 0 1-1 8z',
  code: 'M8 6l-6 6 6 6m8-12 6 6-6 6M14 3l-4 18',
  database: 'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 1 0 16 0V6M4 12a8 3 0 0 0 16 0',
  'file-text': 'M5 2h9l5 5v15H5zM14 2v6h5M9 12h6m-6 4h6',
  flag: 'M5 22V4c6-4 9 4 15 0v11c-6 4-9-4-15 0',
  folder: 'M3 6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  gauge: 'M3 18a10 10 0 1 1 18 0M11 15l6-7M10 16a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  globe: 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0h20M12 2c-6 6-6 14 0 20 6-6 6-14 0-20',
  hammer: 'M3 18l9-9 3 3-9 9H3zM8 5q6-6 10 0l4 4-5 5-7-7z',
  layers: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  lightbulb: 'M9 17c0-3-4-3-4-8a7 7 0 1 1 14 0c0 5-4 5-4 8zM10 21h4',
  package: 'M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5m-9 5v10M8 5l9 5',
  plug: 'M6 8h12v4a6 6 0 0 1-12 0zM9 8V2m6 6V2m-3 16v4',
  puzzle: 'M3 3h7a3 3 0 1 0 6 0h5v7a3 3 0 0 0 0 6v5h-7a3 3 0 0 0-6 0H3v-7a3 3 0 1 0 0-6z',
  rocket: 'M8 15c4-10 9-12 14-13 0 6-3 11-13 15zM12 8l-5-1-5 5 7 1m7 0 1 4-5 5-1-6M3 21l3-3',
  star: 'M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
  terminal: 'M4 5l7 7-7 7m8 0h8',
  wrench: 'M21 6l-5 5-3-3 5-5a7 7 0 0 0-9 9l-6 6a2 2 0 0 0 3 3l6-6a7 7 0 0 0 9-9',
  zap: 'M13 2 4 14h7l-1 8 10-13h-8z',
  add: 'M5 12h14M12 5v14',
  remove: 'M5 12h14',
  delete: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
  edit: 'M3 21l1-5L17 3q1-1 2 0l2 2q1 1 0 2L8 20zM14 6l4 4',
  refresh: 'M20 10a8 8 0 0 0-14-4L3 9m0-5v5h5m-4 5a8 8 0 0 0 14 4l3-3m0 5v-5h-5',
  search: 'M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0m12 5 6 6',
  settings: 'M3 6h18M3 12h18M3 18h18M7 4v4m9 2v4M9 16v4',
  check: 'm4 12 5 5L20 6',
  close: 'M6 6l12 12M6 18 18 6',
  info: 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M12 11v5M12 7h.01',
  warning: 'M12 3 2 20h20zM12 9v4m0 3v.2',
  error: 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M9 9l6 6m0-6-6 6',
  'open-external': 'M20 4 9 15M13 4h7v7M9 5H4v15h15v-5',
  copy: 'M9 9h12v12H9zM15 6V3H3v12h3',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  upload: 'M12 4v12m-5-7 5-5 5 5M4 16v5h16v-5',
  play: 'M6 3l14 9-14 9z',
  pause: 'M7 4v16M17 4v16',
  stop: 'M5 5h14v14H5z',
  more: 'M4 12h.1M12 12h.1M20 12h.1',
  expand: 'm5 9 7 7 7-7',
  collapse: 'm5 15 7-7 7 7',
  next: 'M4 12h16m-7-7 7 7-7 7',
  filter: 'M3 5h18l-7 8v6l-4 2v-8z',
  branch: 'M6 3v12m-3 3a3 3 0 1 0 6 0 3 3 0 0 0-6 0M15 6a3 3 0 1 0 6 0 3 3 0 0 0-6 0M6 15c0-5 12 0 12-6',
  file: 'M5 2h9l5 5v15H5zM14 2v6h5',
  agent: 'M3 4h18v13H9l-6 4zM7 9h10m-10 4h6',
  link: 'M10 14l4-4m-2-3 3-3a4 4 0 0 1 6 6l-3 3m-6 4-3 3a4 4 0 0 1-6-6l3-3'
}

export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'icon icon-' + name)
  const path = document.createElementNS(svg.namespaceURI, 'path')
  path.setAttribute('d', paths[name])
  svg.append(path)
  return svg
}
