/** Draft eval's two sizes: a quick first draft of 3 tasks, or the agent's own pick of 6 to 8. */
export const DRAFT_SIZES = [
  { value: 'quick', label: 'Quick draft (3 tasks)', tasks: 3 },
  { value: 'full', label: 'Full draft (6–8 tasks)', tasks: null },
] as const;
export type DraftSize = (typeof DRAFT_SIZES)[number]['value'];
export const draftTasks = (size: DraftSize): number | null => DRAFT_SIZES.find((d) => d.value === size)?.tasks ?? null;

/** Said under the choice, wherever it is offered. */
export const DRAFT_SIZE_HINT = 'A quick draft is a fast first deep check; add tasks later.';
