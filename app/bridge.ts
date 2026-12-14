// The typed bridge between the renderer and the main process (window.skiller). Types only.
import type { AppUpdateView } from '../src/app-updates.ts';
import type { SkillerApi } from '../src/engine/types.ts';

export type SkillerBridge = {
  /** The engine (src/engine), through one IPC channel (app/main/router.ts). */
  api: SkillerApi;
  /** The team server's events, followed by the main process: `listener` runs when the team or its status changes. */
  team: {
    subscribe(listener: () => void): () => void;
  };
  /** In-app updates (app/main/app-updater.ts). Each call returns the updater's state after it. */
  appUpdate: {
    view(): Promise<AppUpdateView>;
    check(): Promise<AppUpdateView>;
    download(): Promise<AppUpdateView>;
    cancel(): Promise<AppUpdateView>;
    install(): Promise<AppUpdateView>;
    openInstaller(): Promise<AppUpdateView>;
    /** Calls `listener` on every change; returns the unsubscribe. */
    subscribe(listener: (view: AppUpdateView) => void): () => void;
    /** The sidebar card dismissed last (`noticeKey` in shell/update.logic.ts), kept across launches. */
    dismissed(): Promise<string | null>;
    dismiss(key: string): Promise<void>;
    /** Calls `listener` when a click on an update notification asks for Settings › General; returns the unsubscribe. */
    onOpen(listener: () => void): () => void;
  };
};

export const CHANNELS = {
  /** Renderer → main: one SkillerApi call, `(method, args)`. */
  api: 'skiller:api',
  updateView: 'skiller:update:view',
  updateCheck: 'skiller:update:check',
  updateDownload: 'skiller:update:download',
  updateCancel: 'skiller:update:cancel',
  updateInstall: 'skiller:update:install',
  updateOpenInstaller: 'skiller:update:open-installer',
  updateDismissed: 'skiller:update:dismissed',
  updateDismiss: 'skiller:update:dismiss',
  /** Main → renderer: an update notification was clicked; show Settings › General. */
  updateOpen: 'skiller:update:open',
  /** Main → renderer: the updater's state changed. */
  updateChanged: 'skiller:update:changed',
  /** Main → renderer: the team (or the connection to it) changed; read teamView again. */
  teamChanged: 'skiller:team:changed',
} as const;
