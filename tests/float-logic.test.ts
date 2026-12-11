// Where a tooltip or menu goes (ui/float.logic.ts): flipped to the side with room, shifted to stay 8 px inside the window.
import assert from 'node:assert/strict';
import test from 'node:test';
import { GAP, MARGIN, placeFloat, type Box } from '../app/renderer/ui/float.logic.ts';

const viewport = { width: 1440, height: 900 };
const tip = { width: 288, height: 60 };
const at = (left: number, top: number): Box => ({ left, top, width: 16, height: 16 });
const inside = (p: { left: number; top: number }, size: { width: number; height: number }, vp = viewport) =>
  p.left >= MARGIN && p.top >= MARGIN && p.left + size.width <= vp.width - MARGIN && p.top + size.height <= vp.height - MARGIN;

test('a tip with room shows centred under its ⓘ', () => {
  const p = placeFloat({ anchor: at(700, 200), size: tip, viewport });
  assert.equal(p.side, 'below');
  assert.equal(p.left, 708 - 144);
  assert.equal(p.top, 216 + GAP);
});

test('a tip asked above shows above when there is room', () => {
  const p = placeFloat({ anchor: at(700, 200), size: tip, viewport, side: 'above' });
  assert.equal(p.side, 'above');
  assert.equal(p.top, 200 - GAP - 60);
});

test('flip: near the bottom edge a tip goes above', () => {
  const p = placeFloat({ anchor: at(700, 860), size: tip, viewport });
  assert.equal(p.side, 'above');
  assert.equal(p.top, 860 - GAP - 60);
  assert.ok(inside(p, tip));
});

test('flip: near the top edge a tip asked above goes below', () => {
  const p = placeFloat({ anchor: at(700, 20), size: tip, viewport, side: 'above' });
  assert.equal(p.side, 'below');
  assert.equal(p.top, 36 + GAP);
});

test('shift: at the right edge it moves left to stay 8 px inside', () => {
  const p = placeFloat({ anchor: at(1420, 200), size: tip, viewport });
  assert.equal(p.left, 1440 - MARGIN - 288);
  assert.ok(inside(p, tip));
});

test('shift: at the left edge it moves right to stay 8 px inside', () => {
  const p = placeFloat({ anchor: at(4, 200), size: tip, viewport });
  assert.equal(p.left, MARGIN);
});

test('shift: a corner flips and shifts at once', () => {
  const p = placeFloat({ anchor: at(1424, 880), size: tip, viewport });
  assert.equal(p.side, 'above');
  assert.ok(inside(p, tip));
});

test('a window narrower than the tip caps its width and pins it to the margin', () => {
  const vp = { width: 200, height: 600 };
  const p = placeFloat({ anchor: at(100, 100), size: tip, viewport: vp });
  assert.equal(p.maxWidth, 200 - 2 * MARGIN);
  assert.equal(p.left, MARGIN);
  assert.ok(inside(p, { width: p.maxWidth, height: tip.height }, vp));
});

test('no room on either side: it takes the roomier side and caps its height to fit', () => {
  const vp = { width: 960, height: 300 };
  const tall = { width: 288, height: 400 };
  const p = placeFloat({ anchor: at(400, 200), size: tall, viewport: vp });
  assert.equal(p.side, 'above');
  assert.equal(p.maxHeight, 200 - GAP - MARGIN);
  assert.equal(p.top, MARGIN);
});

test('a menu lines up with its button\'s right or left edge, unless that runs off the window', () => {
  const button: Box = { left: 600, top: 100, width: 80, height: 32 };
  const menu = { width: 256, height: 120 };
  assert.equal(placeFloat({ anchor: button, size: menu, viewport, align: 'end' }).left, 680 - 256);
  assert.equal(placeFloat({ anchor: button, size: menu, viewport, align: 'start' }).left, 600);
  assert.equal(placeFloat({ anchor: { ...button, left: 20 }, size: menu, viewport, align: 'end' }).left, MARGIN);
});
