// Open in: which apps are found on a Mac (a fake filesystem), which one the picker shows first, and how one opens.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { appGroups, appInitial, changesMoved, stillLooking } from '../app/renderer/ui/open-in.logic.ts';
import { chooseApp, detectApps, openCommand } from '../src/engine/editors.logic.ts';

const mac = (paths: string[]) => detectApps({ platform: 'darwin', userHome: '/Users/you', exists: (p) => paths.includes(p) });

describe('Open in: the apps on this Mac', () => {
  test('apps in /Applications, ~/Applications and Terminal in Utilities, in the picker order, Finder last', () => {
    const apps = mac(['/Applications/Zed.app', '/Users/you/Applications/Cursor.app', '/System/Applications/Utilities/Terminal.app', '/Applications/Ghostty.app', '/Applications/Notes.app']);
    assert.deepEqual(apps.map((a) => [a.id, a.name, a.kind, a.path]), [
      ['cursor', 'Cursor', 'editor', '/Users/you/Applications/Cursor.app'],
      ['zed', 'Zed', 'editor', '/Applications/Zed.app'],
      ['terminal', 'Terminal', 'terminal', '/System/Applications/Utilities/Terminal.app'],
      ['ghostty', 'Ghostty', 'terminal', '/Applications/Ghostty.app'],
      ['finder', 'Finder', 'files', null],
    ]);
  });

  test('an app with more than one bundle name is found by any; VS Code and its Insiders build are two apps', () => {
    const apps = mac(['/Applications/IntelliJ IDEA CE.app', '/Applications/Visual Studio Code.app', '/Applications/Visual Studio Code - Insiders.app']);
    assert.deepEqual(apps.map((a) => a.name), ['VS Code', 'VS Code Insiders', 'IntelliJ IDEA', 'Finder']);
  });

  test('nothing installed: Finder alone; off a Mac: the file manager alone', () => {
    assert.deepEqual(mac([]).map((a) => a.id), ['finder']);
    assert.deepEqual(detectApps({ platform: 'linux', userHome: '/home/you', exists: () => true }).map((a) => a.name), ['Files']);
  });

  test('SKILLER_EDITORS names the apps instead of looking, known ids only, Finder still last', () => {
    const apps = detectApps({ platform: 'darwin', userHome: '/Users/you', exists: () => true, stub: 'vscode, cursor,nope' });
    assert.deepEqual(apps.map((a) => [a.id, a.path]), [['cursor', null], ['vscode', null], ['finder', null]]);
    assert.deepEqual(detectApps({ platform: 'darwin', userHome: '/Users/you', exists: () => true, stub: '' }).map((a) => a.id), ['finder']);
  });
});

describe('Open in: the first choice and the command', () => {
  const apps = mac(['/Applications/Zed.app', '/Applications/Cursor.app', '/Applications/iTerm.app']);
  test('the last one used while it is still here, else the first editor, else Finder', () => {
    assert.equal(chooseApp(apps, 'iterm').id, 'iterm');
    assert.equal(chooseApp(apps, null).id, 'cursor');
    assert.equal(chooseApp(apps, 'windsurf').id, 'cursor');
    assert.equal(chooseApp(mac(['/Applications/iTerm.app']), null).id, 'finder');
  });

  test('an app opens with open -a; Finder through the file manager', () => {
    assert.deepEqual(openCommand(apps[0]!, '/Users/you/.skiller/sources/qa'), { file: '/usr/bin/open', args: ['-a', '/Applications/Cursor.app', '/Users/you/.skiller/sources/qa'] });
    assert.equal(openCommand(apps.at(-1)!, '/Users/you/x'), null);
  });
});

describe('Open in: after opening', () => {
  const app = (id: string, kind: 'editor' | 'terminal' | 'files') => ({ id, name: id, kind, path: null, icon: null });
  test('the menu groups editors, terminals and Finder, leaving out an empty group', () => {
    assert.deepEqual(appGroups([app('zed', 'editor'), app('finder', 'files'), app('cursor', 'editor')]).map((g) => g.map((a) => a.id)), [['zed', 'cursor'], ['finder']]);
    assert.equal(appInitial(' zed'), 'Z');
  });

  test('Skiller looks for changes for five minutes; a second save or a revert refreshes, the same poll changes nothing', () => {
    assert.ok(stillLooking(0, 4 * 60_000));
    assert.ok(!stillLooking(0, 5 * 60_000));
    const files = [{ path: 'SKILL.md', change: 'modified' as const }];
    assert.ok(!changesMoved(undefined, { files: [], revision: 'a' }), 'nothing shows before a file changes');
    assert.ok(changesMoved(undefined, { files, revision: 'b' }), 'the first change shows');
    assert.ok(!changesMoved('b', { files, revision: 'b' }), 'the same poll again changes nothing');
    assert.ok(changesMoved('b', { files, revision: 'c' }), 'a second save to the same file refreshes');
    assert.ok(changesMoved('c', { files: [], revision: 'a' }), 'a revert clears the panel');
  });
});
