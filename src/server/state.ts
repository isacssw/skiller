// What the team server keeps about itself and the devices that may reach it, ported from Serra's gateway state and
// changed for Skiller: a paired device belongs to a member (plan section 1: a device is not a member). All under
// `<home>/.skiller/server/`, private to the server's user (mode 600):
//
//   server.json            { id, team }: who this server is
//   devices.json           the paired devices: id, name, member, when added, and a hash of each one's token (never the token)
//   gateway/cert.pem       the gateway's self-signed certificate, pinned by each Mac at pairing
//   gateway/key.pem        its key
//   gateway/pairing.json   the open pairing: the member it is for, a hash of its code, when it ends and the tries left
//   gateway/gateway.json   where the running gateway listens, for `skiller server pair`
//
// Codes are 6 characters, single use, 10 minutes and 5 tries. Device tokens are 32 random bytes; only their SHA-256
// is stored, and a revoked device is refused on its next call. Nothing here is ever logged.
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isNumber, isRecord, isString, readJsonOrNull } from '../lib/guards.ts';
import { certFingerprint, certMatchesKey, selfSignedCert } from './cert.ts';
import { pairingWords } from './words.ts';

export const DEFAULT_PORT = 47_830;
export const PAIRING_MINUTES = 10;
const PAIRING_TRIES = 5;
/** No 0/O, 1/I/L: a code is read off one screen and typed on another. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;

export const serverDir = (home: string): string => join(home, '.skiller/server');
const gatewayDir = (home: string): string => join(serverDir(home), 'gateway');

/** Writes a private file (mode 600) through a temp file and a rename. */
export function writePrivate(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, path);
}

