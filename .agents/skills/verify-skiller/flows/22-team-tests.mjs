import journey from '../journeys/team-evals.mjs';
import { reuse } from './lib.mjs';

export const useCase = {
  id: '22',
  title: 'Run a skill\'s tests on the team server, as owner, admin and member',
  who: 'A team whose tests run on the team server, not on each Mac: Ana (owner), Ben (admin) and Cal (member).',
  goal: 'Once connected, share a skill\'s test with the team, run it on the server, and see who may run it and why.',
  preconditions: 'A `skiller server` for acme on this machine (loopback only) whose agent is first a subscription login, later an API key. The scripted demo agent stands in for it. Team is hidden until Settings › Team › Connect; the app connects as each person in turn.',
  steps: [
    'As Ana (owner): connect in Settings › Team, share grill-me, then in Tests propose its test to acme and Run on acme.',
    'In Settings › Team, see who may run team tests: with a subscription agent, only the owner.',
    'As Ben (admin): Run on acme is off, with the reason in words.',
    'The server switches to an API-key agent; Ben allows Cal (member), who connects and runs it on acme.',
    'The server comes back speaking a newer team protocol: the app says which side to update, and team actions wait.',
  ],
  expected: [
    'Team runs say "Ran on acme" with the server\'s agent, and are listed by who ran them, with no run numbers.',
    'Run on acme is off for people who may not run, with the reason in words.',
    'When the server runs another version, the screen says so in plain words, not a crash.',
  ],
  checks: [
    'Each person only sees the actions their role allows.',
    'Nothing team shows before Connect.',
  ],
};

export const seed = async ({ home }) => {
  const { fixture, reseedDemo } = await import('./demo-home.mjs');
  reseedDemo(home);
  // As in the journey's own seed: past runs and grill-me's test, ready to propose to the team.
  fixture.makeScoreHistory(home);
};

export default reuse(useCase, journey, ['owner-ran-on-acme', 'eval-access-off', 'admin-run-off', 'member-ran-on-acme']);
