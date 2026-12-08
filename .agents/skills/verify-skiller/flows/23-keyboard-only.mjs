import journey from '../journeys/keyboard.mjs';
import { reuse } from './lib.mjs';

export const useCase = {
  id: '23',
  title: 'Use Skiller with the keyboard only',
  who: 'A developer who works without the mouse, or relies on the keyboard for accessibility.',
  goal: 'Reach every screen and act on it with ⌘K, Tab, arrows, Enter and Escape, always seeing where the focus is.',
  preconditions: 'The sample home with eval history and a connected team (set up with the mouse first; the keyboard part starts after).',
  steps: [
    'Press ⌘K, type Overview, Enter; Tab through the Overview.',
    'Go to Skills with ⌘K; Tab to a row, Enter opens its drawer, Escape closes it and focus returns to the row.',
    'Go to Evals with ⌘K and Tab through suites and runs.',
    'Go to the Inbox with ⌘K and move through items with the arrows.',
    'Go to Settings with ⌘K and Tab through its tabs and fields.',
  ],
  expected: [
    'Every Tab stop shows a visible focus ring.',
    'Escape always returns focus to where it came from.',
    'No screen needs the mouse.',
  ],
  checks: [
    'The focus is never lost (on the page body) after closing a drawer or dialog.',
    'The key pressed shows at the bottom right of the recording.',
  ],
};

export const seed = async ({ home }) => {
  const { reseedDemo } = await import('./demo-home.mjs');
  reseedDemo(home);
};

export default reuse(useCase, journey, ['overview-focus', 'skills-drawer-keyboard', 'evals-focus', 'inbox-keyboard']);
