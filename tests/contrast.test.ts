// WCAG AA for text: every text colour reads at 4.5:1 or better on every surface it sits on, from the palette in
// styles.css (docs/design/style.md). Hairlines and decoration are not text and are left out.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../app/renderer/styles.css', import.meta.url), 'utf8');
const token = (name: string): string => {
  const m = new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})\\b`, 'i').exec(css);
  if (!m?.[1]) throw new Error(`no --color-${name} in styles.css`);
  return m[1];
};
const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
};
const ratio = (a: string, b: string): number => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return ((x ?? 0) + 0.05) / ((y ?? 0) + 0.05);
};

test('every text colour meets WCAG AA (4.5:1) on every surface', () => {
  const surfaces = ['void', 'panel', 'ink', 'ink-hot', 'handle', 'handle-hot'];
  const texts = ['grave', 'fog', 'bone', 'blood-hot'];
  const low = surfaces.flatMap((s) => texts.map((t) => ({ pair: `${t} on ${s}`, r: ratio(token(t), token(s)) }))).filter((p) => p.r < 4.5);
  assert.deepEqual(low.map((p) => `${p.pair} ${p.r.toFixed(2)}`), []);
});

test('the bone primary button: dark text on bone meets AA', () => {
  assert.ok(ratio(token('void'), token('bone')) >= 4.5);
});
