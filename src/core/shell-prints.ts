// Which files a shell command shows its reader from the top: `cat a/SKILL.md`, `sed -n 1,80p …`, `head -60 …`. Agents
// open skills this way far more often than with a tool, and the same log is full of commands that only mention one
// (grep, git, a heredoc that writes it), so this reads the command as a shell would instead of matching its text.
// It understands quotes, heredocs, `cd`, variables, `for` loops, groups and pipes; what it can't resolve (`$(…)`, a
// glob) prints nothing.
import { isAbsolute, join, normalize } from 'node:path';

/** Fewer lines than this from the top show the title, not the skill. */
const ENOUGH_LINES = 20;
const ENOUGH_CHARS = 1000;
/** After the frontmatter still reads the skill from its start. */
const TOP_LINES = 10;
/** Loops an agent writes are short; anything longer is not worth following. */
const MAX_LOOP = 60;
/** Commands followed in one line of shell, each turn of a loop counted. */
const MAX_STEPS = 20_000;

type Part = { lit: string } | { variable: string } | { unknown: true };
type Token = { op: string } | { word: Part[]; quoted: boolean } | { redirect: string; target: Part[] };

/** Marks what the command alone can't tell. A path with it in is dropped. */
const UNKNOWN = '\u0000';

function lex(source: string): Token[] {
  const out: Token[] = [];
  const heredocs: { end: string; dash: boolean }[] = [];
  let i = 0;
  let parts: Part[] | null = null;
  let quoted = false;
  let redirect: string | null = null;
  const lit = (text: string): void => {
    parts ??= [];
    const last = parts.at(-1);
    if (last && 'lit' in last) last.lit += text;
    else parts.push({ lit: text });
  };
  const flush = (): void => {
    if (parts) {
      if (redirect !== null) {
        if (redirect.startsWith('<<') && redirect !== '<<<') heredocs.push({ end: parts.map((p) => ('lit' in p ? p.lit : '')).join(''), dash: redirect === '<<-' });
        else out.push({ redirect, target: parts });
        redirect = null;
      } else out.push({ word: parts, quoted });
    }
    parts = null;
    quoted = false;
  };
  /** Skips `$(…)` or `(…)` from the opening bracket; returns the index after the closing one. */
  const skipParens = (from: number): number => {
    let depth = 0;
    let quote = '';
    for (let j = from; j < source.length; j++) {
      const c = source[j];
      if (quote) { if (c === '\\' && quote === '"') j++; else if (c === quote) quote = ''; continue; }
      if (c === '\\') j++;
      else if (c === '"' || c === '\'') quote = c;
      else if (c === '(') depth++;
      else if (c === ')' && --depth === 0) return j + 1;
    }
    return source.length;
  };
  const dollar = (): void => {
    parts ??= [];
    const rest = source.slice(i + 1, i + 80);
    if (rest.startsWith('(')) { parts.push({ unknown: true }); i = skipParens(i + 1); return; }
    const named = /^(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/.exec(rest);
    if (named) { parts.push({ variable: named[1] ?? named[2] ?? '' }); i += 1 + named[0].length; return; }
    if (rest.startsWith('{')) { parts.push({ unknown: true }); const end = source.indexOf('}', i); i = end === -1 ? source.length : end + 1; return; }
    if (/^[0-9@*#?$!-]/.test(rest)) { parts.push({ unknown: true }); i += 2; return; }
    lit('$');
    i += 1;
  };
  while (i < source.length) {
    const c = source[i] ?? '';
    if (c === '\\') { if (source[i + 1] !== '\n') lit(source[i + 1] ?? ''); i += 2; continue; }
    if (c === '\'') { const end = source.indexOf('\'', i + 1); lit(source.slice(i + 1, end === -1 ? source.length : end)); quoted = true; i = end === -1 ? source.length : end + 1; continue; }
    if (c === '"') {
      lit(''); quoted = true; i++;
      while (i < source.length && source[i] !== '"') {
        if (source[i] === '\\') { lit(source[i + 1] ?? ''); i += 2; }
        else if (source[i] === '$') dollar();
        else if (source[i] === '`') { const end = source.indexOf('`', i + 1); (parts ??= []).push({ unknown: true }); i = end === -1 ? source.length : end + 1; }
        else { lit(source[i] ?? ''); i++; }
      }
      i++;
      continue;
    }
    if (c === '$') { dollar(); continue; }
    if (c === '`') { const end = source.indexOf('`', i + 1); (parts ??= []).push({ unknown: true }); i = end === -1 ? source.length : end + 1; continue; }
    if (c === '#' && parts === null) { const end = source.indexOf('\n', i); i = end === -1 ? source.length : end; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { flush(); i++; continue; }
    if (c === '\n') {
      flush();
      out.push({ op: ';' });
      i++;
      // Heredoc bodies are data: what they say about a skill is not a command.
      for (const doc of heredocs.splice(0)) {
        while (i < source.length) {
          const end = source.indexOf('\n', i);
          const line = source.slice(i, end === -1 ? source.length : end);
          i = end === -1 ? source.length : end + 1;
          if ((doc.dash ? line.replace(/^\t+/, '') : line) === doc.end) break;
        }
      }
      continue;
    }
    const redirection = /^(?:&>>?|\d*>>?&?\|?|<<<|<<-?|<)/.exec(source.slice(i, i + 6))?.[0];
    if (redirection && (c === '<' || c === '>' || c === '&' || parts === null)) {
      flush();
      i += redirection.length;
      redirect = redirection;
      continue;
    }
    if (/[;|&()]/.test(c)) {
      flush();
      const two = source.slice(i, i + 2);
      const op = two === '&&' || two === '||' || two === '|&' || two === ';;' ? two : c;
      out.push({ op });
      i += op.length;
      continue;
    }
    lit(c);
    i++;
  }
  flush();
  return out;
}

const lineCount = (args: string[]): number | null => {
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    const n = /^-n?(\d+)$/.exec(a) ?? /^--lines=(\d+)$/.exec(a);
    if (n) return Number(n[1]);
    if ((a === '-n' || a === '--lines') && args[i + 1]) return Number(args[i + 1]);
    const c = /^-c(\d+)$/.exec(a) ?? /^--bytes=(\d+)$/.exec(a);
    const chars = c ? Number(c[1]) : a === '-c' ? Number(args[i + 1]) : null;
    if (chars !== null) return chars >= ENOUGH_CHARS ? ENOUGH_LINES : 0;
  }
  return null;
};

/** Whether a sed script keeps the top of its input. */
function sedKeepsTop(script: string, quiet: boolean): boolean {
  if (!quiet) return !/^\s*\d[\d,$]*d/.test(script) && !/^\s*\/.*d\s*$/.test(script);
  for (const m of script.matchAll(/(?:^|[;\s])(\d+)\s*,\s*(\d+|\$|\/[^/]*\/)\s*p/g)) {
    const from = Number(m[1]);
    const to = /^\d+$/.test(m[2] ?? '') ? Number(m[2]) : Number.MAX_SAFE_INTEGER;
    if (from <= TOP_LINES && to - from >= ENOUGH_LINES - 1) return true;
  }
  return false;
}

/** The files a command prints from the top, or, with no files, whether it passes the top of its input on. */
function reads(name: string, args: string[]): { files: string[]; keeps: boolean } {
  const none = { files: [], keeps: false };
  const plain = args.filter((a) => !a.startsWith('-') || a === '-');
  switch (name) {
    case 'cat': case 'less': case 'more': case 'nl':
      return { files: plain, keeps: true };
    case 'bat': case 'batcat': {
      const range = /(?:^| )(?:-r|--line-range)[ =]?(\d*):?(\d*)(?: |$)/.exec(args.join(' '));
      if (range && (Number(range[1]) > TOP_LINES || (range[2] && Number(range[2]) < ENOUGH_LINES))) return none;
      return { files: plain.filter((a) => !/^\d*:\d*$/.test(a)), keeps: true };
    }
    case 'head':
      return (lineCount(args) ?? 10) >= ENOUGH_LINES ? { files: plain.filter((a) => !/^\d+$/.test(a)), keeps: true } : none;
    case 'tail': {
      const at = args.indexOf('-n');
      return args.includes('-n+1') || (at !== -1 && args[at + 1] === '+1') ? { files: plain.filter((a) => a !== '+1'), keeps: true } : none;
    }
    case 'sed': {
      if (args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))) return none;
      const quiet = args.some((a) => /^-[a-zA-Z]*n/.test(a) || a === '--quiet' || a === '--silent');
      const e = args.findIndex((a) => /^-[nErs]*e$/.test(a));
      const script = e === -1 ? plain[0] ?? '' : args[e + 1] ?? '';
      if (!sedKeepsTop(script, quiet)) return none;
      return { files: e === -1 ? plain.slice(1) : plain.filter((a) => a !== script), keeps: true };
    }
    case 'awk': {
      const top = /^\s*(?:(?:NR\s*>=?\s*[01]\s*&&\s*)?NR\s*<=?\s*(\d+)|1|\{\s*print\s*(?:\$0)?\s*\})\s*(?:\{\s*print\s*(?:\$0)?\s*\})?\s*$/.exec(plain[0] ?? '');
      return top && Number(top[1] ?? ENOUGH_LINES) >= ENOUGH_LINES ? { files: plain.slice(1), keeps: true } : none;
    }
    // Drops some lines (blank ones, say) and shows the rest.
    case 'grep': case 'egrep': case 'rg':
      return { files: [], keeps: args.some((a) => /^-[a-zA-Z]*v[a-zA-Z]*$/.test(a)) && !args.some((a) => /^-[a-zA-Z]*[clqo][a-zA-Z]*$/.test(a)) };
    case 'tee': case 'tr': case 'fold': case 'expand': case 'cut':
      return { files: [], keeps: true };
    default: return none;
  }
}

const RESERVED = new Set(['then', 'else', 'elif', 'fi', 'do', 'done', 'esac', 'if', 'while', 'until', '!', 'time', 'in']);
const PREFIXES = new Set(['command', 'builtin', 'sudo', 'exec', 'nohup']);

class Reader {
  readonly prints: string[] = [];
  private pos = 0;
  private steps = 0;
  private readonly tokens: Token[];
  private readonly vars: Map<string, string>;
  private readonly home: string;
  private cwd: string | null;

  constructor(source: string, cwd: string | null, home: string) {
    this.tokens = lex(source);
    this.cwd = cwd;
    this.home = home;
    this.vars = new Map([['HOME', home], ['PWD', cwd ?? UNKNOWN]]);
  }

  private bare(at = this.pos): string | null {
    const t = this.tokens[at];
    return t && 'word' in t && !t.quoted && t.word.length === 1 && t.word[0] && 'lit' in t.word[0] ? t.word[0].lit : null;
  }

  private op(at = this.pos): string | null {
    const t = this.tokens[at];
    return t && 'op' in t ? t.op : null;
  }

  private text(parts: Part[]): string {
    return parts.map((p) => ('lit' in p ? p.lit : 'variable' in p ? this.vars.get(p.variable) ?? UNKNOWN : UNKNOWN)).join('');
  }

  /** A word's values: `~`, variables, and one level of `{a,b}`. */
  private expand(token: { word: Part[]; quoted: boolean }): string[] {
    let text = this.text(token.word);
    if (!token.quoted && (text === '~' || text.startsWith('~/'))) text = this.home + text.slice(1);
    const brace = token.quoted ? null : /^([^{}]*)\{([^{}]*,[^{}]*)\}([^{}]*)$/.exec(text);
    if (brace) return (brace[2] ?? '').split(',').map((v) => `${brace[1] ?? ''}${v}${brace[3] ?? ''}`);
    // An unquoted variable that holds several words is several words.
    return !token.quoted && token.word.some((p) => 'variable' in p) ? text.split(/\s+/).filter(Boolean) : [text];
  }

  resolve(path: string): string | null {
    if (path.includes(UNKNOWN) || /[*?[]/.test(path)) return null;
    if (isAbsolute(path)) return normalize(path);
    return this.cwd === null ? null : normalize(join(this.cwd, path));
  }

  list(until: string[] = []): void {
    while (this.pos < this.tokens.length) {
      if (++this.steps > MAX_STEPS) throw new Error('Too much to follow.');
      const op = this.op();
      if (op !== null && until.includes(op)) return;
      const word = this.bare();
      if (word !== null && until.includes(word)) return;
      if (op !== null && op !== '(') { this.pos++; continue; }
      const before = this.pos;
      this.pipeline();
      if (this.pos === before) this.pos++;
    }
  }

  private pipeline(): void {
    const mark = this.prints.length;
    this.stage(true);
    while (this.op() === '|' || this.op() === '|&') {
      this.pos++;
      while (this.op() === ';') this.pos++;
      if (!this.stage(false)) this.prints.length = mark;
    }
  }

  /** Runs one command. The first of a pipeline prints; a later one says whether it lets the top of its input through. */
  private stage(first: boolean): boolean {
    const mark = this.prints.length;
    const word = this.bare();
    if (this.op() === '(') { this.pos++; const cwd = this.cwd; this.list([')']); this.pos++; this.cwd = cwd; return this.closing(mark, first); }
    if (word === '{') { this.pos++; this.list(['}']); this.pos++; return this.closing(mark, first); }
    if (word === 'for') { this.loop(); return this.closing(mark, first); }
    if (word === 'while' || word === 'until') { this.pos++; this.list(['done']); this.pos++; return this.closing(mark, first); }
    if (word !== null && RESERVED.has(word)) { this.pos++; return this.stage(first); }
    const { args, toFile } = this.words();
    while (args[0] !== undefined && PREFIXES.has(args[0])) args.shift();
    const name = (args.shift() ?? '').replace(/^.*\//, '');
    if (name === 'cd' || name === 'pushd') {
      const to = args.find((a) => !/^-[A-Za-z]/.test(a)) ?? this.home;
      this.cwd = to === '-' ? null : this.resolve(to);
      return true;
    }
    const read = reads(name, args);
    if (toFile) return false;
    if (!first) return read.keeps;
    for (const f of read.files) { const path = this.resolve(f); if (path) this.prints.push(path); }
    return true;
  }

  /** The redirects after a group: `{ …; } > file` shows its reader nothing. */
  private closing(mark: number, first: boolean): boolean {
    const { toFile } = this.words();
    if (toFile || !first) this.prints.length = mark;
    return !toFile;
  }

  private loop(): void {
    this.pos++;
    const variable = this.bare();
    this.pos++;
    const values: string[] = [];
    if (this.bare() === 'in') {
      this.pos++;
      for (let t = this.tokens[this.pos]; t && 'word' in t; t = this.tokens[++this.pos]) values.push(...this.expand(t));
    }
    while (this.op() === ';') this.pos++;
    if (this.bare() === 'do') this.pos++;
    const body = this.pos;
    // Once with nothing known still finds the loop's end when it has no values.
    const runs = values.length > 0 && values.length <= MAX_LOOP ? values : [UNKNOWN];
    for (const value of runs) {
      this.pos = body;
      if (variable) this.vars.set(variable, value);
      this.list(['done']);
    }
    this.pos++;
  }

  /** The words of a simple command, its assignments taken, and whether its output goes to a file. */
  private words(): { args: string[]; toFile: boolean } {
    const args: string[] = [];
    let toFile = false;
    for (let t = this.tokens[this.pos]; t && !('op' in t); t = this.tokens[++this.pos]) {
      if ('redirect' in t) {
        const to = this.text(t.target);
        if (/^(?:1|&)?>/.test(t.redirect) && !t.redirect.endsWith('&') && to !== '/dev/stdout' && to !== '/dev/stderr' && to !== '/dev/tty') toFile = true;
        continue;
      }
      const head = t.word[0];
      const assign = args.length === 0 && head && 'lit' in head ? /^([A-Za-z_]\w*)=/.exec(head.lit) : null;
      if (assign && head && 'lit' in head) {
        const value = this.text([{ lit: head.lit.slice(assign[0].length) }, ...t.word.slice(1)]);
        this.vars.set(assign[1] ?? '', value === '~' || value.startsWith('~/') ? this.home + value.slice(1) : value);
      } else args.push(...this.expand(t));
    }
    return { args, toFile };
  }
}

/** The absolute paths of the files `command` prints from their start, in order, run in `cwd` by the owner of `home`. */
export function printedFiles(command: string, { cwd, home }: { cwd: string | null; home: string }): string[] {
  const reader = new Reader(command, cwd, home);
  // Groups inside groups by the thousand, or loops inside loops: nothing an agent writes to read a skill.
  try { reader.list(); } catch { return []; }
  return reader.prints;
}
