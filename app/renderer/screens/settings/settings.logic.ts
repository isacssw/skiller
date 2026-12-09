// Settings › Agent in words. Pure.

/**
 * What an agent that isn't installed lacks, beside its "not installed" badge: nothing more for a missing agent (the badge
 * says it), "Needs `codex-acp`." for one whose ACP adapter is missing.
 */
export function missingWords(missing: string | null | undefined): string | null {
  if (!missing?.includes('ACP adapter')) return null;
  const command = /`([^`]+)`/.exec(missing)?.[1];
  return command ? `Needs \`${command}\`.` : null;
}
