/**
 * Type guards for JSON read from files and the network, as in Serra (src/lib/guards.ts there). Every such read goes
 * through a guard instead of an `as T` cast, so a malformed or old-shape file is rejected where it is read.
 */
import { existsSync, readFileSync } from 'node:fs';

type Guard<T> = (value: unknown) => value is T;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isString = (value: unknown): value is string => typeof value === 'string';

export const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';

/** A finite number. */
export const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export const isStringOrNull = (value: unknown): value is string | null => value === null || typeof value === 'string';

/** `undefined` (the key is absent) or a value the guard accepts. */
export const isOptional = <T>(guard: Guard<T>): Guard<T | undefined> =>
  (value: unknown): value is T | undefined => value === undefined || guard(value);

/** A JSON file read through a guard: not there, there but not the expected shape (or not JSON), or the value. */
type JsonFile<T> = { state: 'absent' } | { state: 'invalid' } | { state: 'ok'; value: T };

/** Reads `path` as JSON and checks it with `guard`. Never throws. */
export const readJsonFile = <T>(path: string, guard: Guard<T>): JsonFile<T> => {
  if (!existsSync(path)) return { state: 'absent' };
  let value: unknown;
  try { value = JSON.parse(readFileSync(path, 'utf8')) as unknown; } catch { return { state: 'invalid' }; }
  return guard(value) ? { state: 'ok', value } : { state: 'invalid' };
};

/** `readJsonFile` for readers that treat a broken file like a missing one: the value, or null. */
export const readJsonOrNull = <T>(path: string, guard: Guard<T>): T | null => {
  const file = readJsonFile(path, guard);
  return file.state === 'ok' ? file.value : null;
};
