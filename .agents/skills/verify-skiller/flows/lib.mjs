// What every user-flow recording shares: a title card, a caption per step, a ring on what is about to be clicked or
// typed into, a pace a person can follow, and a privacy check on every step.
//
// A flow is a verify-skiller journey whose default export is `flow(useCase, body)`. `useCase` is the written use case
// (who, goal, steps, expected, checks): run-flows.mjs turns it into use-cases/<flow>.md, so the doc and the test are
// one file. `body` gets the journey's context with `page` paced, plus `step`, `pause` and `say`.
//
// FLOW_PACE scales every pause: 1 (default) for recordings, 0 for a fast e2e run.
// FLOW_FORBIDDEN: a JSON list of strings that must never be on screen (the real user name, machine name, email,
// home folder). run-flows.mjs computes it; it is never written to the evidence.

const PACE = Number(process.env.FLOW_PACE ?? '1');
const FORBIDDEN = (() => { try { return JSON.parse(process.env.FLOW_FORBIDDEN ?? '[]').filter(Boolean); } catch { return []; } })();
const ACTIONS = new Set(['click', 'dblclick', 'fill', 'check', 'uncheck', 'setChecked', 'selectOption', 'press', 'pressSequentially', 'hover']);

/** Height of the caption band under the app; run-flows.mjs grows the window by as much. */
export const BAND = 96;

const wait = (page, ms) => (PACE > 0 && ms > 0 ? page.waitForTimeout(ms * PACE).catch(() => {}) : Promise.resolve());

/** Draws (or updates) the overlay: the caption bar and the ring layer. Survives nothing but re-adding: call after a relaunch. */
async function installOverlay(page, idle) {
  await page.evaluate(([BAND, idle]) => {
    if (document.getElementById('flow-overlay')) return;
    const style = document.createElement('style');
    style.id = 'flow-style';
    style.textContent = `
      /* The app keeps the window above a caption band, so a caption never covers it. The transform makes #root the
         containing block of the app's own fixed layers (dialogs, toasts, quick jump), so they stay above the band too. */
      #root { height: calc(100% - ${BAND}px) !important; transform: translateZ(0); overflow: hidden; }
      #flow-overlay { position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; font-family: -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif; }
      #flow-band { position: absolute; left: 0; right: 0; bottom: 0; height: ${BAND}px; background: #0b0b0b; border-top: 2px solid #f5c518;
        display: flex; align-items: center; gap: 18px; padding: 0 28px; box-sizing: border-box; color: #fff; }
      #flow-caption { flex: 1; font-size: 19px; line-height: 1.3; }
      #flow-caption .n { color: #f5c518; font-weight: 700; margin-right: 12px; font-variant-numeric: tabular-nums; }
      #flow-caption .sub { display: block; color: #bdbdbd; font-size: 15px; margin-top: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 1360px; }
      #flow-caption .idle { color: #8a8a8a; font-size: 15px; }
      #flow-ring { position: absolute; display: none; border: 3px solid #f5c518; border-radius: 8px; box-shadow: 0 0 0 4px rgba(245,197,24,0.25), 0 0 18px rgba(245,197,24,0.55); transition: all 120ms ease-out; }
      #flow-key { display: none; background: #f5c518; color: #000; font-weight: 700; font-size: 17px; border-radius: 8px; padding: 6px 14px; white-space: nowrap; }
      #flow-card { position: absolute; inset: 0; display: none; background: rgba(0,0,0,0.92); color: #fff; align-items: center; justify-content: center; }
      #flow-card .box { max-width: 900px; padding: 0 40px; }
      #flow-card .k { color: #f5c518; font-size: 15px; letter-spacing: 0.12em; text-transform: uppercase; }
      #flow-card h1 { font-size: 40px; margin: 10px 0 18px; line-height: 1.15; }
      #flow-card p { font-size: 19px; color: #ddd; margin: 6px 0; line-height: 1.45; }
      #flow-card p b { color: #f5c518; font-weight: 600; }
    `;
    document.head.appendChild(style);
    const root = document.createElement('div');
    root.id = 'flow-overlay';
    root.innerHTML = '<div id="flow-ring"></div><div id="flow-band"><div id="flow-caption"></div><div id="flow-key"></div></div><div id="flow-card"><div class="box"></div></div>';
    document.body.appendChild(root);
    const cap = document.getElementById('flow-caption');
    const span = document.createElement('span'); span.className = 'idle'; span.textContent = idle; cap.appendChild(span);
  }, [BAND, idle ?? '']);
}

async function setCaption(page, n, text, sub) {
  await page.evaluate(([n, text, sub]) => {
    const el = document.getElementById('flow-caption');
    if (!el) return;
    el.replaceChildren();
    if (!text) return;
    if (n) { const s = document.createElement('span'); s.className = 'n'; s.textContent = n; el.appendChild(s); }
    el.appendChild(document.createTextNode(text));
    if (sub) { const s = document.createElement('span'); s.className = 'sub'; s.textContent = sub; el.appendChild(s); }
  }, [n, text, sub ?? '']).catch(() => {});
}

