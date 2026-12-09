// The computer's own words in the window: a Mac says "this Mac", ⌘ and Finder; Linux (and any other system) says
// "this computer", Ctrl and "your file manager". Pure: `ui/platform.ts` picks the window's set from its user agent, and
// a screen's logic takes a set with the Mac's as the default, so `node --test` passes either on any system.

export interface PlatformWords {
  /** macOS: sandbox-exec, the Keychain and Finder are there. */
  mac: boolean;
  /** This computer, mid-sentence: `this Mac`. */
  here: string;
  /** The same at the start of a sentence: `This Mac`. */
  Here: string;
  /** The shortcut modifier as a key cap shows it: `⌘` before a letter, `Ctrl+` on Linux. */
  mod: string;
  /** Where a file is shown and its permissions changed: `Finder`. */
  files: string;
  /** Where file permissions are changed, for "Check … in X". */
  permissions: string;
}

const MAC_WORDS: PlatformWords = { mac: true, here: 'this Mac', Here: 'This Mac', mod: '⌘', files: 'Finder', permissions: 'Finder › Get Info' };

const OTHER_WORDS: PlatformWords = {
  mac: false, here: 'this computer', Here: 'This computer', mod: 'Ctrl+', files: 'your file manager', permissions: 'your file manager’s Properties',
};

/** The words for `platform`, as Node names it (`darwin`, `linux`, `win32`). */
export const platformWords = (platform: string): PlatformWords => (platform === 'darwin' ? MAC_WORDS : OTHER_WORDS);

/** The Mac's words: the default where a screen's logic is called without a set. */
export const MAC = MAC_WORDS;

/** The platform from the window's user agent, as Node names it. Chromium says `Macintosh` on a Mac, `X11; Linux` on Linux. */
export const platformOf = (userAgent: string): string => (/Macintosh|Mac OS X/.test(userAgent) ? 'darwin' : /Windows/.test(userAgent) ? 'win32' : 'linux');
