// WCAG AA for text in every theme: every text colour reads at 4.5:1 or better on every surface it sits on
// (docs/design/style.md, Themes). Hairlines and decoration are not text and are left out. And the meanings hold in
// every theme: blood stays red, spirit stays far from it, bone is the brightest text.
import assert from 'node:assert/strict';
import test from 'node:test';
import { contrast, hue, over, THEMES, TOKENS, type Token } from '../app/renderer/ui/theme.logic.ts';

const SURFACES: Token[] = ['void', 'panel', 'ink', 'ink-hot', 'handle', 'handle-hot'];
const TEXTS: Token[] = ['grave', 'fog', 'bone', 'blood-hot', 'up', 'spirit'];

test('four themes, each naming every token', () => {
  assert.deepEqual(THEMES.map((t) => t.id), ['slasher', 'final-girl', 'creature', 'midnight']);
  for (const t of THEMES) for (const token of TOKENS) assert.match(t.colors[token], /^#[0-9a-f]{6}([0-9a-f]{2})?$/, `${t.id} ${token}`);
});

for (const t of THEMES) {
  test(`${t.name}: every text colour meets WCAG AA (4.5:1) on every surface`, () => {
    const low = SURFACES.flatMap((s) => TEXTS.map((x) => ({ pair: `${x} on ${s}`, r: contrast(t.colors[x], t.colors[s]) }))).filter((p) => p.r < 4.5);
    assert.deepEqual(low.map((p) => `${p.pair} ${p.r.toFixed(2)}`), []);
  });

  test(`${t.name}: text still meets AA where the mood light is brightest, and the mood stays a whisper`, () => {
    const lit = over(t.colors.mood, t.colors.void);
    const low = TEXTS.map((x) => ({ x, r: contrast(t.colors[x], lit) })).filter((p) => p.r < 4.5);
    assert.deepEqual(low.map((p) => `${p.x} ${p.r.toFixed(2)}`), []);
    assert.ok(parseInt(t.colors.mood.slice(7) || 'ff', 16) <= 0x14, 'mood is at most 8% opaque');
  });

  test(`${t.name}: a blood badge (blood-hot on blood-soft over a panel) and the bone primary button meet AA`, () => {
    assert.ok(contrast(t.colors['blood-hot'], over(t.colors['blood-soft'], t.colors.panel)) >= 4.5);
    assert.ok(contrast(t.colors.void, t.colors.bone) >= 4.5, 'dark words on the bone button');
    assert.ok(contrast(t.colors.bone, t.colors.void) >= 12, 'body text has a wide margin');
  });

  test(`${t.name}: blood stays red, spirit stays far from it and from up, and the canvas is never pure black`, () => {
    const h = hue(t.colors.blood);
    assert.ok(h > 15 && h < 30, `blood is red (${h.toFixed(0)}° in OKLCH)`);
    const away = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
    assert.ok(away(hue(t.colors.spirit), h) > 60, 'spirit is a different hue from blood');
    assert.ok(away(hue(t.colors.spirit), hue(t.colors.up)) > 60, 'spirit (working) and up (added, passed) are different hues');
    assert.notEqual(t.colors.void, '#000000');
    assert.ok(contrast(t.colors.spirit, t.colors.void) >= 3, 'the spirit orb shows on the canvas (non-text, 3:1)');
  });
}
