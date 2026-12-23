// Takes credentials out of text from the session logs, before an agent reads it and before it is written to disk. It
// knows common keys, tokens and passwords by their shape or by the name beside them. It can't know them all.
//
// Every pattern is linear on a long word (each open-ended part is bounded, or runs only where a fixed word was found):
// a log holds lines of any length, and this runs in the app's main process.

import { isString } from '../lib/guards.ts';

const HIDDEN = '[redacted]';
/** Where a key may start: not inside a word, but right after a JSON-escaped line break (`\n`) is a start. */
const START = String.raw`(?:(?<![A-Za-z0-9_])|(?<=\\[nrt]))`;
const shape = (body: string): RegExp => new RegExp(`${START}${body}`, 'g');

/** Between a name and its value: `=`, `:`, `=>`, with the name's closing quote, JSON-escaped or not. */
const TO = String.raw`\\{0,3}["']?\s{0,4}(?:[=:]>?|:=)\s{0,4}`;
/** A quoted value, its closing quote cut off or not, or one word. */
const VALUE = String.raw`\\{1,3}["'][^"'\n]*["']?|"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|[^\s"',;]+`;
/** What code and prose put where a password would go: `password: string`, `password: must be 8 characters`, `password == null`. */
const NO_SECRET = String.raw`(?!=|["']?(?:(?:string|str|null|none|undefined|true|false|yes|no|number|boolean|required|optional|missing|invalid|incorrect|\d{1,3})(?![\w!@#$%^&*+~-])|(?:must|should|cannot|may|needs|has|is|was)\s{1,4}[a-z]))`;

const SHAPES: RegExp[] = [
  // A private key's end may be cut off by the log: everything after its first line goes.
  /-----BEGIN [A-Z0-9 ]{0,40}KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,40}KEY(?: BLOCK)?-----|$)/g,
  // Not `pk_user_organization_id` or `sk-learn-pipeline`: words, where a key has a long run of letters or digits.
  shape(String.raw`(?!(?:sk|rk|pk)(?:[-_](?:[A-Z]?[a-z]{1,14}|\d{1,2})){1,20}(?![A-Za-z0-9_-]))(?:sk|rk|pk)[-_][A-Za-z0-9_-]{16,}`),
  shape(String.raw`(?:gh[pousr]|npm|hf|gsk|whsec|shp(?:at|ca|pa|ss)|sbp|lin_api|do[opr]_v1)_[A-Za-z0-9+/=]{16,}`),
  shape(String.raw`github_pat_[A-Za-z0-9_]{16,}`),
  shape(String.raw`(?:glpat|pypi)-[A-Za-z0-9_-]{16,}`),
  shape(String.raw`(?:xox[a-z]|xapp)-[A-Za-z0-9-]{8,}`),
  shape(String.raw`(?:AKIA|ASIA)[A-Z0-9]{12,}`),
  shape(String.raw`AIza[A-Za-z0-9_-]{30,}`),
  shape(String.raw`ya29\.[A-Za-z0-9_-]{10,}`),
  shape(String.raw`SG\.[A-Za-z0-9_-]{10,100}\.[A-Za-z0-9_-]{10,}`),
  shape(String.raw`AGE-SECRET-KEY-[A-Z0-9-]{10,}`),
  shape(String.raw`eyJ[A-Za-z0-9_-]{8,2000}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*`),
];

/** `user:password`, as `Basic` sends it. "Basic functionality" is not one. */
const isBasic = (text: string): boolean => /^[\x20-\x7e]*:[\x20-\x7e]*$/.test(Buffer.from(text, 'base64').toString('latin1'));

