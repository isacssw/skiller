/**
 * @public For a caller that says the time beside its own words (the chat's "Worked for 12s").
 * How long an agent has worked, as the Working line says it: nothing under 3 s, then `12s`, `1m 05s`, `1h 02m`.
 */
export function elapsedWords(ms: number): string | null {
  const s = Math.floor(ms / 1000);
  if (!Number.isFinite(s) || s < 3) return null;
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
}
