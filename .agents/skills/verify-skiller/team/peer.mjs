// A second Mac for journeys/team.mjs: Skiller's engine on its own home, one operation per run, the result as JSON.
// The journey runs it with HOME set to that home (inside the run folder), so nothing reaches a real home.
//
//   node peer.mjs <home> pair <address> <code>
//   node peer.mjs <home> share <skill>
//   node peer.mjs <home> approve <proposal number>
//   node peer.mjs <home> copy <skill>
//   node peer.mjs <home> suggest <skill> <line to append>
//   node peer.mjs <home> allow <member id>     (team evals, with an API-key agent)
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createEngine } from '../../../../src/engine/index.ts';

const [home, op, a = '', b = ''] = process.argv.slice(2);
if (!home || !process.env.HOME || process.env.HOME !== home) throw new Error('peer.mjs runs with HOME set to the home it is given');
const engine = createEngine({ home });
const out = async () => {
  switch (op) {
    case 'pair': {
      const probe = await engine.teamProbe({ address: a, code: b });
      return { words: probe.words, outcome: await engine.teamPair({ probeId: probe.probeId, code: b }) };
    }
    case 'share': {
      const preview = await engine.sharePreview(a);
      return engine.share({ name: a, revision: preview.revision });
    }
    case 'approve': {
      const view = await engine.teamView();
      const p = view.inbox.find((i) => i.kind === 'proposal' && i.proposal.number === Number(a));
      if (!p) throw new Error(`no proposal #${a} to review`);
      return engine.reviewProposal({ id: p.id, action: 'approve' });
    }
    case 'copy': {
      const plan = await engine.planGetCopy(a);
      return engine.applyPlan(plan.id);
    }
    case 'suggest': {
      const managed = join(home, '.skiller/sources', a, 'SKILL.md');
      const file = existsSync(managed) ? managed : join(home, '.agents/skills', a, 'SKILL.md');
      appendFileSync(file, `${b}\n`);
      if (!readFileSync(file, 'utf8').includes(b)) throw new Error('the edit did not land');
      return engine.suggest({ name: a, note: 'From the second Mac.' });
    }
    case 'allow': return engine.setEvalAccess({ member: a, allowed: true });
    default: throw new Error(`unknown op ${op ?? ''}`);
  }
};
try {
  console.log(JSON.stringify(await out()));
} finally {
  await engine.close();
}
