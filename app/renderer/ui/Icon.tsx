/** Small line icons (16 px, 1.5 stroke, currentColor), drawn here so the app needs no icon package. Decorative: the
 * control around an icon carries its name. */
const PATHS = {
  back: 'M13.5 8h-11M6.5 4l-4 4 4 4',
  skills: 'M8 2 14 5 8 8 2 5zM2 8l6 3 6-3M2 11l6 3 6-3',
  workflows: 'M4 3.5a1.5 1.5 0 1 0 0 .01M4 5v6M12 5.5a1.5 1.5 0 1 0 0 .01M12 7c0 2-2 2.5-4 2.5S4 10 4 11M4 12.5a1.5 1.5 0 1 0 0 .01',
  evals: 'M6 2h4M7 2v4L3.5 12.5A1 1 0 0 0 4.4 14h7.2a1 1 0 0 0 .9-1.5L9 6V2M5 10h6',
  inbox: 'M2 9h3.5l1 2h3l1-2H14M2 9l2-6h8l2 6v4H2z',
  settings: 'M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4',
  search: 'M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM14 14l-3.5-3.5',
  rescan: 'M13 8a5 5 0 1 1-1.5-3.5M13 2.5V5h-2.5',
  plus: 'M8 3v10M3 8h10',
  close: 'M4 4l8 8M12 4l-8 8',
  'chevron-down': 'M4.5 6.5 8 10l3.5-3.5',
  pen: 'M10.5 2.5l3 3L6 13H3v-3zM9 4l3 3',
  check: 'M3 8.5 6.5 12 13 4.5',
  lock: 'M4.5 7V5a3.5 3.5 0 0 1 7 0v2M3.5 7h9v7h-9z',
  arrow: 'M2.5 8h11M9.5 4l4 4-4 4',
  eye: 'M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  code: 'M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5',
  team: 'M6 7a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM1.5 14c0-2.5 2-4 4.5-4s4.5 1.5 4.5 4M11 2.2a2.5 2.5 0 0 1 0 4.6M12.5 10c1.3.5 2 1.8 2 4',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
      <path d={PATHS[name]} />
    </svg>
  );
}
