// Dates as the app shows them: "3 Dec 2026" and "3 Dec 2026, 23:05", never seconds or a numeric day/month order.

/** A day: "3 Dec 2026". */
export const day = (at: string | number | Date): string => new Date(at).toLocaleDateString([], { dateStyle: 'medium' });

/** A moment: "3 Dec 2026, 23:05". */
export const when = (at: string | number | Date): string => new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
