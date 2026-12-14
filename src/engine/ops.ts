// Runs one planned operation on disk, and builds the operation that reverses it. Every path must sit inside home.
// Nothing is deleted outright: folders go to the Trash (after a backup copy for Undo), and only links Skiller can
// see still point where the plan said are removed.
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { filesApp } from './editors.logic.ts';
import type { EditorApp, Op } from './types.ts';

/** What the app's host does for the engine: the Trash, and the apps a folder can open in. */
export type Host = {
  /** Moves `path` to the Trash. On a Mac, Electron's `shell.trashItem`. */
  trash(path: string): Promise<void>;
  /** The apps on this machine a folder can open in, in the picker's order, the file manager last (editors.logic.ts). */
  apps(): Promise<EditorApp[]>;
  /** Opens the folder `path` in `app`, one of `apps()`. */
  open(app: EditorApp, path: string): Promise<void>;
};

/** A host for tests and headless use: the Trash is `<home>/.Trash`, the file manager is the only app, and opening does nothing. */
export function homeTrashHost(home: string): Host {
  return {
    trash: async (path) => {
      const trash = join(home, '.Trash');
      mkdirSync(trash, { recursive: true });
      let dest = join(trash, basename(path));
      for (let n = 2; lstatOrNull(dest); n++) dest = join(trash, `${basename(path)} ${n}`);
      renameSync(path, dest);
    },
    apps: async () => [{ ...filesApp(process.platform), icon: null }],
    open: async () => {},
  };
}

export const lstatOrNull = (path: string): ReturnType<typeof lstatSync> | null => {
  try { return lstatSync(path); } catch { return null; }
};

/** The paths an operation writes or removes. */
const touched = (op: Op): string[] => {
  switch (op.kind) {
    case 'move': return [op.from, op.path];
    case 'skip':
    case 'record': return [];
    case 'copy-dir':
    case 'write-file':
    case 'link':
    case 'unlink':
    case 'trash':
    case 'restore': return [op.path];
  }
};

/** What running an operation left behind for Undo: a backup of what it replaced, or the folder it created. */
export type Trace = { backup?: string; created?: string };

/** Runs `op`. Throws with a sentence when it can't, and leaves the disk as it was. */
export async function runOp(op: Op, ctx: { home: string; host: Host; backup: string }): Promise<Trace> {
  // Home may sit behind a link (/tmp is /private/tmp): either spelling counts as inside it.
  const roots = [resolve(ctx.home) + sep, realpathSync(ctx.home) + sep];
  for (const p of touched(op)) if (!roots.some((root) => resolve(p).startsWith(root))) throw new Error(`${p} is outside your home folder; Skiller won't touch it.`);
  switch (op.kind) {
    case 'skip':
    case 'record':
      return {};
    case 'copy-dir': {
      if (lstatOrNull(op.path)) throw new Error(`${op.path} already exists; Skiller won't overwrite it.`);
      mkdirSync(dirname(op.path), { recursive: true });
      // Links are never copied: a skill from a repository can't point outside its own folder.
      cpSync(op.from, op.path, { recursive: true, filter: (src) => !lstatSync(src).isSymbolicLink() && basename(src) !== '.git' });
      return { created: op.path };
    }
    case 'write-file': {
      const before = lstatOrNull(op.path);
      if (before && !before.isFile()) throw new Error(`${op.path} is not a file.`);
      // A new skill's folder: Undo moves the whole folder to the Trash, not just the file.
      const created = before ? undefined : lstatOrNull(dirname(op.path)) ? op.path : dirname(op.path);
      let backup: string | undefined;
      if (before) {
        mkdirSync(dirname(ctx.backup), { recursive: true });
        writeFileSync(ctx.backup, readFileSync(op.path));
        backup = ctx.backup;
      }
      mkdirSync(dirname(op.path), { recursive: true });
      writeFileSync(op.path, op.content);
      return { ...(backup ? { backup } : {}), ...(created ? { created } : {}) };
    }
    case 'link': {
      if (lstatOrNull(op.path)) throw new Error(`Something is already at ${op.path}; Skiller won't overwrite it.`);
      mkdirSync(dirname(op.path), { recursive: true });
      symlinkSync(op.to, op.path);
      return {};
    }
    case 'unlink': {
      const stat = lstatOrNull(op.path);
      if (!stat) throw new Error(`${op.path} is already gone.`);
      if (!stat.isSymbolicLink() || readlinkSync(op.path) !== op.to) throw new Error(`${op.path} changed since the plan: it no longer links to ${op.to}. Left alone.`);
      unlinkSync(op.path);
      return {};
    }
    case 'trash': {
      if (!lstatOrNull(op.path)) throw new Error(`${op.path} is already gone.`);
      mkdirSync(dirname(ctx.backup), { recursive: true });
      cpSync(op.path, ctx.backup, { recursive: true, verbatimSymlinks: true });
      await ctx.host.trash(op.path);
      return { backup: ctx.backup };
    }
    case 'move': {
      if (!lstatOrNull(op.from)) throw new Error(`${op.from} is gone.`);
      if (lstatOrNull(op.path)) throw new Error(`Something is already at ${op.path}; Skiller won't overwrite it.`);
      mkdirSync(dirname(op.path), { recursive: true });
      renameSync(op.from, op.path);
      return {};
    }
    case 'restore': {
      if (lstatOrNull(op.path)) throw new Error(`Something is already at ${op.path}; Skiller won't overwrite it.`);
      if (!existsSync(op.from)) throw new Error('The backup for this step is gone.');
      mkdirSync(dirname(op.path), { recursive: true });
      cpSync(op.from, op.path, { recursive: true, verbatimSymlinks: true });
      return {};
    }
  }
}

/** The operation that reverses `op`, given what running it left behind. Null when there is nothing to reverse. */
export function inverse(op: Op, trace: Trace): Op | null {
  switch (op.kind) {
    case 'copy-dir': return { kind: 'trash', path: trace.created ?? op.path };
    case 'write-file':
      if (trace.backup) return { kind: 'write-file', path: op.path, content: readFileSync(trace.backup, 'utf8') };
      return { kind: 'trash', path: trace.created ?? op.path };
    case 'link': return { kind: 'unlink', path: op.path, to: op.to };
    case 'unlink': return { kind: 'link', path: op.path, to: op.to };
    case 'trash': return trace.backup ? { kind: 'restore', from: trace.backup, path: op.path } : null;
    case 'move': return { kind: 'move', from: op.path, path: op.from };
    case 'restore': return { kind: 'trash', path: op.path };
    case 'skip':
    case 'record': return null;
  }
}
