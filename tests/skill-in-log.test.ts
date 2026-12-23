// The text of a skill the log holds for one load: that load's own, never a later one's, nor another plugin's.
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { readSessionLog, type SessionAgent } from '../src/core/sessions.ts';
import { skillInLog } from '../src/engine/skill-in-log.ts';
import { claudeSession, codexSession, command, prompt, say, type SessionStep } from './fixture-sessions.ts';

const home = realpathSync(mkdtempSync(join(tmpdir(), 'skiller-in-log-')));
after(() => rmSync(home, { recursive: true, force: true }));
let n = 0;

const row = (more: Record<string, unknown>): SessionStep => ({ kind: 'row', row: more });
const call = (id: string, skill: string) => row({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Skill', input: { skill } }] } });
const result = (id: string) => row({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Launching skill' }] } });
const body = (dir: string, texts: string[], from?: string) => row({ type: 'user', isMeta: true, ...(from ? { sourceToolUseID: from } : {}), message: { role: 'user', content: texts.map((text) => ({ type: 'text', text: text.replace('DIR', dir) })) } });
const sent = (dir: string, text: string, from?: string) => body(dir, [`Base directory for this skill: DIR\n\n${text}`], from);
const plugin = (name: string) => `/Users/you/.claude/plugins/cache/market/${name}/1.0.0/skills/tdd`;
const MINE = '/Users/you/.claude/skills/tdd';

/** The texts the log holds for each load of `tdd`, in order. */
async function texts(steps: SessionStep[], agent: SessionAgent = 'claude-code'): Promise<(string | null)[]> {
  const path = (agent === 'codex' ? codexSession : claudeSession)(home, { id: `s${n++}`, steps: [prompt('go'), ...steps] });
  const { facts } = await readSessionLog(path, agent, home);
  const out: (string | null)[] = [];
  for (const load of facts.loads) out.push(await skillInLog(path, agent, load));
  return out;
}

test('each load has the text sent for it', async () => {
  assert.deepEqual(await texts([command('tdd'), sent(MINE, 'one'), say('ok'), call('a', 'tdd'), result('a'), sent(MINE, 'two', 'a')]), ['one', 'two']);
});

test('a load with no text of its own does not borrow a later one\'s', async () => {
  assert.deepEqual(await texts([command('tdd'), say('ok'), call('a', 'tdd'), result('a'), sent(MINE, 'two', 'a')]), [null, 'two']);
  assert.deepEqual(await texts([call('a', 'tdd'), result('a'), say('ok'), prompt('again'), command('tdd'), sent(MINE, 'two')]), [null, 'two']);
});

test('two plugins\' skills of one name, called at once, keep their own texts, whichever came first', async () => {
  const both = [call('a', 'acme:tdd'), call('b', 'other:tdd'), result('a'), result('b')];
  assert.deepEqual(await texts([...both, sent(plugin('other'), 'other\'s', 'b'), sent(plugin('acme'), 'acme\'s', 'a')]), ['acme\'s', 'other\'s']);
  assert.deepEqual(await texts([call('a', 'acme:tdd'), result('a'), sent(plugin('other'), 'other\'s')]), [null], 'its folder is another plugin\'s');
});

test('the instructions may be in the second block, after what was typed around the command', async () => {
  const path = claudeSession(home, { id: 'second', steps: [command('tdd'), body(MINE, ['on the pager', 'Base directory for this skill: DIR\n\nTest first.'])] });
  const { facts } = await readSessionLog(path, 'claude-code', home);
  assert.equal(await skillInLog(path, 'claude-code', facts.loads[0]!), 'Test first.');
});

test('Codex sends the text with the load itself; a file read has none here', async () => {
  const skill = (text: string) => row({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `<skill>\n<name>tdd</name>\n<path>${home}/.agents/skills/tdd/SKILL.md</path>\n${text}\n</skill>` }] } });
  assert.deepEqual(await texts([skill('one'), say('ok'), skill('two')], 'codex'), ['one', 'two']);
  assert.equal(await skillInLog('/nowhere.jsonl', 'codex', { skill: 'tdd', via: 'file', at: null }), null);
});
