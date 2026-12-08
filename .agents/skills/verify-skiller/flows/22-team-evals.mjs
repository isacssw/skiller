import journey from '../journeys/team-evals.mjs';
import { reuse } from './lib.mjs';

export const useCase = {
  id: '22',
  title: 'Run evals on the team server, as owner, admin and member',
  who: 'A team whose evals run on the team server, not on each Mac: Ana (owner), Ben (admin) and Cal (member).',
  goal: 'Share a suite with the team, run it on the server, see who may run it and why, and read the team\'s workflow scores.',
  preconditions: 'A `skiller server` for acme on this machine (loopback only) whose eval agent is first a subscription login, later an API key. The scripted demo agent stands in for it. The app connects as each person in turn.',
  steps: [
    'As Ana (owner): connect, share grill-me, draft and approve an eval for it, and propose it to the team (published directly).',
    'Run the suite on acme from Evals › Team evals.',
    'Open Workflows › Team: the team\'s grill-me workflow with its score strip, read-only.',
    'In Settings › Team, see who may run team evals.',
    'As Ben (admin): Run is off, with the reason (a subscription agent: only the owner runs).',
    'The server switches to an API-key agent; Ana allows Cal (member), who connects and runs the suite.',
    'As Cal: Workflows › Team shows the new run, and where it ran.',
    'A server speaking a different team protocol: the app says which side to update and stays read-only.',
  ],
  expected: [
    'Team runs say "Ran on acme" with the server\'s agent.',
    'Run on acme is off for people who may not run, with the reason in words.',
    'A team workflow has no Draft eval or Run eval; its run inspector says it ran on acme.',
    'When the server can\'t be reached or runs another version, the screen says so in plain words, not a crash.',
  ],
  checks: [
    'Each person only sees the actions their role allows.',
    'Transcripts of team runs stay in Evals › Team evals.',
  ],
};

export const seed = async ({ home }) => {
  const { reseedDemo } = await import('./demo-home.mjs');
  reseedDemo(home);
};

export default reuse(useCase, journey, ['owner-suite-approved', 'owner-ran-on-acme', 'team-workflow-owner', 'eval-access-off', 'admin-run-off', 'member-ran-on-acme', 'team-workflow-member']);
