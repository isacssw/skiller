// The computer's own words in what Skiller says: on macOS "this Mac", on Linux (and any other system) "this computer".
// Plain Node: the engine and the CLI read `process.platform`; the window has its own copy (app/renderer/platform.logic.ts).

/** True on macOS, where the sandbox (sandbox-exec), the Keychain and Finder are. */
export const IS_MAC = process.platform === 'darwin';

/** This computer, mid-sentence: `this Mac` or `this computer`. */
export const HERE = IS_MAC ? 'this Mac' : 'this computer';

/** The same at the start of a sentence: `This Mac` or `This computer`. */
export const Here = IS_MAC ? 'This Mac' : 'This computer';
