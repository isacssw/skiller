// The first-launch tour's place: `<home>/.skiller/onboarding.json`, apart from settings.json so an Undo (which puts
// settings back) never reopens or closes it. No file: a home Skiller has already worked in (a lock, settings,
// history, evals or a team under `.skiller/`) counts as toured, so an update never stops a person who knows the app; any
// other home sees the tour from the start.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord, readJsonOrNull } from '../lib/guards.ts';
import { skillerDir, writeJsonAtomic } from './store.ts';
import { ONBOARDING_STEPS, type OnboardingStep, type OnboardingView } from './types.ts';

const file = (home: string): string => join(skillerDir(home), 'onboarding.json');
const isStep = (v: unknown): v is OnboardingStep => ONBOARDING_STEPS.some((s) => s === v);
const STATES = ['active', 'done', 'skipped'] as const;
type Written = (typeof STATES)[number];
const isWritten = (v: unknown): v is Written => STATES.some((s) => s === v);

/** Skiller has kept something for this home before: whoever uses it has used the app. */
const usedBefore = (home: string): boolean => ['lock.json', 'settings.json', 'history.json', 'evals', 'team'].some((f) => existsSync(join(skillerDir(home), f)));

export function readOnboarding(home: string): OnboardingView {
  const saved = readJsonOrNull(file(home), isRecord);
  if (saved && isWritten(saved.state)) {
    const step = isStep(saved.step) ? saved.step : 'welcome';
    return { state: saved.state, step, show: saved.state === 'active' };
  }
  return usedBefore(home) ? { state: 'done', step: 'welcome', show: false } : { state: 'new', step: 'welcome', show: true };
}

export function writeOnboarding(home: string, input: { state: Written; step?: OnboardingStep }): OnboardingView {
  if (!isRecord(input) || !isWritten(input.state)) throw new Error('state must be active, done or skipped');
  if (input.step !== undefined && !isStep(input.step)) throw new Error(`step must be one of ${ONBOARDING_STEPS.join(', ')}`);
  const step = input.step ?? readOnboarding(home).step;
  writeJsonAtomic(file(home), { version: 1, state: input.state, step, at: new Date().toISOString() });
  return readOnboarding(home);
}
