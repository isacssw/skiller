// `skiller card`: one HTML file that shows a 1200 × 630 picture to share and saves it as a PNG. It holds numbers, and
// the names of skills only with --names: never a prompt, a project or a path. It loads nothing and sends nothing, and
// its content security policy says so to the browser. Pure: a view in, the page out.
import type { SkillerApi } from '../engine/types.ts';
import { REPOSITORY } from '../links.ts';
import { count, plural } from './text.ts';

export type CardView = {
  days: number;
  /** Your skills at least one session loaded, out of all of yours. */
  used: number;
  skills: number;
  /** Every session read, yours and your agents'. */
  sessions: number;
  /** With --names: your most used skills. */
  names: string[];
};

export async function cardView(engine: Pick<SkillerApi, 'receipts' | 'usage' | 'library'>, days: number, names: boolean): Promise<CardView> {
  const [{ totals }, usage, library] = await Promise.all([engine.receipts({ days }), engine.usage({ days }), engine.library()]);
  const mine = new Set(library.map((s) => s.name));
  const used = Object.entries(usage.skills).filter(([name, u]) => u.uses > 0 && mine.has(name)).toSorted(([a, x], [b, y]) => y.uses - x.uses || a.localeCompare(b));
  return { days, used: totals.skillsLoaded, skills: totals.skills, sessions: totals.yours + totals.agents, names: names ? used.slice(0, 5).map(([name]) => name) : [] };
}

export const W = 1200;
const H = 630;
export const EDGE = 72;
const SANS = `-apple-system, BlinkMacSystemFont, 'SF Pro Display', Inter, 'Segoe UI', system-ui, sans-serif`;
/** Slasher's colours (docs/design/style.md), and the logo's bone and steel. */
export const C = { void: '#09090b', bone: '#ececef', fog: '#aeaeb6', grave: '#92929c', notch: '#33333b', blood: '#e01e37', blade: '#e8e4dc', handle: '#4a4845', edge: '#000000' };

export const escape = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The knife from assets/brand/logo-chosen/skiller-bold-grave-nodrop.svg, without its tile, in its own coordinates. */
const HANDLE = 'M -322 -14 C -322 -52 -294 -72 -252 -70 L -86 -64 L -86 28 L -250 36 C -294 38 -322 18 -322 -14 Z';
const BLADE = 'M -80 -68 L 166 -62 C 242 -60 296 -40 326 -10 C 280 62 194 134 72 142 C -6 148 -54 136 -78 114 C -86 106 -86 90 -86 72 L -86 -62 C -86 -66 -83 -68 -80 -68 Z';
const BLOOD = 'M 350 -60 L 350 170 L -20 170 C -4 116 28 94 58 98 C 84 102 90 122 114 112 C 140 100 112 42 146 22 C 178 4 192 34 218 18 C 242 2 222 -42 256 -56 C 280 -66 320 -60 350 -60 Z';
const knife = (transform: string): string => `<g transform="${transform}">
<path d="${HANDLE}" fill="${C.handle}"/>
<circle cx="-238" cy="-18" r="17" fill="${C.blade}" stroke="${C.edge}" stroke-width="7"/><circle cx="-150" cy="-16" r="17" fill="${C.blade}" stroke="${C.edge}" stroke-width="7"/>
<clipPath id="blade"><path d="${BLADE}"/></clipPath>
<g clip-path="url(#blade)"><path d="${BLADE}" fill="${C.blade}"/><path d="${BLOOD}" fill="${C.blood}" stroke="${C.edge}" stroke-width="9"/></g>
</g>`;

/**
 * One notch per skill of yours, the used ones cut in blood: the number again, as something you can see. The notches fill
 * the width, on as few rows as keep them apart.
 */
function notches(view: CardView, top: number, bottom: number): string {
  const width = W - EDGE * 2;
  const rows = Math.max(1, Math.ceil(view.skills / 90));
  const perRow = Math.ceil(view.skills / rows);
  const step = Math.min(width / perRow, 34);
  const rowHeight = (bottom - top) / rows;
  const tall = Math.min(rowHeight * 0.74, 84);
  const thick = Math.max(2, Math.min(step * 0.42, 9));
  const lean = tall * 0.16;
  const cut = (i: number): string => {
    const x = EDGE + (i % perRow) * step;
    const y = bottom - (rows - 1 - Math.floor(i / perRow)) * rowHeight;
    // A blade's stroke: full at the top, a point at the bottom.
    return `M${(x + lean).toFixed(1)} ${(y - tall).toFixed(1)}h${thick.toFixed(1)}L${x.toFixed(1)} ${y.toFixed(1)}Z`;
  };
  const range = (from: number, to: number): string => Array.from({ length: to - from }, (_, i) => cut(from + i)).join('');
  return `<path d="${range(view.used, view.skills)}" fill="${C.notch}"/><path d="${range(0, view.used)}" fill="${C.blood}"/>`;
}

