// Faded text, measured as painted. tests/contrast.test.ts proves every solid text colour on every surface; this catches
// what it can't: text drawn at part opacity (a colour with alpha, or an ancestor's opacity), composited over the
// background really behind it. WCAG AA: 4.5:1, or 3:1 for large text. Invisible text (alpha under 5%, such as the true
// number under a <Count>) and inactive controls are left out, as WCAG does. Runs in the page: page.evaluate(fadedText).
export const fadedText = () => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  // Any CSS colour the page computes (rgb, oklab, color-mix) to straight RGBA, through the canvas.
  const rgba = (css) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000';
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const lum = ([r, g, b]) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const over = (top, a, under) => top.map((v, i) => v * a + under[i] * (1 - a));
  const behind = (el) => {
    const layers = [];
    for (let n = el; n instanceof Element; n = n.parentElement) {
      const c = rgba(getComputedStyle(n).backgroundColor);
      if (c[3] > 0) layers.push(c);
      if (c[3] >= 0.999) break;
    }
    let base = rgba(getComputedStyle(document.documentElement).getPropertyValue('--color-void').trim() || '#000').slice(0, 3);
    for (const c of layers.reverse()) base = over(c.slice(0, 3), c[3], base);
    return base;
  };
  const faded = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const el = t.parentElement;
    if (!el || seen.has(el) || !t.textContent.trim()) continue;
    seen.add(el);
    if (el.closest('.exit-out, [disabled], [aria-disabled="true"], svg, script, style')) continue;
    if (el.closest('label')?.querySelector(':disabled')) continue;
    const s = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    if (s.visibility !== 'visible' || box.width === 0 || box.height === 0 || box.bottom < 0 || box.top > innerHeight) continue;
    const fg = rgba(s.color);
    let alpha = fg[3];
    for (let n = el; n instanceof Element; n = n.parentElement) alpha *= Number(getComputedStyle(n).opacity);
    if (alpha >= 0.999 || alpha < 0.05) continue;
    const bg = behind(el);
    const r = ratio(over(fg.slice(0, 3), alpha, bg), bg);
    const size = parseFloat(s.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
    if (r < (large ? 3 : 4.5)) faded.push(`"${t.textContent.trim().slice(0, 24)}" ${r.toFixed(2)}:1 (${el.tagName.toLowerCase()}, ${Math.round(alpha * 100)}%)`);
  }
  return faded;
};