async function setCard(page, card) {
  await page.evaluate((card) => {
    const el = document.getElementById('flow-card');
    if (!el) return;
    const box = el.querySelector('.box');
    box.replaceChildren();
    if (!card) { el.style.display = 'none'; return; }
    const k = document.createElement('div'); k.className = 'k'; k.textContent = card.kicker; box.appendChild(k);
    const h = document.createElement('h1'); h.textContent = card.title; box.appendChild(h);
    for (const [label, text] of card.lines) {
      const p = document.createElement('p');
      if (label) { const b = document.createElement('b'); b.textContent = `${label}: `; p.appendChild(b); }
      p.appendChild(document.createTextNode(text));
      box.appendChild(p);
    }
    el.style.background = card.opaque ? '#000' : '';
    el.style.display = 'flex';
  }, card).catch(() => {});
}

async function ring(page, box) {
  await page.evaluate((box) => {
    const el = document.getElementById('flow-ring');
    if (!el) return;
    if (!box) { el.style.display = 'none'; return; }
    Object.assign(el.style, { display: 'block', left: `${box.x - 5}px`, top: `${box.y - 5}px`, width: `${box.width + 10}px`, height: `${box.height + 10}px` });
  }, box).catch(() => {});
}

async function keyChip(page, key) {
  await page.evaluate((key) => {
    const el = document.getElementById('flow-key');
    if (!el) return;
    el.textContent = key ? `⌨ ${key.replace('Meta+', '⌘ ').replace('Enter', '↵ Enter')}` : '';
    el.style.display = key ? 'block' : 'none';
  }, key).catch(() => {});
}

/** Everything a person could read on screen right now: text, field values, tooltips. */
const screenText = (page) => page.evaluate(() => {
  const overlay = document.getElementById('flow-overlay');
  const parts = [document.body.innerText];
  for (const el of document.querySelectorAll('input, textarea, select')) parts.push(el.value ?? '');
  for (const el of document.querySelectorAll('[title]')) parts.push(el.getAttribute('title') ?? '');
  parts.push(document.title);
  return parts.join('\n').replace(overlay?.innerText ?? '\u0000', '');
}).catch(() => '');

// Playwright's bundled build names the class `_Locator`: match both, or no action is paced (no ring, no hold).
const isLocator = (v) => v && typeof v === 'object' && /^_?Locator$/.test(v.constructor?.name ?? '');

/** The page (or a locator) with every action paced: ring the target, hold, act, hold. Locators it returns are paced too. */
function paced(target, page, hooks) {
  return new Proxy(target, {
    get(t, prop) {
      if (prop === 'keyboard' && t === page) return pacedKeyboard(page, hooks);
      const value = Reflect.get(t, prop, t);
      if (typeof value !== 'function') return value;
      return (...args) => {
        if (isLocator(t) && ACTIONS.has(prop)) return act(t, prop, args, page, hooks);
        const out = value.apply(t, args);
        return isLocator(out) ? paced(out, page, hooks) : out;
      };
    },
  });
}

async function act(locator, prop, args, page, hooks) {
  if (PACE > 0) {
    await locator.scrollIntoViewIfNeeded({ timeout: 10000 }).catch(() => {});
    const box = await locator.boundingBox({ timeout: 10000 }).catch(() => null);
    await ring(page, box);
    await wait(page, prop === 'hover' ? 600 : 900);
  }
  let out;
  try {
    if (PACE > 0 && prop === 'fill' && typeof args[0] === 'string' && args[0].length > 0 && args[0].length <= 120) {
      await locator.fill('', args[1]);
      out = await locator.pressSequentially(args[0], { delay: 45 });
    } else out = await locator[prop](...args);
  } finally {
    await ring(page, null);
  }
  await wait(page, 900);
  await hooks.acted();
  return out;
}

function pacedKeyboard(page, hooks) {
  const kb = page.keyboard;
  return new Proxy(kb, {
    get(t, prop) {
      const value = Reflect.get(t, prop, t);
      if (typeof value !== 'function') return value;
      if (prop !== 'press') return value.bind(t);
      return async (key, opts) => {
        if (PACE > 0) { await keyChip(page, key); await wait(page, 600); }
        const out = await t.press(key, opts);
        await hooks.acted();
        if (PACE > 0) { await wait(page, 500); await keyChip(page, null); }
        return out;
      };
    },
  });
}

/**
 * The default export of a flow. `useCase`: { id, title, who, goal, preconditions?, steps[], expected[], checks[] }.
 */
