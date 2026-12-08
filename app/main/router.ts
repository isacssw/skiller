// The one IPC channel between the window and the engine: `skiller:api` carries a method name and its arguments.
// The name is checked against SkillerApi's method list before anything runs, so nothing else on the engine is
// reachable. No Electron import: tests register it on a fake ipcMain.
import { isApiMethod, type SkillerApi } from '../../src/engine/types.ts';
import { CHANNELS } from '../bridge.ts';

/** The part of `ipcMain` this needs. */
type IpcMainLike = { handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void };

/** Runs `api[method](...args)` when `method` is an API method and `args` a list; throws otherwise. */
async function callApi(api: SkillerApi, method: unknown, args: unknown): Promise<unknown> {
  if (!isApiMethod(method)) throw new Error(`Not a Skiller API method: ${String(method)}`);
  if (!Array.isArray(args)) throw new Error('API arguments must be a list.');
  const fn: unknown = Reflect.get(api, method);
  if (typeof fn !== 'function') throw new Error(`Not a Skiller API method: ${method}`);
  return Reflect.apply(fn, api, args) as unknown;
}

export function registerApi(ipc: IpcMainLike, api: SkillerApi): void {
  ipc.handle(CHANNELS.api, (_event, method, args) => callApi(api, method, args));
}
