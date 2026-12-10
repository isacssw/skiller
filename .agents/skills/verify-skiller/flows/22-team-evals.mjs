import fs from 'node:fs';
import path from 'node:path';
import journey from '../journeys/team-evals.mjs';
import { reuse } from './lib.mjs';

export const useCase = {
  id: '22',
  title: 'Run deep checks on the team server, as owner, admin and member',
  who: 'A team whose deep checks run on the team server, not on each Mac: Ana (owner), Ben (admin) and Cal (member).',
  goal: 'Share a suite with the team, run it on the server, see who may run it and why, and read the team\'s scores on the map.',
  preconditions: 'A `skiller server` for acme on this machine (loopback only) whose agent is first a subscription login, later an API key. The scripted demo agent stands in for it. The app connects as each person in turn.',
  steps: [
    'As Ana (owner): connect, share grill-me, set up and approve its deep check from its Check tab.',
    'Back on the list of deep checks, propose it to acme (published directly) and Run on acme.',
    'On the map\'s Team scope: the team\'s grill-me with its score strip, read-only.',
    'In Settings › Team, see who may run team deep checks.',
    'As Ben (admin): Run is off, with the reason (a subscription agent: only the owner runs).',
    'The server switches to an API-key agent; Ana allows Cal (member), who connects and runs the suite.',
    'As Cal: the map\'s Team scope shows the new run, and where it ran.',
    'A server speaking a different team protocol: the app says which side to update and stays read-only.',
  ],
  expected: [
    'Team runs say "Ran on acme" with the server\'s agent.',
    'Run on acme is off for people who may not run, with the reason in words.',
    'A team map has no Deep check or Run deep check; its run inspector says it ran on acme.',
    'When the server can\'t be reached or runs another version, the screen says so in plain words, not a crash.',
  ],
  checks: [
    'Each person only sees the actions their role allows.',
    'Transcripts of team runs stay on the team server\'s side of the deep checks list.',
  ],
};

export const seed = async ({ home }) => {
  const { reseedDemo } = await import('./demo-home.mjs');
  reseedDemo(home);
  // As in the journey's own seed: grill-me interviews before code, so its Check tab offers a deep check.
  const file = path.join(home, '.agents/skills/grill-me/SKILL.md');
  const text = fs.readFileSync(file, 'utf8');
  const coding = text.replace('until a plan has no open questions.', 'until a plan has no open questions, before any code.');
  if (coding === text) throw new Error('grill-me\'s description changed: update this seed');
  fs.writeFileSync(file, coding);
};

export default reuse(useCase, journey, ['owner-suite-approved', 'owner-ran-on-acme', 'team-workflow-owner', 'eval-access-off', 'admin-run-off', 'member-ran-on-acme', 'team-workflow-member']);
