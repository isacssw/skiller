// Dates as the app shows them: "3 Dec 2026" and "3 Dec 2026, 23:05", never seconds or a numeric day/month order.

const dayFormat = new Intl.DateTimeFormat([], { dateStyle: 'medium' });
const whenFormat = new Intl.DateTimeFormat([], { dateStyle: 'medium', timeStyle: 'short' });

/** A date that isn't one (a damaged record, a bad reply) shows as a dash instead of throwing in the render. */
const format = (f: Intl.DateTimeFormat, at: string | number | Date): string => {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? '—' : f.format(d);
};

/** A day: "3 Dec 2026". */
export const day = (at: string | number | Date): string => format(dayFormat, at);

/** A moment: "3 Dec 2026, 23:05". */
export const when = (at: string | number | Date): string => format(whenFormat, at);
