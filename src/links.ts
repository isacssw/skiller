// The links the app's window may open in the browser (app/main/index.ts); every other link stays in the window.

/** Skiller's public repository: its docs, and the releases the app updates from. */
export const REPOSITORY = 'isacssw/skiller';

/**
 * A drafting agent's T3 Code thread (app.t3.codes), or a page of Skiller's own repository on GitHub, such as
 * docs/server.md for someone using the installed app, who has no checkout to read it in.
 */
export const opensInBrowser = (url: string): boolean =>
  url.startsWith('https://app.t3.codes/') || url.startsWith(`https://github.com/${REPOSITORY}/`);