/** A short exclusive lock, so the gateway and the CLI never lose each other's change to the same file (from Serra). */
export function withLock<T>(path: string, work: () => T, timeoutMs = 3000): T {
  const lock = `${path}.lock`;
  const mine = `${process.pid}:${randomBytes(8).toString('hex')}`;
  const until = Date.now() + timeoutMs;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  for (;;) {
    try {
      const fd = openSync(lock, 'wx', 0o600);
      try { writeFileSync(fd, mine); } finally { closeSync(fd); }
      break;
    } catch (error) {
      if (!isRecord(error) || error.code !== 'EEXIST') throw error;
      // A lock older than 10 seconds belongs to a process that died holding it.
      try { if (Date.now() - statSync(lock).mtimeMs > 10_000) rmSync(lock, { force: true }); } catch { /* gone already */ }
      if (Date.now() > until) throw new Error(`Busy: ${path}. Try again.`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try { return work(); } finally {
    try { if (readFileSync(lock, 'utf8') === mine) rmSync(lock, { force: true }); } catch { /* gone already */ }
  }
}

// --- Identity

export type ServerIdentity = { id: string; team: string };

const isIdentity = (v: unknown): v is ServerIdentity => isRecord(v) && isString(v.id) && /^s_[a-z0-9]{6,16}$/.test(v.id) && isString(v.team);

/** This server's identity, or null before `skiller server init`. */
export const readIdentity = (home: string): ServerIdentity | null => readJsonOrNull(join(serverDir(home), 'server.json'), isIdentity);

export function createIdentity(home: string, team: string): ServerIdentity {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const identity = { id: `s_${Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join('')}`, team };
  writePrivate(join(serverDir(home), 'server.json'), `${JSON.stringify(identity, null, 2)}\n`);
  return identity;
}

/** The gateway's certificate and key, made once. A key that no longer matches its certificate makes a new pair. */
export function gatewayCert(home: string, name: string): { cert: string; key: string; fingerprint: string } {
  const certPath = join(gatewayDir(home), 'cert.pem');
  const keyPath = join(gatewayDir(home), 'key.pem');
  if (existsSync(certPath) && existsSync(keyPath)) {
    const cert = readFileSync(certPath, 'utf8');
    const key = readFileSync(keyPath, 'utf8');
    if (certMatchesKey(cert, key)) return { cert, key, fingerprint: certFingerprint(cert) };
  }
  const made = selfSignedCert(name);
  writePrivate(keyPath, made.key);
  writePrivate(certPath, made.cert);
  return { ...made, fingerprint: certFingerprint(made.cert) };
}

// --- Pairing codes, one member at a time

type PairingFile = { member: string; salt: string; hash: string; expiresAt: string; triesLeft: number; pairedDevice?: string };

const isPairing = (v: unknown): v is PairingFile =>
  isRecord(v) && isString(v.member) && isString(v.salt) && isString(v.hash) && isString(v.expiresAt) && isNumber(v.triesLeft)
  && (v.pairedDevice === undefined || isString(v.pairedDevice));

const pairingPath = (home: string): string => join(gatewayDir(home), 'pairing.json');

/** `K7Q4MX` as people read it: `K7Q-4MX`. */
export const formatCode = (code: string): string => `${code.slice(0, 3)}-${code.slice(3)}`;

/** What someone typed, as a code: capitals, without spaces or dashes. */
const normalizeCode = (typed: string): string => typed.toUpperCase().replace(/[\s-]/g, '');

const codeHash = (salt: string, code: string): string => createHmac('sha256', Buffer.from(salt, 'hex')).update(code).digest('hex');

/** Opens a pairing for `member`: a new code that replaces any other, valid for 10 minutes and 5 tries. */
export function openPairing(home: string, member: string, now = new Date()): string {
  const code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
  const salt = randomBytes(16).toString('hex');
  const file: PairingFile = { member, salt, hash: codeHash(salt, code), expiresAt: new Date(now.getTime() + PAIRING_MINUTES * 60_000).toISOString(), triesLeft: PAIRING_TRIES };
  withLock(pairingPath(home), () => writePrivate(pairingPath(home), JSON.stringify(file)));
  return code;
}

export const closePairing = (home: string): void => { withLock(pairingPath(home), () => rmSync(pairingPath(home), { force: true })); };

export type PairingState = { state: 'open'; member: string; expiresAt: string; triesLeft: number } | { state: 'paired'; member: string; device: string } | { state: 'closed' };

export function pairingState(home: string, now = new Date()): PairingState {
  const file = readJsonOrNull(pairingPath(home), isPairing);
  if (!file) return { state: 'closed' };
  if (file.pairedDevice) return { state: 'paired', member: file.member, device: file.pairedDevice };
  if (file.triesLeft <= 0 || Date.parse(file.expiresAt) <= now.getTime()) return { state: 'closed' };
  return { state: 'open', member: file.member, expiresAt: file.expiresAt, triesLeft: file.triesLeft };
}

export type CodeCheck = { ok: true; member: string } | { ok: false; reason: 'wrong'; triesLeft: number } | { ok: false; reason: 'locked' | 'expired' };

/**
 * Checks a typed code against the open pairing. A wrong code uses a try; the fifth wrong one, or the time running
 * out, ends the pairing. A right one ends it too: codes are single use. Returns the member the code was for.
 */
export const useCode = (home: string, typed: string, device: string, now = new Date()): CodeCheck => withLock(pairingPath(home), () => {
  const file = readJsonOrNull(pairingPath(home), isPairing);
  if (!file || file.pairedDevice) return { ok: false, reason: 'expired' };
  if (Date.parse(file.expiresAt) <= now.getTime()) return { ok: false, reason: 'expired' };
  if (file.triesLeft <= 0) return { ok: false, reason: 'locked' };
  const expected = Buffer.from(file.hash, 'hex');
  const given = Buffer.from(codeHash(file.salt, normalizeCode(typed).slice(0, 32)), 'hex');
  if (expected.length === given.length && timingSafeEqual(expected, given)) {
    writePrivate(pairingPath(home), JSON.stringify({ ...file, triesLeft: 0, pairedDevice: cleanDeviceName(device) }));
    return { ok: true, member: file.member };
  }
  const triesLeft = file.triesLeft - 1;
  writePrivate(pairingPath(home), JSON.stringify({ ...file, triesLeft }));
  return triesLeft > 0 ? { ok: false, reason: 'wrong', triesLeft } : { ok: false, reason: 'locked' };
});

/** The three words for this server's certificate and a code, as `skiller server pair` shows them. */
export const serverWords = (home: string, team: string, code: string): [string, string, string] => pairingWords(gatewayCert(home, team).fingerprint, code);

// --- Devices: each one belongs to a member

type StoredDevice = { id: string; name: string; member: string; addedAt: string; tokenHash: string };
/** A paired device as people see it: never its token or hash. */
export type DeviceView = { id: string; name: string; member: string; addedAt: string };

const isDevice = (v: unknown): v is StoredDevice =>
  isRecord(v) && isString(v.id) && isString(v.name) && isString(v.member) && isString(v.addedAt) && isString(v.tokenHash);
const isDevices = (v: unknown): v is unknown[] => Array.isArray(v);

const devicesPath = (home: string): string => join(serverDir(home), 'devices.json');
const readDevices = (home: string): StoredDevice[] => (readJsonOrNull(devicesPath(home), isDevices) ?? []).filter(isDevice);
const writeDevices = (home: string, devices: StoredDevice[]): void => writePrivate(devicesPath(home), `${JSON.stringify(devices, null, 2)}\n`);
const tokenHash = (token: string): string => createHash('sha256').update(token).digest('hex');
const view = (d: StoredDevice): DeviceView => ({ id: d.id, name: d.name, member: d.member, addedAt: d.addedAt });

/** A device's name as it is kept and shown: printable, one line, at most 40 characters. */
const cleanDeviceName = (name: unknown): string => {
  const clean = (typeof name === 'string' ? name : '').replace(/[^\p{L}\p{N} ._'’()-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return clean || 'A Mac';
};

/** Adds a device for `member` and returns it with its token, the only time the token exists in the clear here. */
export function addDevice(home: string, member: string, name: string, now = new Date()): { device: DeviceView; token: string } {
  const token = `skt_${randomBytes(32).toString('base64url')}`;
  const stored: StoredDevice = { id: `d_${randomBytes(6).toString('hex')}`, name: cleanDeviceName(name), member, addedAt: now.toISOString(), tokenHash: tokenHash(token) };
  withLock(devicesPath(home), () => writeDevices(home, [...readDevices(home), stored]));
  return { device: view(stored), token };
}

/** The device a token belongs to, or null: unknown, malformed and revoked tokens alike. Reads the file each time. */
export function deviceForToken(home: string, token: string | undefined): DeviceView | null {
  if (!token || !/^skt_[\w-]{43}$/.test(token)) return null;
  const given = Buffer.from(tokenHash(token), 'hex');
  const found = readDevices(home).find((d) => {
    const stored = Buffer.from(d.tokenHash, 'hex');
    return stored.length === given.length && timingSafeEqual(stored, given);
  });
  return found ? view(found) : null;
}

export const listDevices = (home: string): DeviceView[] => readDevices(home).map(view);

/** Removes a device by id. Its token stops working on its next call. */
export const revokeDevice = (home: string, id: string): DeviceView => withLock(devicesPath(home), () => {
  const devices = readDevices(home);
  const target = devices.find((d) => d.id === id);
  if (!target) throw new Error(`No device ${id}. See skiller server devices.`);
  writeDevices(home, devices.filter((d) => d.id !== id));
  return view(target);
});

/** Removes every device of a member (the member left the team). */
export const revokeMemberDevices = (home: string, member: string): number => withLock(devicesPath(home), () => {
  const devices = readDevices(home);
  writeDevices(home, devices.filter((d) => d.member !== member));
  return devices.filter((d) => d.member === member).length;
});

// --- The running gateway, so `skiller server pair` knows where it listens

export type GatewayRuntime = { pid: number; port: number; addresses: string[]; startedAt: string };

const isRuntime = (v: unknown): v is GatewayRuntime =>
  isRecord(v) && isNumber(v.pid) && isNumber(v.port) && Array.isArray(v.addresses) && v.addresses.every(isString) && isString(v.startedAt);

const runtimePath = (home: string): string => join(gatewayDir(home), 'gateway.json');

export const writeRuntime = (home: string, runtime: GatewayRuntime): void => writePrivate(runtimePath(home), JSON.stringify(runtime));

export const clearRuntime = (home: string, pid = process.pid): void => {
  if (readJsonOrNull(runtimePath(home), isRuntime)?.pid === pid) rmSync(runtimePath(home), { force: true });
};

/** The gateway running now, or null when none is (its process is gone). */
export function runningGateway(home: string): GatewayRuntime | null {
  const runtime = readJsonOrNull(runtimePath(home), isRuntime);
  if (!runtime) return null;
  try { process.kill(runtime.pid, 0); return runtime; } catch { return null; }
}
