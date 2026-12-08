import type { RunCompare } from '../../../src/engine/types.ts';

type Verdict = Exclude<RunCompare['verdict'], null | 'not comparable'>;

/**
 * The one name for a comparison's verdict, wherever it shows (Overview, Before / after, a workflow row): a word and a
 * glyph. Better: more passes or a better metric, nothing worse. Worse: fewer, or only worse. Mixed: both. Same: no
 * threshold moved.
 */
export const VERDICT: Record<Verdict, { word: 'Better' | 'Worse' | 'Mixed' | 'Same'; glyph: '▲' | '▼' | '◆' | '='; tone: 'bone' | 'blood' | 'fog' }> = {
  helped: { word: 'Better', glyph: '▲', tone: 'bone' },
  hurt: { word: 'Worse', glyph: '▼', tone: 'blood' },
  mixed: { word: 'Mixed', glyph: '◆', tone: 'fog' },
  'no change': { word: 'Same', glyph: '=', tone: 'fog' },
};

/** The verdict to show, or null when there aren't two comparable runs yet. */
export const verdictOf = (v: RunCompare['verdict']): (typeof VERDICT)[Verdict] | null => (v && v !== 'not comparable' ? VERDICT[v] : null);