/** The picture's ground, its knife and who counted. `knifeAt`: where the knife lies. */
export const frame = (inside: string, knifeAt: string): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${escape(SANS)}">
<rect width="${W}" height="${H}" fill="${C.void}"/>
${knife(knifeAt)}
${inside}
<text x="${W - EDGE}" y="600" font-size="20" fill="${C.grave}" text-anchor="end">counted by Skiller · github.com/${REPOSITORY}</text>
</svg>`;

function cardSvg(view: CardView): string {
  const number = count(view.used);
  const size = number.length > 4 ? 200 : 300;
  const period = view.days === 1 ? 'one day' : `${view.days} days`;
  const names = view.names.join('  ');
  const line = (y: number, px: number, fill: string, text: string, extra = ''): string => `<text x="${EDGE}" y="${y}" font-size="${px}" fill="${fill}" ${extra}>${escape(text)}</text>`;
  return frame(`<text x="${EDGE - 14}" y="${EDGE + 212}" font-size="${size}" font-weight="700" letter-spacing="-12" fill="${C.bone}">${number}</text>
${line(364, 56, C.bone, `of my ${plural(view.skills, 'skill')} got used`, 'font-weight="600" letter-spacing="-1"')}
${line(408, 26, C.grave, `in ${plural(view.sessions, 'coding agent session')} over ${period}`)}
${names ? line(456, 24, C.fog, names.length > 80 ? `${names.slice(0, 79)}…` : names, `font-family="ui-monospace, 'SF Mono', Menlo, monospace" xml:space="preserve"`) : ''}
${notches(view, names ? 480 : 440, 560)}`, 'translate(930 214) rotate(34) scale(.62)');
}

export const cardPage = (view: CardView): string => page({
  svg: cardSvg(view), label: `${view.used} of my ${plural(view.skills, 'skill')} got used`,
  note: `The picture has ${view.names.length ? 'numbers and skill names' : 'numbers only'}: no prompts, projects or paths. This page sends nothing.`,
});

/** The page: the picture, a button that saves it, and what is in it. */
export function page({ svg, label, note }: { svg: string; label: string; note: string }): string {
  return `<!doctype html>
<html lang="en">
<!-- skiller-card -->
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Skiller card</title>
<style>
:root { color-scheme: dark; }
body { margin: 0; min-height: 100vh; display: grid; place-content: center; justify-items: center; gap: 20px; padding: 24px; box-sizing: border-box; background: #000; color: ${C.bone}; font: 14px/1.5 ${SANS}; }
#card { width: min(1200px, 100%); border-radius: 12px; overflow: hidden; border: 1px solid #ffffff14; }
#card svg { display: block; width: 100%; height: auto; }
button { min-height: 40px; padding: 0 20px; border: 0; border-radius: 8px; background: ${C.bone}; color: ${C.void}; font: inherit; font-weight: 600; cursor: pointer; }
button:focus-visible { outline: 2px solid ${C.bone}; outline-offset: 2px; }
p { margin: 0; color: ${C.grave}; text-align: center; }
</style>
</head>
<body>
<div id="card" role="img" aria-label="${escape(label)}">${svg}</div>
<button id="save" type="button">Save PNG</button>
<p id="note" role="status">${escape(note)}</p>
<script>
document.getElementById('save').addEventListener('click', async () => {
  const note = document.getElementById('note');
  try {
    const svg = new XMLSerializer().serializeToString(document.querySelector('#card svg'));
    const image = new Image();
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: ${W * 2}, height: ${H * 2} });
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('no image'))), 'image/png'));
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(png), download: 'skiller-card.png' });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    note.textContent = 'Saved skiller-card.png.';
  } catch {
    note.textContent = 'This browser could not save it. A screenshot works too.';
  }
});
</script>
</body>
</html>
`;
}
