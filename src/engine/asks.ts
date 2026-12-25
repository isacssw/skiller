// Finds where a prompt asks for a skill by name. It looks at words only, so it is strict: a false alarm costs more than
// a miss. A name counts as a command you typed, or with a clear request to use it now. A name that is one everyday word
// (council, why, access) also needs the word "skill" beside it; one that is not (tdd, deslop) can stand alone. Talk
// about a skill (fix it, do you have it, its tests), a condition or a plan (if, when, later) and words you quote or
// dictate are not requests, and paths, links, code and pasted blocks are not read.
//
// A pasted log is a prompt too, so the work is linear: each sentence is looked at once, by itself.

export type Ask = { skill: string; /** The sentence, word for word. */ quote: string };

const QUOTE_CHARS = 240;
/** Nobody asks for a skill in a sentence this long: it is a table, a log or minified code. */
const SENTENCE_CHARS = 2000;

const blank = (m: string): string => m.replace(/[^\n]/g, ' ');

/** `<tag>…</tag>` blanked: what someone pasted, or a tool put there. */
function withoutTags(text: string): string {
  const open = /<([a-z][\w-]*)\b[^<>]*>/g;
  const unclosed = new Set<string>();
  const out: string[] = [];
  let from = 0;
  for (let m = open.exec(text); m; m = open.exec(text)) {
    const close = `</${m[1] ?? ''}>`;
    const at = unclosed.has(close) ? -1 : text.indexOf(close, open.lastIndex);
    if (at === -1) { unclosed.add(close); continue; }
    out.push(text.slice(from, m.index), blank(text.slice(m.index, at + close.length)));
    open.lastIndex = from = at + close.length;
  }
  return out.join('') + text.slice(from);
}

