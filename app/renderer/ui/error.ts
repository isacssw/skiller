/** An error's message as a person reads it. */
export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
