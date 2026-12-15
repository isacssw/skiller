/**
 * The motion system's numbers (docs/design/style.md, Motion). Pure: no DOM, so it is tested. Springs are sampled once
 * into a CSS `linear()` easing and a duration, which `motion.ts` puts on :root as custom properties; every animation in
 * styles.css reads them. No motion library: CSS transitions and keyframes on transform and opacity only, and a registered
 * integer property (`@property --count`) that counts numbers up in CSS.
 */

/** A damped spring, as Apple and Framer describe one: stiffness k, damping c, mass m. */
export interface Spring { stiffness: number; damping: number; mass?: number }

/**
 * The app's springs. `snap`: a control under the finger (a switch, a tab, the sidebar's mark), settles in about 300 ms
 * with no overshoot you can see. `glide`: a drawer or a panel arriving. `pop`: something that lands with intent (a
 * verdict's mark, a dialog), with a small overshoot.
 */
export const SPRINGS = {
  snap: { stiffness: 560, damping: 44 },
  glide: { stiffness: 300, damping: 32 },
  pop: { stiffness: 420, damping: 30 },
} as const satisfies Record<string, Spring>;

/** Positions of a spring released at 0 toward 1, one per `stepMs`, until it rests (within 0.1% and nearly still). */
export function springSamples(spring: Spring, stepMs = 1000 / 60): number[] {
  const { stiffness: k, damping: c, mass: m = 1 } = spring;
  const dt = 1 / 1000; // integrate in 1 ms steps, sample every stepMs
  let x = 0;
  let v = 0;
  const out = [0];
  let since = 0;
  for (let t = 0; t < 3000; t++) {
    const a = (-k * (x - 1) - c * v) / m;
    v += a * dt;
    x += v * dt;
    since += 1;
    if (since >= stepMs) { since -= stepMs; out.push(x); if (Math.abs(x - 1) < 0.001 && Math.abs(v) < 0.01) break; }
  }
  out[out.length - 1] = 1;
  return out;
}

/** A spring as CSS: `linear(…)` and how long it runs, in ms. Rounded so the string stays short. */
export function springEasing(spring: Spring): { easing: string; ms: number } {
  const xs = springSamples(spring);
  const ms = Math.round((xs.length - 1) * (1000 / 60));
  return { easing: `linear(${xs.map((x) => Number(x.toFixed(3))).join(', ')})`, ms };
}

/** Whether a spring overshoots its target, and by how much at most (0 for none). */
export const overshoot = (spring: Spring): number => Math.max(0, ...springSamples(spring).map((x) => x - 1));

/** How long a count runs: longer for a bigger jump, never past 900 ms, never under 360 ms. */
export const countMs = (from: number, to: number): number => Math.round(Math.min(900, Math.max(360, 300 + 60 * Math.log2(1 + Math.abs(to - from)))));

/**
 * The delay of row i in a first-load stagger: 22 ms apart, and only the first `cap` rows move; the rest (out of view in
 * a long list) show at once. Undefined means no animation for that row.
 */
export const staggerDelay = (i: number, cap = 12, step = 22): number | undefined => (i < cap ? i * step : undefined);

/**
 * A finish worth a reveal: the run seen running in this view (`watched`) is no longer running and is the result shown
 * now. An old result opened later, a run cancelled with an older score still showing, or a run still going show still:
 * the cut is for the moment the run you watched lands, not every visit.
 */
export const landed = (watched: string | undefined, running: string | undefined, result: string | undefined): boolean =>
  watched !== undefined && running === undefined && result === watched;