/** Same length as the prompt, so a place in it is a place in the prompt. */
const readable = (prompt: string): string => [
  /^[ \t]*>.*$/gm,
  // Links and paths, but not a lone `/name`.
  /(?:https?:\/\/|www\.)\S+/g,
  /(?<![^\s"'(`])(?:~|\.{1,2})?\/?[\w.@~-]+\/\S*/g,
].reduce((text, pattern) => text.replace(pattern, blank), withoutTags(prompt.replace(/```[\s\S]*?(?:```|$)/g, blank)));

/** Before "use": the start of a clause (not after a colon, which announces someone's words), or a word that makes it a request to the agent. */
const ASKED = String.raw`(?:^|[,;.()\-–—]|\b(?:and|then|please|pls|also|just|now|but|so|again|first|next|you to|can you|could you|would you|will you|can u|let'?s|you should|you must|want to|need to|like to|make sure to|be sure to|remember to|don'?t forget to|ok|okay|yes|no)\b)[\s*]*(?:(?:please|just|also|always|to)\s+)*`;
const VERB = String.raw`(?:use|run|apply|follow|invoke|trigger|load|call|try)`;
const THE = String.raw`(?:the|my|your|our|that|this)\s+`;
/** After the name, or its "skill": the end, a stop, or a word that goes on with the request. Any other word may be a noun, and the name only its first half: "the pdf skill tests". */
const GOES_ON = String.raw`(?=\s*(?:$|[,;!?)(]|\.(?:\s|$)|:\s|[-–—]+\s|&|(?:to|on|for|and|then|here|please|pls|with|in|at|over|across|against|from|now|next|first|again|too|also|instead|twice|directly|everywhere|before|after|while|because|so|but|if|when|whenever|unless|until|once|later|this time|right away|by itself|as well)\b))`;
/** A few words of a list: "the X, Y and Z skills". */
const ITEM = String.raw`[\`"'*/$]*[\w.-]{2,40}[\`"'*]*`;
const SEP = String.raw`(?:\s*,\s*(?:and\s+)?|\s+(?:and|&|\+|plus)\s+)(?:the\s+)?`;
/**
 * One-word names that are everyday words, formats or tools: "use access" and "run docs" mean the thing, not a skill of
 * that name, so they need "skill" beside them, or `/` or `$` before.
 */
const EVERYDAY = new Set((
  'access add agent agents agile ai analysis analytics analyze api app apps apply architect architecture ask assets audit auth automation backend backup bash batch blog book books brand browser bug bugs build cache calendar canvas card caution chart charts chat check checks chrome ci classes '
  + 'claude clean cleanup cli code codex color colors comments commit commits config content context control copy council css csv cursor dashboard data database debug debugger default defaults demo deploy design desktop diagram diagrams diff docker docs document documents docx draft edit editor email '
  + 'emails errors eslint examples explain explore export feedback figma file files fix flow format forms frontend git github go google graph guide help helm helpers hooks html icons images import improve init issues java javascript jest jira json keyboard learn less library linear lint linter loop main '
  + 'make map markdown marketing memory merge messages migrate mobile mock mocks models monitor more morning music names next node notes notion npm onboarding one optimize outline pandas patch pdf perf performance photos plan playwright plugins pnpm polish postgres pptx pr prettier preview print product profile prompt '
  + 'prompts proof prototype publish python qa query questions react recipe recipes refactor release reports rest report research review rules run rust save scan schedule scope screenshots script scripts search security seo server setup shell ship show simplify slack slides sound speed spec specs sql '
  + 'stack standup start status storybook story strict stripe style styles summary supabase support sync tables tailwind tasks teach templates test testing tests think threads tools trace triage types typescript ui unit update ux validate verify vercel video vite vitest voice watch web weekly why widget '
  + 'wiki words work workflow workflows write writing xlsx yaml yarn zod'
).split(' '));
export const isEveryday = (word: string): boolean => EVERYDAY.has(word.toLowerCase());
const alone = (skill: string): boolean => skill.length > 2 && !isEveryday(skill);
/** What a request asks to be done with a skill, when only its name follows "with": "fix the pager with tdd". */
const DO = String.raw`(?:fix|write|build|make|add|implement|do|start|begin|clean|review|refactor|draw|chart|plot|rewrite|edit|polish|tidy|finish|create|check|go|work|test|redo|update|change|handle|plan|improve|trim|cut|simplify|solve|continue|develop|design|show|visuali[sz]e)`;
/** "use the tdd and docs skill files": the list is of files. */
const OF_FILES = new RegExp(String.raw`^(?:${SEP}${ITEM}){1,4}\s+skills?\b(?!${GOES_ON})`, 'i');
/** The words right before "with" say how things fit together, not how to work: "a page that works with tdd". */
const FITS = /\b(?:works?|working|compatible|happy|agrees?|combined|together|integrat\w+|familiar|fine|ok|okay|up|along|away|starts?|comes?|repo|project|projects|team|teams)\s*$/i;

/** The sentence is about the skill, not a request for it. */
const ABOUT = /\b(?:do (?:you|we|i) have|is there|are there|does|did|didn'?t|why|what(?:'s| is| are| does| do)|which|how (?:do|does|to|is|are|did|would|can|should)|should (?:i|we)|can (?:i|we)|whether|instead of|rather than|without|never|not|don'?t|do not|stop|avoid|no need|used|loaded|loads|called|named|example|e\.g\.)\b/i;
/** A condition, a rule or a plan for later: the session it is said in may be right not to load it. */
const NOT_NOW = /\b(?:if|when|whenever|unless|once|until|till|later|as soon as|as long as|in case|in (?:the )?future|(?:next|every|each|another) time|from now on|going forward|some ?day|eventually|tomorrow|would|might|(?:will|'ll|may) (?:want|need|have)|should you)\b/i;
/** `could you`, `would you`, `I would like you to` ask politely; any other `would` supposes. */
const POLITE = /\bwould you\b|\b(?:i|we) would (?:really )?like (?:you )?to\b/gi;
/** After "… to do this": an `if` or `when` that is part of the task ("to show what happens when it fails"), not of whether to use the skill. */
const TASK = /^\s*(?:to|and)\s+\w/i;
const OF_TASK = /\b(?:happens?|see|check|know|decide|find out|verify|explain|tell (?:me|us)|sure|learn)\s+(?:if|when)\b|\b(?:the|a|an|this|that|our|my)\s+(?:[\w-]+\s+){1,3}when\b(?!\s+(?:you|i|we|it'?s|its|done|ready|finished|needed|possible)\b)/gi;
/** What someone else says, or what is done as a habit: "the docs say you should …", "we write tests and use tdd". */
const REPORTED = /\b(?:says?|said|saying|told|tells|wrote|writes|believes?|recommends?|recommended|suggests?|suggested|claims?|heard)\b/i;
const HABIT = /\b(?:we|they|i|he|she|it|people|agents?|teams?|everyone)\s*$/i;
const SUBJECT = /^[\s\d.)*-]*(?:we|they|i|he|she|it|people|agents|everyone|(?:the|our|my) \w+)\s+(?!want|need|would|like|think)/i;
/** Before "with the X skill": something that happened with it, not something to do with it. */
const HAPPENED = /\b(?:problems?|issues?|bugs?|errors?|wrong|trouble|about|happen\w*|compared?|find|was|were|is|are|made|created|built|generated|written|wrote|done|did|ran)\b/i;
/** After the name: a statement about it. */
const THEN = /^\s*(?:is|was|are|were|has|had|does|did|doesn'?t|didn'?t|isn'?t|should|could|would|must|needs?|never|not|still|already|that|which|we|i|as (?:the|a|its) (?:\w+ )?name|in (?:the|its|a) (?:\w+ )?(?:names?|titles?|readme|sentence|example|list)|(?:in|from|with|on) (?:codex|claude|cursor|gemini|antigravity|t3|both|any agent|other agents))\b/i;
/** After a `/name` or `$name`: it is a page, a route or a variable. */
const THING = /^[\s"'`)*]*(?:(?:api |http )?(?:endpoints?|routes?|pages?|paths?|urls?|links?|folders?|director(?:y|ies)|dirs?|files?|handlers?|requests?|responses?|screens?|tabs?|sites?|variables?|vars?|env|tokens?|values?|keys?|returns?|responds?|redirects?|renders?|throws?|fails?|shows?|(?:is|was|are) (?:null|undefined|empty|unset|not|missing|set|down|broken|slow|wrong|a|an|the)|[45]\d\d)\b|[=:]\S)/i;
/** What comes after its colon is text for a file, a message or another person. */
const WRITES = /\b(?:add|append|insert|include|write|put|paste|copy|reply|send|post|say|says|saying|said|tell|told|change|replace|rename|set|reads?|line|lines|sentence|paragraph|text|title|message|wording|note|quote|prompt|example|description|section|heading)\b/i;

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

type Matcher = { skill: string; hint: string; /** The name as `flat` writes it: a text without it can't match any pattern here. */ needles: string[]; /** One everyday word, so `/name` may be a route and `$name` a variable. */ word: boolean; sigil: RegExp; /** "with the X skill" */ withIt: RegExp; /** "fix it with X", for a name that is no everyday word. */ withName: RegExp | null; ask: RegExp[] };

/** Lower case, each separator a dash, so "Test driven" and `test_driven` read alike. */
const flat = (text: string): string => text.toLowerCase().replace(/[-_\s]/g, '-');
const names = (m: Matcher, flatText: string): boolean => m.needles.some((n) => flatText.includes(n));

/** Before a `/name` inside a sentence. Without one it may be a page of a site (`/docs, /guides`), not a command. */
const CALLS = /(?:^|\b(?:use|using|run|with|via|follow|following|invoke|apply|try|then)\s+(?:the\s+)?)[\s"'(`*]*$/i;

/** What to look for, for each skill. Made once and used on every prompt. */
export function askMatchers(skills: string[]): Matcher[] {
  return skills.map((skill) => {
    const parts = skill.split(/[-_ ]+/).filter(Boolean);
    const several = parts.length > 1;
    const exact = escape(skill);
    const loose = parts.map(escape).join(String.raw`[-_\s]`);
    const wrap = (name: string): string => `[\`"'*]*${name}[\`"'*]*`;
    const name = wrap(several ? loose : exact);
    // "the X skill", "the skill X", "the X, Y and Z skills".
    const named = String.raw`(?:${name}\s+skills?\b|skill\s+(?:called\s+|named\s+)?${name}(?!\s+skill)|(?:${ITEM}${SEP}){0,4}${name}(?:${SEP}${ITEM}){0,4}\s+skills?\b)${GOES_ON}`;
    return {
      skill,
      hint: (parts[0] ?? skill).toLowerCase(),
      needles: [...new Set([flat(skill), flat(parts.join('-'))])],
      word: !several && !alone(skill),
      sigil: new RegExp(String.raw`(?<![\w/$.~@-])[/$]${exact}(?![\w/-]|\.\w)`, 'g'),
      withIt: new RegExp(String.raw`\b(?:with|using|via)\s+(?:${THE})?${named}`, 'gi'),
      withName: !several && alone(skill) ? new RegExp(String.raw`\bwith\s+(?:the\s+)?${name}${GOES_ON}`, 'gi') : null,
      ask: [
        new RegExp(`${ASKED}${VERB}\\s+(?:${THE})?${named}`, 'gi'),
        // The skill's own name says it is one; the same words with spaces must come right after the verb.
        ...(several ? [
          new RegExp(`${ASKED}${VERB}\\s+(?:${THE})?${wrap(exact)}${GOES_ON}`, 'gi'),
          new RegExp(`${ASKED}${VERB}\\s+${wrap(loose)}(?=\\s*(?:$|[,.;:!?)]|(?:and|to|on|for|then|here|please|with|in)\\b))`, 'gi'),
        ] : alone(skill) ? [new RegExp(`${ASKED}(?:use|run|load|apply)\\s+(?:the\\s+)?${name}${GOES_ON}(?!\\s*:)`, 'gi')] : []),
      ],
    };
  });
}

/** A sentence, by its place in the prompt. `quoted`: it starts inside a quotation. `dictated`: it is what a colon announced. */
type Sentence = { start: number; end: number; quoted: boolean; dictated: boolean };

/** Splits at line ends and at a stop with a space after it. A quotation ends with its line; dictation with its paragraph. */
function* sentences(prompt: string, text: string): Generator<Sentence> {
  let dictating: 'no' | 'next' | 'yes' = 'no';
  let from = 0;
  while (from <= text.length) {
    const nl = text.indexOf('\n', from);
    const lineEnd = nl === -1 ? text.length : nl;
    const line = text.slice(from, lineEnd);
    const written = prompt.slice(from, lineEnd);
    if (line.trim()) {
      if (dictating === 'next') dictating = 'yes';
      let start = 0;
      let quoted = false;
      let dictated = dictating === 'yes';
      for (const stop of line.matchAll(/[.!?](?=\s|$)|$/g)) {
        const end = stop.index + stop[0].length;
        const said = line.slice(start, end);
        if (said.trim()) yield { start: from + start, end: from + end, quoted, dictated };
        quoted = opened(said, quoted);
        const colon = said.search(/:\s/);
        if (colon !== -1 && WRITES.test(said.slice(0, colon))) dictated = true;
        start = end;
      }
      if (/:[\s*_"'`]*$/.test(written) && WRITES.test(written.slice(-SENTENCE_CHARS))) dictating = 'next';
    // A paragraph ends dictation, and so does a block it announced: code, or something pasted.
    } else if (dictating === 'yes' || written.trim()) dictating = 'no';
    from = lineEnd + 1;
  }
}

/** Whether a quotation is open at the end of `text`. */
function opened(text: string, open: boolean): boolean {
  let now = open;
  for (const [mark] of text.matchAll(/["“”]/g)) now = mark === '“' ? true : mark === '”' ? false : !now;
  return now;
}

/** Whether the words at `after` sit in a quotation or in code, and not just the name itself (`use "/tdd"`). */
function inQuotes(before: string, after: string, quoted: boolean): boolean {
  const wrap = /["“`]$/.exec(before)?.[0];
  const own = wrap !== undefined && after.startsWith(wrap === '“' ? '”' : wrap);
  const rest = own ? before.slice(0, -1) : before;
  return opened(rest, quoted) || (rest.split('`').length - 1) % 2 === 1;
}

/**
 * Every skill `prompt` asks for by name, each once, in the order they come. `command`: the log marks the prompt as a
 * command, so its first word is one whatever it looks like.
 */
export function findAsks(prompt: string, matchers: Matcher[], { command = false }: { command?: boolean } = {}): Ask[] {
  const text = readable(prompt);
  const whole = flat(text);
  const left = new Set(matchers.filter((m) => names(m, whole)));
  const found: (Ask & { at: number })[] = [];
  if (left.size === 0) return [];
  const opens = text.search(/\S/);
  for (const s of sentences(prompt, text)) {
    if (left.size === 0) break;
    if (s.end - s.start > SENTENCE_CHARS && s.start > opens) continue;
    const said = text.slice(s.start, Math.min(s.end, s.start + SENTENCE_CHARS));
    const low = flat(said);
    let request: boolean | null = null;
    for (const m of left) {
      if (!names(m, low)) continue;
      request ??= !s.dictated && !/^\s*(?:is|are|was|did|does|do|has|have)\b.*\?\s*$/i.test(said);
      let at: number | null = null;
      for (const pattern of [m.sigil, m.withIt, ...(m.withName ? [m.withName] : []), ...m.ask]) {
        for (const hit of said.matchAll(pattern)) {
          const before = said.slice(0, hit.index);
          const after = said.slice(hit.index + hit[0].length);
          const typed = pattern === m.sigil && s.start + hit.index === opens;
          if (typed ? !(command || (!m.word && !THING.test(after))) : !request || !asks(m, pattern, { before, hit: hit[0], after, quoted: s.quoted })) continue;
          // The name's own place: a list is one hit for each skill in it.
          const place = hit.index + Math.max(0, hit[0].toLowerCase().indexOf(m.hint));
          at = Math.min(at ?? place, place);
          break;
        }
      }
      if (at === null) continue;
      left.delete(m);
      const quote = prompt.slice(s.start, s.end).trim();
      found.push({ skill: m.skill, quote: quote.length > QUOTE_CHARS ? quote.slice(0, QUOTE_CHARS).trimEnd() : quote, at: s.start + at });
    }
  }
  return found.sort((a, b) => a.at - b.at).map(({ skill, quote }) => ({ skill, quote }));
}

/** Whether a name inside a sentence is asked for, by the words around it. */
function asks(m: Matcher, pattern: RegExp, { before, hit, after, quoted }: { before: string; hit: string; after: string; quoted: boolean }): boolean {
  if (NOT_NOW.test(`${before}${hit}`.replace(POLITE, '')) || NOT_NOW.test(TASK.test(after) ? after.replace(OF_TASK, ' ') : after)) return false;
  if (REPORTED.test(before) || OF_FILES.test(after)) return false;
  if (m.ask.includes(pattern) && (HABIT.test(before) || (/^\W*and\b/i.test(hit) && SUBJECT.test(before)))) return false;
  if (pattern === m.withName && (FITS.test(before) || !new RegExp(`${ASKED}${DO}\\b[^,;]*$`, 'i').test(before))) return false;
  if (pattern === m.sigil && (!CALLS.test(before) || THING.test(after))) return false;
  if (pattern === m.withIt && HAPPENED.test(before)) return false;
  return !/:\s/.test(before) && !ABOUT.test(before) && !THEN.test(after) && !inQuotes(before, after, quoted);
}
