import journey from '../journeys/keyboard.mjs';
import { reuse } from './lib.mjs';

export const useCase = {
  id: '23',
  title: 'Use Skiller with the keyboard only',
  who: 'A developer who works without the mouse, or relies on the keyboard for accessibility.',
  goal: 'Reach Skills, a skill\'s Test tab, Tests, the Inbox and Settings with ⌘K, Tab, arrows, Enter and Escape, always seeing where the focus is.',
  preconditions: 'The sample home with a connected team (set up with the mouse first; the keyboard part starts after).',
  steps: [
    'On Skills, Tab to a row: Enter opens its drawer, Escape closes it and focus returns to the row.',
    'Enter on the next row, then the arrow keys to its Test tab and Tab through its buttons.',
    'Go to Tests, then back on Skills Tab to the Inbox button, Enter, then Tab to an item and Enter opens it.',
    'Go to Settings with ⌘K and move through its tabs with the arrows.',
    'Open Add skill from the keyboard: Tab stays inside, Escape closes it.',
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

export default reuse(useCase, journey, ['skills-drawer-keyboard', 'check-tab-keyboard', 'inbox-keyboard', 'settings-keyboard']);
