import type { EventIcon } from './chat.logic.ts';

/** The chat's line icons (16 px, 1.5 stroke, currentColor), drawn like ui/Icon.tsx. Decorative: the row says what it is. */
const PATHS: Record<EventIcon | 'send' | 'stop' | 'copy' | 'chevron', string> = {
  read: 'M4 1.75h5.25L12.5 5v9.25h-8.5zM9 1.75V5.25h3.5M6.25 8.25h4M6.25 10.75h4',
  edit: 'M10.5 2.5l3 3L6 13H3v-3zM9 4l3 3',
  execute: 'M2 3h12v10H2zM4.5 6.5 6.5 8.25 4.5 10M8 10.25h3.5',
  search: 'M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM14 14l-3.5-3.5',
  fetch: 'M8 14.25A6.25 6.25 0 1 0 8 1.75a6.25 6.25 0 0 0 0 12.5zM1.75 8h12.5M8 1.75c1.75 1.75 2.5 3.9 2.5 6.25S9.75 12.5 8 14.25M8 1.75C6.25 3.5 5.5 5.65 5.5 8s.75 4.5 2.5 6.25',
  other: 'M8 3.5v9M3.5 8h9M5 5l6 6M11 5l-6 6',
  skill: 'M8 2 14 5 8 8 2 5zM2 8l6 3 6-3M2 11l6 3 6-3',
  agent: 'M2.5 3h11v7.5H7.5L4.5 13v-2.5h-2z',
  blocked: 'M8 14.25A6.25 6.25 0 1 0 8 1.75a6.25 6.25 0 0 0 0 12.5zM3.6 3.6l8.8 8.8',
  network: 'M8 14.25A6.25 6.25 0 1 0 8 1.75a6.25 6.25 0 0 0 0 12.5zM1.75 8h12.5M8 1.75c1.75 1.75 2.5 3.9 2.5 6.25S9.75 12.5 8 14.25M8 1.75C6.25 3.5 5.5 5.65 5.5 8s.75 4.5 2.5 6.25',
  pr: 'M4.5 5.5a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5zM4.5 14a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5zM11.5 14a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5zM4.5 5.5v5M11.5 10.5V6.5a2 2 0 0 0-2-2H7.5M9 3l-1.5 1.5L9 6',
  check: 'M3 8.5 6.5 12 13 4.5',
  judge: 'M8 2v12M4.5 14h7M3 4.5h10M3 4.5 1.5 9a1.75 1.75 0 0 0 3 0zM13 4.5 11.5 9a1.75 1.75 0 0 0 3 0z',
  limit: 'M8 14.25A6.25 6.25 0 1 0 8 1.75a6.25 6.25 0 0 0 0 12.5zM8 4.5V8l2.25 1.5',
  error: 'M4 4l8 8M12 4l-8 8',
  setup: 'M2 4.5 8 1.75l6 2.75v7L8 14.25 2 11.5zM2 4.5 8 7.25l6-2.75M8 7.25v7',
  send: 'M8 13V3M3.75 7.25 8 3l4.25 4.25',
  stop: 'M5 5h6v6H5z',
  copy: 'M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3',
  chevron: 'M6 4l4 4-4 4',
};

export type ChatIconName = keyof typeof PATHS;

export function ChatIcon({ name, className, size = 16 }: { name: ChatIconName; className?: string; size?: number }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
      <path d={PATHS[name]} />
    </svg>
  );
}
