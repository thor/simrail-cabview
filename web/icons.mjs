// The UI's icon set: 24x24 stroke icons, drawn in currentColor, inline (no
// font, no fetch). Use svg(name) in markup built by script, or
// <span data-icon="name"></span> in HTML and hydrateIcons().
const PATHS = {
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  grid: 'M4 4h6.5v6.5H4z M13.5 4H20v6.5h-6.5z M4 13.5h6.5V20H4z M13.5 13.5H20V20h-6.5z',
  // Grid layout: two screens side by side, one below.
  tiles: 'M3 4h8v7H3z M13 4h8v7h-8z M8 13h8v7H8z',
  fullscreen:'M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5',
  'fullscreen-exit': 'M9 4v5H4 M20 9h-5V4 M15 20v-5h5 M4 15h5v5',
  settings: 'M4 7h9 M17 7h3 M4 17h3 M11 17h9 M15 5v4 M9 15v4',
  // Keep the screen on (wake lock): a sun.
  wake: 'M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7z M12 2.5v2 M12 19.5v2 M2.5 12h2 M19.5 12h2 M5.3 5.3l1.4 1.4 M17.3 17.3l1.4 1.4 M5.3 18.7l1.4-1.4 M17.3 6.7l1.4-1.4',
  open: 'M14 4h6v6 M20 4l-8 8 M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5',
  // Connection states.
  live: 'M12 10.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3z M8.5 8.5a5 5 0 0 0 0 7 M15.5 8.5a5 5 0 0 1 0 7 M5.6 5.6a9 9 0 0 0 0 12.8 M18.4 5.6a9 9 0 0 1 0 12.8',
  plug: 'M9 3v5 M15 3v5 M6 8h12v3a6 6 0 0 1-12 0z M12 17v4',
  sync: 'M20 12a8 8 0 1 1-2.3-5.7 M20 4v4h-4',
  alert: 'M12 3.5l9.5 16.5h-19z M12 10v4.5 M12 17.5v.01',
};

export const ICON_NAMES = Object.keys(PATHS);

export function svg(name, { size = 24, label } = {}) {
  const d = PATHS[name];
  if (!d) throw new Error(`no icon ${name}`);
  const a11y = label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"';
  return `<svg class="icon" ${a11y} width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
    `stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
}

// Fill every [data-icon] element under root with its icon.
export function hydrateIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) el.innerHTML = svg(el.dataset.icon);
}
