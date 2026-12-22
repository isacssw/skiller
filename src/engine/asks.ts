// Finds where a prompt asks for a skill by name. It looks at words only, so it is strict: a false alarm costs more than
// a miss. A name counts after `/` or `$`, or with a clear request to use it. A name that is one ordinary word (council,
// why, access) also needs the word "skill" beside it. Talk about a skill (fix it, do you have it, it is slow) is not a
// request, and paths, links, code and pasted blocks are not read.

export type Ask = { skill: string; /** The sentence, word for word. */ quote: string };

const QUOTE_CHARS = 240;
const blank = (m: string): string => m.replace(/[^\n]/g, ' ');
/** Same length as the prompt, so a place in it is a place in the prompt. */
const readable = (prompt: string): string => [
  /```[\s\S]*?(?:```|$)/g,
  /<([a-z][\w-]*)\b[^>]*>[\s\S]*?<\/\1>/g,
  /^[ \t]*>.*$/gm,
  // Links and paths, but not a lone `/name`.
  /(?:https?:\/\/|www\.)\S+/g,
  /(?<![^\s"'(`])(?:~|\.{1,2})?\/?[\w.@~-]+\/\S*/g,
].reduce((text, pattern) => text.replace(pattern, blank), prompt);

/** Before "use": the start of a clause, or a word that makes it a request to the agent. */
const ASKED = String.raw`(?:^|[,;:.()\-–—]|\b(?:and|then|please|pls|also|just|now|but|so|again|first|next|you to|can you|could you|would you|will you|can u|let'?s|want to|need to|like to|make sure to|be sure to|remember to|don'?t forget to|ok|okay|yes|no)\b)[\s*]*(?:(?:please|just|also|always|to)\s+)*`;
const VERB = String.raw`(?:use|run|apply|follow|invoke|trigger|load)`;
const THE = String.raw`(?:the|my|your|our|that|this)\s+`;
/** The sentence is about the skill, not a request for it. */
const ABOUT = /\b(?:do (?:you|we|i) have|is there|are there|does|did|didn'?t|why|what(?:'s| is| are| does| do)|which|how (?:do|does|to|is|are|did|would|can|should)|should (?:i|we)|can (?:i|we)|if (?:i|we|you|they|it|the)|when (?:i|we|you|they|it|the)|whether|instead of|rather than|without|never|not|don'?t|do not|stop|avoid|no need|used|loaded|loads|called|named|example|e\.g\.)\b/i;
/** Before "with the X skill": something that happened with it, not something to do with it. */
const HAPPENED = /\b(?:problems?|issues?|bugs?|errors?|wrong|trouble|about|happen\w*|compared?|find|was|were|is|are|made|created|built|generated|written|wrote|done|did|ran)\b/i;
/** After the name: a statement about it. */
const THEN = /^\s*(?:is|was|are|were|has|had|does|did|doesn'?t|didn'?t|isn'?t|should|could|would|must|needs?|never|not|still|already|that|which|we|i|as (?:the|a|its) (?:\w+ )?name)\b/i;

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

type Matcher = { skill: string; hint: string; sigil: RegExp; /** "with the X skill" */ withIt: RegExp; ask: RegExp[] };

/** Before a `/name` inside a sentence. Without one it may be a page of a site (`/docs, /guides`), not a command. */
const CALLS = /(?:^|\n|\b(?:use|using|run|with|via|follow|following|invoke|apply|try|then)\s+(?:the\s+)?)[\s"'(`*]*$/i;

/** What to look for, for each skill. Made once and used on every prompt. */
export function askMatchers(skills: string[]): Matcher[] {
  return skills.map((skill) => {
    const parts = skill.split(/[-_ ]+/).filter(Boolean);
    const several = parts.length > 1;
    const exact = escape(skill);
    const loose = parts.map(escape).join(String.raw`[-_\s]`);
    const wrap = (name: string): string => `[\`"'*]*${name}[\`"'*]*`;
    const named = String.raw`${wrap(several ? loose : exact)}\s+skills?\b`;
    return {
      skill,
      hint: (parts[0] ?? skill).toLowerCase(),
      sigil: new RegExp(String.raw`(?<![\w/$.~@-])[/$]${exact}(?![\w/-]|\.\w)`, 'gi'),
      withIt: new RegExp(String.raw`\b(?:with|using|via)\s+(?:${THE})?${named}`, 'gi'),
      ask: [
        new RegExp(`${ASKED}${VERB}\\s+(?:${THE})?${named}`, 'gi'),
        // The skill's own name says it is one; the same words with spaces must come right after the verb.
        ...(several ? [
          new RegExp(`${ASKED}${VERB}\\s+(?:${THE})?${wrap(exact)}(?![\\w/.-]*[\\w/])`, 'gi'),
          new RegExp(`${ASKED}${VERB}\\s+${wrap(loose)}(?=\\s*(?:$|[,.;:!?)]|(?:and|to|on|for|then|here|please|with|in)\\b))`, 'gi'),
        ] : []),
      ],
    };
  });
}

/** Every skill `prompt` asks for by name, each once, in the order they come. */
export function findAsks(prompt: string, matchers: Matcher[]): Ask[] {
  const text = readable(prompt);
  const lower = text.toLowerCase();
  const found: (Ask & { at: number })[] = [];
  for (const m of matchers) {
    if (!lower.includes(m.hint)) continue;
    // Typed first, a command is a command whatever comes after it.
    const opens = text.search(/\S/);
    let at: number | null = null;
    let quote = '';
    for (const pattern of [m.sigil, m.withIt, ...m.ask]) {
      for (const hit of text.matchAll(pattern)) {
        const sentence = around(text, hit.index + hit[0].length - 1);
        const before = text.slice(sentence.start, hit.index);
        const after = text.slice(hit.index + hit[0].length, sentence.end);
        const typed = pattern === m.sigil && hit.index === opens;
        const question = /^\s*(?:is|are|was|did|does|do|has|have)\b.*\?\s*$/i.test(text.slice(sentence.start, sentence.end));
        const loose = pattern === m.sigil ? !CALLS.test(before) : pattern === m.withIt && HAPPENED.test(before);
        if (!typed && (loose || question || ABOUT.test(before) || THEN.test(after))) continue;
        if (at === null || hit.index < at) { at = hit.index; quote = prompt.slice(sentence.start, sentence.end).trim(); }
        break;
      }
    }
    if (at !== null) found.push({ skill: m.skill, quote: quote.length > QUOTE_CHARS ? quote.slice(0, QUOTE_CHARS).trimEnd() : quote, at });
  }
  return found.sort((a, b) => a.at - b.at).map(({ skill, quote }) => ({ skill, quote }));
}

/** The sentence around a place: up to a line's end, or a stop with a space after it. */
function around(text: string, at: number): { start: number; end: number } {
  const from = text.slice(0, at);
  const stops = [...from.matchAll(/[.!?](?=\s)|\n/g)].at(-1);
  const start = stops ? stops.index + 1 : 0;
  const rest = /[.!?](?=\s|$)|\n/.exec(text.slice(at));
  return { start, end: rest ? at + rest.index + (rest[0] === '\n' ? 0 : 1) : text.length };
}
