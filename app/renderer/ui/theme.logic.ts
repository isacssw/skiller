/**
 * The themes (docs/design/style.md, Themes). Each fills the same tokens styles.css names (`--color-void` …), so every
 * class in the app follows the theme without knowing it. Pure, so tests/contrast.test.ts checks each one against WCAG
 * AA. All dark; blood keeps one meaning (something needs you) and stays red in every theme; spirit (an agent at work)
 * changes hue with the theme but stays far from blood. `mood` is the one atmospheric touch: a faint light at the top
 * of the window, never on anything you read.
 */

export const TOKENS = [
  'void', 'panel', 'ink', 'ink-hot', 'line', 'line-strong', 'handle', 'handle-hot', 'grave', 'fog', 'bone', 'up',
  'blood', 'blood-hot', 'blood-soft', 'spirit', 'spirit-soft', 'mood',
] as const;
export type Token = (typeof TOKENS)[number];

export type ThemeId = 'slasher' | 'final-girl' | 'creature' | 'midnight';
export interface Theme { id: ThemeId; name: string; line: string; colors: Record<Token, string> }

const SLASHER: Theme = {
    id: 'slasher', name: 'Slasher', line: 'Steel on near-black, a crimson blade, violet spirit.',
    colors: {
      void: '#09090b', panel: '#0f0f11', ink: '#17171b', 'ink-hot': '#202026', line: '#ffffff14', 'line-strong': '#ffffff24',
      handle: '#1c1c21', 'handle-hot': '#26262d', grave: '#92929c', fog: '#aeaeb6', bone: '#ececef', up: '#3ecf8e',
      blood: '#e01e37', 'blood-hot': '#f5626a', 'blood-soft': '#e01e3726', spirit: '#a58bff', 'spirit-soft': '#a58bff29',
      mood: '#7c6cff12',
    },
  };

export const THEMES: readonly Theme[] = [
  SLASHER,
  {
    id: 'final-girl', name: 'Final Girl', line: 'Warm oxblood dark, ivory type, a candle-amber spirit.',
    colors: {
      void: '#0d0707', panel: '#150c0c', ink: '#1f1414', 'ink-hot': '#2a1c1c', line: '#f8edec17', 'line-strong': '#f8edec29',
      handle: '#251919', 'handle-hot': '#312222', grave: '#a0908f', fog: '#baadac', bone: '#f2e9e7', up: '#50ce8f',
      blood: '#df1536', 'blood-hot': '#f6656c', 'blood-soft': '#df153629', spirit: '#e9c757', 'spirit-soft': '#e9c75729',
      mood: '#8a2a1a12',
    },
  },
  {
    id: 'creature', name: 'Creature', line: 'Specimen-jar black, a toxic green spirit.',
    colors: {
      void: '#060a07', panel: '#0b110d', ink: '#121a14', 'ink-hot': '#1a241d', line: '#ebf5ee17', 'line-strong': '#ebf5ee26',
      handle: '#161f19', 'handle-hot': '#1f2a22', grave: '#8d9890', fog: '#aab3ac', bone: '#e8ede9', up: '#4ccfd0',
      blood: '#df1f35', 'blood-hot': '#f6676d', 'blood-soft': '#df1f3529', spirit: '#b5ec49', 'spirit-soft': '#b5ec4929',
      mood: '#8fd62a14',
    },
  },
  {
    id: 'midnight', name: 'Midnight', line: '3 a.m. blue-black, moonlit type, an icy spirit.',
    colors: {
      void: '#06090f', panel: '#0b0f17', ink: '#131822', 'ink-hot': '#1b212d', line: '#ecf2fb17', 'line-strong': '#ecf2fb26',
      handle: '#171d28', 'handle-hot': '#202734', grave: '#8e95a1', fog: '#aab1bb', bone: '#e8ecf2', up: '#6fd36b',
      blood: '#df1a39', 'blood-hot': '#f66570', 'blood-soft': '#df1a3929', spirit: '#57d9ea', 'spirit-soft': '#57d9ea29',
      mood: '#4f8dff12',
    },
  },
];

/** The theme a new install starts with: Slasher, the look Skiller shipped with. */
export const DEFAULT_THEME: ThemeId = 'slasher';

/** A saved choice as a theme: anything unknown (an old or edited value) falls back to the default. */
export const themeOf = (id: unknown): Theme => THEMES.find((t) => t.id === id) ?? THEMES.find((t) => t.id === DEFAULT_THEME) ?? SLASHER;

/** The theme as CSS custom properties, for :root or for a preview that wears another theme than the app. */
export const themeVars = (theme: Theme): Record<`--${string}`, string> => Object.fromEntries(TOKENS.map((t) => [`--color-${t}`, theme.colors[t]]));

const channel = (hex: string, i: number): number => Number.parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** An #rrggbb(aa) colour laid over an opaque one, as #rrggbb. */
export function over(top: string, under: string): string {
  const a = top.length === 9 ? channel(top, 3) : 1;
  return `#${[0, 1, 2].map((i) => Math.round(255 * (a * channel(top, i) + (1 - a) * channel(under, i))).toString(16).padStart(2, '0')).join('')}`;
}

/** WCAG 2 relative luminance of an opaque #rrggbb. */
const luminance = (hex: string): number => 0.2126 * linear(channel(hex, 0)) + 0.7152 * linear(channel(hex, 1)) + 0.0722 * linear(channel(hex, 2));

/** WCAG 2 contrast ratio between two opaque colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** The hue of an opaque #rrggbb in OKLCH, 0–360: perceptual, so two hues this far apart look as far apart. */
export function hue(hex: string): number {
  const [r, g, b] = [linear(channel(hex, 0)), linear(channel(hex, 1)), linear(channel(hex, 2))];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360;
}
