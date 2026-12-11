// The apps a skill's folder can open in (Content's "Open in" picker): which are on this Mac, which one the picker
// shows first, and how to open a folder in it. Pure: the filesystem check comes in as `exists`, so tests use a fake one.

import type { EditorApp } from './types.ts';

/** An app a folder can open in, before the host adds its icon. */
export type OpenApp = Omit<EditorApp, 'icon'>;

type Known = { id: string; name: string; kind: EditorApp['kind']; bundles: string[]; system?: string };

/** The apps Skiller looks for, in the picker's order. `bundles`: the `.app` names, the first one found wins. */
const KNOWN_APPS: readonly Known[] = [
  { id: 'cursor', name: 'Cursor', kind: 'editor', bundles: ['Cursor.app'] },
  { id: 'vscode', name: 'VS Code', kind: 'editor', bundles: ['Visual Studio Code.app'] },
  { id: 'vscode-insiders', name: 'VS Code Insiders', kind: 'editor', bundles: ['Visual Studio Code - Insiders.app'] },
  { id: 'windsurf', name: 'Windsurf', kind: 'editor', bundles: ['Windsurf.app'] },
  { id: 'zed', name: 'Zed', kind: 'editor', bundles: ['Zed.app', 'Zed Preview.app'] },
  { id: 'sublime', name: 'Sublime Text', kind: 'editor', bundles: ['Sublime Text.app'] },
  { id: 'xcode', name: 'Xcode', kind: 'editor', bundles: ['Xcode.app'] },
  { id: 'antigravity', name: 'Antigravity', kind: 'editor', bundles: ['Antigravity.app'] },
  { id: 'intellij', name: 'IntelliJ IDEA', kind: 'editor', bundles: ['IntelliJ IDEA.app', 'IntelliJ IDEA Ultimate.app', 'IntelliJ IDEA CE.app'] },
  { id: 'webstorm', name: 'WebStorm', kind: 'editor', bundles: ['WebStorm.app'] },
  { id: 'terminal', name: 'Terminal', kind: 'terminal', bundles: ['Terminal.app'], system: '/System/Applications/Utilities/Terminal.app' },
  { id: 'iterm', name: 'iTerm', kind: 'terminal', bundles: ['iTerm.app'] },
  { id: 'ghostty', name: 'Ghostty', kind: 'terminal', bundles: ['Ghostty.app'] },
];

/** The file manager: always there, last in the list. Finder on a Mac. */
export const filesApp = (platform: string): OpenApp => ({ id: 'finder', name: platform === 'darwin' ? 'Finder' : 'Files', kind: 'files', path: null });

/**
 * The apps on this machine, in the picker's order, the file manager last. On a Mac each known app is looked for in
 * `/Applications` and `~/Applications` (Terminal also in `/System/Applications/Utilities`). `stub` (SKILLER_EDITORS on a
 * fake home: `cursor,vscode`) names the apps instead, so drives and tests never depend on what this Mac has.
 */
export function detectApps(input: { platform: string; userHome: string; exists: (path: string) => boolean; stub?: string | undefined }): OpenApp[] {
  const files = filesApp(input.platform);
  if (input.stub !== undefined) {
    const ids = input.stub.split(',').map((s) => s.trim()).filter(Boolean);
    return [...KNOWN_APPS.filter((k) => ids.includes(k.id)).map((k) => ({ id: k.id, name: k.name, kind: k.kind, path: null })), files];
  }
  if (input.platform !== 'darwin') return [files];
  const found: OpenApp[] = [];
  for (const k of KNOWN_APPS) {
    const places = k.bundles.flatMap((b) => [`/Applications/${b}`, `${input.userHome}/Applications/${b}`]);
    const path = [...places, ...(k.system ? [k.system] : [])].find((p) => input.exists(p));
    if (path) found.push({ id: k.id, name: k.name, kind: k.kind, path });
  }
  return [...found, files];
}

/** The app the picker shows first: the last one used while it is still here, else the first editor, else the file manager. */
export function chooseApp<A extends OpenApp>(apps: readonly A[], last: string | null): A {
  const app = apps.find((a) => a.id === last) ?? apps.find((a) => a.kind === 'editor') ?? apps.find((a) => a.kind === 'files');
  if (!app) throw new Error('No app to open the folder in.');
  return app;
}

/** How to open `folder` in `app`: `open -a <app> <folder>` on a Mac, or the file manager's own open (null). */
export const openCommand = (app: OpenApp, folder: string): { file: string; args: string[] } | null =>
  app.kind === 'files' || !app.path ? null : { file: '/usr/bin/open', args: ['-a', app.path, folder] };