/** `API_TOKEN=…` hides any value; with a space or a colon it may be prose or code, so only one that looks like a key goes. */
function named(all: string, name: string, value: string): string {
  const bare = value.replace(/^[\\"']+|[\\"']+$/g, '');
  const word = name.replace(/[\s\\"'=:>]+$/, '');
  // maxTokens=200000, tokenCount = 1234567890: a count, unless the name itself says it is the key.
  if (/^\d[\d_.,]*k?$/i.test(bare) && !/(?:secret|token|key)$/i.test(word)) return all;
  const env = /[^\s=:]=$/.test(name);
  const hide = env ? bare.length >= 6 : bare.length >= 8 && !/\s/.test(bare) && (value !== bare || /\d/.test(bare));
  return hide ? `${name}${HIDDEN}` : all;
}

const NAMED: [RegExp, string | ((all: string, before: string, value: string) => string)][] = [
  [new RegExp(`(${START}authorization${TO}\\\\{0,3}["']?(?:bearer|basic|token|apikey|key|digest)\\s{1,4})([^\\s"'\\\\,;]+)`, 'gi'), `$1${HIDDEN}`],
  [new RegExp(`(${START}authorization${TO}\\\\{0,3}["']?)(?=[^\\s"'\\\\,;]{0,200}\\d)([^\\s"'\\\\,;]{12,})`, 'gi'), `$1${HIDDEN}`],
  [/\b((?:[Bb]earer|BEARER)\s{1,4})(?=[A-Za-z0-9._~+/=-]{0,200}(?:\d|[a-z][A-Z]))([A-Za-z0-9._~+/=-]{12,})/g, `$1${HIDDEN}`],
  [/\b(Basic\s{1,4})([A-Za-z0-9+/]{8,}={0,2})/gi, (all, before, value) => (isBasic(value) ? `${before}${HIDDEN}` : all)],
  // https://user:secret@host, redis://:secret@host
  [/(\/\/[^\s/:@]{0,200}:)([^\s/@]+)@/g, `$1${HIDDEN}@`],
  [/(\bhooks\.slack\.com\/(?:services|workflows|triggers)\/|\bdiscord(?:app)?\.com\/api\/webhooks\/)([\w/-]+)/gi, `$1${HIDDEN}`],
  [/(\bcurl\b[^\n|;]{0,2000}?\s(?:-u|--user|--proxy-user)(?:=|\s{0,4})["']?[^\s:"']{1,200}:)([^\s"']+)/g, `$1${HIDDEN}`],
  // password=…, DB_PASSWORD: "…", {\"password\": \"…\"}
  [new RegExp(`((?:password|passwd|passphrase)${TO})${NO_SECRET}(${VALUE})`, 'gi'), `$1${HIDDEN}`],
  // password == "…": what it is compared with, when that is written out
  [/((?:password|passwd|passphrase)["']?\s{0,4}[!=]={1,2}\s{0,4})("(?:[^"\\\n]|\\.)+"?|'(?:[^'\\\n]|\\.)+'?)/gi, `$1${HIDDEN}`],
  // DB_PASS=…, MYSQL_PWD=…; PWD= alone is a folder, and "pass: 12" a count.
  [new RegExp(`((?:[_-]pass|[_-]pwd|(?<![\\w-])pass)(?:\\\\{0,3}["']\\s{0,4}[=:]\\s{0,4}|=))${NO_SECRET}(${VALUE})`, 'gi'), `$1${HIDDEN}`],
  // --password …, --token …
  [new RegExp(`(\\s--?(?:password|passwd|pass|token|secret|api-?key)\\s{1,4})(?!-|<)(${VALUE})`, 'gi'), `$1${HIDDEN}`],
  // --token=…, "api_key": "…", AccountKey=…
  [new RegExp(`((?:secret|token|credential|(?:api|access|private|account|signing|encryption)[_-]?key)[\\w-]{0,40}${TO})(${VALUE})`, 'gi'), named],
];

/** A private key whose first line was cut off: what comes before its last line goes. */
function keyTail(text: string): string {
  const end = text.search(/-----END [A-Z0-9 ]{0,40}KEY/);
  if (end < 0) return text;
  let from = end;
  while (from > 0 && /[A-Za-z0-9+/=\r\n\\]/.test(text.charAt(from - 1))) from--;
  return `${text.slice(0, from)}${HIDDEN}${text.slice(end)}`;
}

/** The text with common credentials taken out: what goes to an agent, and what is written to disk. */
export function redact(text: string): string {
  let out = text;
  for (const s of SHAPES) out = out.replace(s, HIDDEN);
  out = keyTail(out);
  for (const [s, to] of NAMED) out = isString(to) ? out.replace(s, to) : out.replace(s, to);
  return out;
}
