// Dates as the app shows them: "3 Dec 2026" and "3 Dec 2026, 23:05", never seconds or a numeric day/month order.

const dayFormat = new Intl.DateTimeFormat([], { dateStyle: 'medium' });
const whenFormat = new Intl.DateTimeFormat([], { dateStyle: 'medium', timeStyle: 'short' });

/** A day: "3 Dec 2026". */
export const day = (at: string | number | Date): string => dayFormat.format(new Date(at));

/** A moment: "3 Dec 2026, 23:05". */
export const when = (at: string | number | Date): string => whenFormat.format(new Date(at));
