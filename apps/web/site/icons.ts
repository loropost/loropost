const glyphs = {
  arrow: '<path d="M4 12h16m-7-7 7 7-7 7"/>',
  external: '<path d="M5 19 19 5M6 5h13v13"/>',
  globe:
    '<circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4.25" ry="9.5"/><path d="M2.5 12h19"/>',
  code: '<path d="m6.8 6.7-5 5.3 5 5.3m10.4-10.6 5 5.3-5 5.3m-3-13.6-4.4 16.6"/>',
  layers: '<path d="m12 2 10 5.5L12 13 2 7.5Zm-10 10L12 17.5 22 12M2 16.5l10 5.4 10-5.4"/>',
  calendar:
    '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4m8-4v4M3 10h18m-12 5 2 2 4-4"/>',
  chart: '<path d="M4 3v16a1 1 0 0 0 1 1h16M9 15v-4m5 4V5m5 10V8"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
  plus: '<path d="M12 5v14m-7-7h14"/>',
  check: '<path d="m4 12 5 5 11-11"/>',
  mcp: '<path d="m3 13 9-9a3 3 0 0 1 4.25 4.25l-8 8m.5-5 5-5a3 3 0 0 1 4.25 4.25l-6.75 6.75a1 1 0 0 0 0 1.5l3 3m-5.5-9 7-7a3 3 0 0 1 4.25 4.25l-7 7"/>',
  github:
    '<path fill="currentColor" stroke="none" d="M12 .7a11.6 11.6 0 0 0-3.66 22.61c.58.1.8-.25.8-.56v-2.16c-3.24.71-3.92-1.37-3.92-1.37-.53-1.34-1.3-1.7-1.3-1.7-1.05-.72.08-.71.08-.71 1.17.08 1.79 1.2 1.79 1.2 1.04 1.78 2.73 1.27 3.4.97.1-.76.4-1.27.74-1.56-2.59-.3-5.3-1.3-5.3-5.75 0-1.27.45-2.31 1.2-3.12-.12-.3-.52-1.48.11-3.08 0 0 .99-.32 3.2 1.19a11 11 0 0 1 5.83 0c2.23-1.51 3.21-1.19 3.21-1.19.64 1.6.23 2.78.12 3.08a4.49 4.49 0 0 1 1.19 3.12c0 4.47-2.72 5.45-5.31 5.74.42.37.79 1.08.79 2.19v3.15c0 .31.2.67.8.56A11.6 11.6 0 0 0 12 .7Z"/>',
};
export function icon(name: keyof typeof glyphs, size = 20) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${glyphs[name]}</svg>`;
}
const marks = {
  Instagram:
    '<rect x="4" y="4" width="16" height="16" rx="5" stroke="white" fill="none" stroke-width="1.9"/><circle cx="12" cy="12" r="3.9" fill="none" stroke="white" stroke-width="1.9"/><circle cx="17.1" cy="6.9" r="1.2"/>',
  Facebook:
    '<path d="M14 24V14.6h3.3l.6-3.9H14V8.1c0-1.2.6-2.1 2.2-2.1h1.9V2.6c-1-.2-2.1-.3-3-.3-3.3 0-5.5 2-5.5 5.6v2.8H6v3.9h3.6V24Z"/>',
  YouTube:
    '<path fill="red" fill-rule="evenodd" d="M5 4.5a54 54 0 0 1 14 0c2 .2 3.2 1.4 3.5 3.5.4 3 .4 5 0 8-.3 2-1.5 3.3-3.5 3.5a54 54 0 0 1-14 0C3 19.3 1.8 18 1.5 16a31 31 0 0 1 0-8C1.8 6 3 4.7 5 4.5ZM10 8v8l6.5-4Z"/>',
  TikTok:
    '<path fill="#101819" d="M14 2h3.3c.4 2.7 1.9 4.4 4.7 4.9v3.6c-1.7 0-3.5-.7-5-1.8v7c0 8.9-13.6 9.1-13.6.1 0-4.1 3.3-7.3 7.6-6.7v3.8c-5.2-.8-5.2 6.5-.8 6.1 1.7-.1 2.8-1.5 2.8-3.2V2Z"/>',
};
export const channels = Object.keys(marks) as (keyof typeof marks)[];
export function channel(name: keyof typeof marks) {
  return `<svg viewBox="0 0 24 24" class="mark ${name.toLowerCase()}" fill="white" width="22" height="22" aria-hidden="true">${marks[name]}</svg>`;
}
