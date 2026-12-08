// The window's platform words (ui/platform.logic.ts), read once from its user agent.
import { platformOf, platformWords } from './platform.logic.ts';

export const WORDS = platformWords(platformOf(navigator.userAgent));