export function flow(useCase, body) {
  return async (ctx) => {
    const { assert } = ctx;
    let raw = ctx.page;
    let n = 0;
    const total = useCase.steps.length;
    const leaks = new Set();
    const privacy = async (where) => {
      if (!FORBIDDEN.length) return;
      const text = (await screenText(raw)).toLowerCase();
      const hit = FORBIDDEN.find((f) => text.includes(f.toLowerCase()));
      if (hit) { leaks.add(where); assert.ok(false, `privacy: personal info on screen at "${where}"`); }
    };
    // After every click, key or field: nothing personal on screen.
    const hooks = { acted: () => privacy(`after an action in step ${n}`) };
    let page = paced(raw, raw, hooks);

    await installOverlay(raw, `Skiller · user flow ${useCase.id} · ${useCase.title}`);
    // The next written step of the use case, as the caption; `sub` adds what to look at.
    const step = async (sub) => {
      n += 1;
      const text = useCase.steps[n - 1] ?? '(step not in the use case)';
      await setCaption(raw, `${n}/${total}`, text, sub);
      await privacy(text);
      await wait(raw, 1800);
    };
    // A caption that is not a numbered step: what to notice on screen right now.
    const say = async (text, ms = 2600) => { await setCaption(raw, '👀', text); await privacy(text); await wait(raw, ms); };
    const pause = (ms = 1200) => wait(raw, ms);
    // A key screenshot marks a moment worth seeing: hold it on screen a little longer.
    const shot = async (label) => { await privacy(`shot ${label}`); const file = await ctx.shot(label); await wait(raw, 1300); return file; };
    const relaunch = ctx.relaunch ? async () => {
      raw = await ctx.relaunch();
      page = paced(raw, raw, hooks);
      await installOverlay(raw, `Skiller · user flow ${useCase.id} · ${useCase.title}`);
      api.page = page;
      return page;
    } : undefined;

    // Title card: what this flow is, for whom.
    if (PACE > 0) {
      await setCard(raw, { kicker: `Skiller · user flow ${useCase.id}`, title: useCase.title, lines: [['Who', useCase.who], ['Goal', useCase.goal]] });
      await wait(raw, 4500);
      await setCard(raw, null);
    }
    // atEnd(fn): clean-up that runs after the end caption (a server stopped earlier would change the last frames).
    const cleanups = [];
    const atEnd = (fn) => { cleanups.push(fn); };
    const api = { ...ctx, page, raw: () => raw, step, say, pause, shot, relaunch, privacy, atEnd };
    try {
      await body(api);
    } finally {
      await privacy('end');
      if (PACE > 0) {
        await setCaption(raw, '✓', `Done: ${useCase.title}`, useCase.expected.at(-1));
        await wait(raw, 3000);
      }
      // The recorder runs until the drive closes: cover clean-up's frames with an end card, not a changed screen.
      if (PACE > 0 && cleanups.length) await setCard(raw, { kicker: `Skiller · user flow ${useCase.id}`, title: `End of: ${useCase.title}`, lines: [], opaque: true });
      for (const fn of cleanups.reverse()) await fn();
    }
    assert.ok(leaks.size === 0, 'privacy: no personal info on any step', leaks.size ? [...leaks].join('; ') : `${n} steps checked`);
    assert.ok(n === total, `every written step was driven (${n} of ${total})`);
  };
}

/** `text` exactly, as a RegExp, for getByText / filter({ hasText }). */
export const exactly = (text) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);

/** Sidebar place by name. */
export const nav = (page, name) => page.getByRole('navigation', { name: 'Places' }).getByRole('button', typeof name === 'string' ? { name, exact: true } : { name });

/** Replaces the grey line under the current caption: what was just checked, while a reused journey runs. */
async function setSub(page, sub) {
  await page.evaluate((sub) => {
    const el = document.getElementById('flow-caption');
    if (!el) return;
    let s = el.querySelector('.sub');
    if (!s) { s = document.createElement('span'); s.className = 'sub'; el.appendChild(s); }
    s.textContent = sub;
  }, sub).catch(() => {});
}

/**
 * Records an existing verify journey as a flow: the journey drives (paced), each of its checks shows as the grey line
 * under the caption, and the caption moves to the next written step when the journey takes the screenshot named in
 * `marks` (marks[i] ends step i + 1, so marks has one fewer entry than the steps).
 */
export function reuse(useCase, journey, marks) {
  return flow(useCase, async (api) => {
    let i = 0;
    await api.step();
    const shot = async (label) => {
      const file = await api.shot(label);
      if (marks[i] === label) { i += 1; await api.step(); }
      return file;
    };
    const told = (msg) => setSub(api.raw(), `✓ ${msg}`);
    const assert = {
      ...api.assert,
      ok: (cond, msg, detail) => { api.assert.ok(cond, msg, detail); void told(msg); },
      equal: (a, b, msg) => { api.assert.equal(a, b, msg); void told(msg); },
      visible: async (loc, msg, timeout) => { await api.assert.visible(loc, msg, timeout); await told(msg); },
      hidden: async (loc, msg, timeout) => { await api.assert.hidden(loc, msg, timeout); await told(msg); },
    };
    await journey({ ...api, assert, shot });
    api.assert.ok(i === marks.length, `the journey reached every marked moment (${i} of ${marks.length})`);
  });
}
