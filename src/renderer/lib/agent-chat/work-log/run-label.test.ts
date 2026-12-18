import { describe, expect, it } from 'vitest';
import { asDone, asOngoing, finishedRunLabel, liveRunLabel, runLeadIns } from './run-label';
import type { WorkLogSegment } from './segment-work-log';

type Part = {
  type: string;
  state?: string;
  input?: { text?: unknown; description?: string };
  name?: string;
};

const thought = (text: string, state = 'output-available'): Part => ({
  type: 'tool-Thinking',
  state,
  input: { text },
});
const step = (name: string, state = 'output-available'): Part => ({
  type: 'tool-Bash',
  state,
  name,
});
const stepLabel = (part: Part) => `step ${part.name}`;

describe('liveRunLabel', () => {
  it('holds a headline through the steps that follow it', () => {
    const parts = [thought("I'm checking the logs."), step('a'), step('b', 'input-available')];
    expect(liveRunLabel(parts, stepLabel)).toBe('Checking the logs');
  });

  it('hands over to the steps once a newer finished thought names no intent', () => {
    const parts = [
      thought("I'm checking the logs."),
      step('a'),
      thought('The logs are clean.'),
      step('edit', 'input-available'),
    ];
    expect(liveRunLabel(parts, stepLabel)).toBe('step edit');
  });

  it('keeps the earlier label while a newer thought is still streaming', () => {
    const parts = [
      thought("I'm checking the logs."),
      step('a'),
      thought("I'm fixing the", 'input-available'),
    ];
    expect(liveRunLabel(parts, stepLabel)).toBe('Checking the logs');
  });

  it('names the step in flight over one whose input is still being written', () => {
    const parts = [step('a', 'input-available'), step('b', 'input-streaming')];
    expect(liveRunLabel(parts, stepLabel)).toBe('step a');
  });

  it('says it is thinking only while a thought is actually streaming', () => {
    expect(liveRunLabel([thought('Hmm', 'input-available')], stepLabel)).toBe('Thinking');
    expect(liveRunLabel([thought('Done.')], stepLabel)).toBeUndefined();
  });

  it('follows the newest bold heading of a multi-section thought', () => {
    const parts = [
      thought('**Adding bonus buy**\n\nbody\n\n**Testing reel stops**\n\nbo', 'input-available'),
    ];
    expect(liveRunLabel(parts, stepLabel)).toBe('Testing reel stops');
  });
});

describe('finishedRunLabel', () => {
  it('names the run by the thought that opened it, not one after its last step', () => {
    const parts = [
      thought("I'm checking the logs."),
      step('a'),
      thought("I'm fixing the parser."),
      step('b'),
      thought("I'm writing up the fix."),
    ];
    expect(finishedRunLabel(parts)).toBe('Checking the logs');
  });

  it('falls back to the first headline among its steps', () => {
    const parts = [
      step('a'),
      thought("I'm fixing the parser."),
      step('b'),
      thought("I'm wrapping up."),
    ];
    expect(finishedRunLabel(parts)).toBe('Fixing the parser');
  });

  it('names the run by its headline even when its steps describe themselves', () => {
    const described = { ...step('a'), input: { description: 'Run the date tests' } };
    expect(finishedRunLabel([thought("I'm checking the logs."), described])).toBe(
      'Checking the logs',
    );
  });

  it('names nothing for a run that only thought, or whose thoughts name no intent', () => {
    expect(finishedRunLabel([thought("I'm drafting the reply.")])).toBeUndefined();
    expect(finishedRunLabel([thought('The tests pass.'), step('a')])).toBeUndefined();
  });
});

describe('runLeadIns', () => {
  it('carries the thoughts that closed one run, above the narration, into the next', () => {
    const closing = thought("I'm running the tests.");
    const run = (key: string, parts: Part[]): WorkLogSegment<Part> => ({
      kind: 'run',
      key,
      entries: parts.map((part, index) => ({ part, index })),
    });
    const segments: WorkLogSegment<Part>[] = [
      run('r1', [step('a'), closing]),
      { kind: 'part', index: 2, part: { type: 'text' } },
      run('r2', [step('b')]),
    ];
    expect(runLeadIns(segments)).toEqual([[], [], [closing]]);
  });
});

describe('asOngoing', () => {
  it.each([
    ['Run the date tests', 'Running the date tests'],
    ['Write the release notes', 'Writing the release notes'],
    ['Commit the pin', 'Committing the pin'],
    ['Check PR 832 state', 'Checking PR 832 state'],
    ['Chair watcher: wakes me', 'Chair watcher: wakes me'],
    ['Fresh build of the app', 'Fresh build of the app'],
  ])('%s → %s', (description, ongoing) => {
    expect(asOngoing(description)).toBe(ongoing);
  });
});

describe('asDone', () => {
  it.each([
    ['Check QA build progress', 'Checked QA build progress'],
    ['Create the branch', 'Created the branch'],
    ['Verify the fix', 'Verified the fix'],
    ['Copy the config', 'Copied the config'],
    ['Apply the patch', 'Applied the patch'],
    ['Deploy the relay', 'Deployed the relay'],
    ['Stop the dev server', 'Stopped the dev server'],
    ['Commit the pin', 'Committed the pin'],
    ['Run scoped coverage for PR1', 'Ran scoped coverage for PR1'],
    ['Build the app', 'Built the app'],
    ['Find stale branches', 'Found stale branches'],
    ['Read the config', 'Read the config'],
    ['Write the release notes', 'Wrote the release notes'],
    ['Chair watcher: wakes me', 'Chair watcher: wakes me'],
  ])('%s → %s', (description, done) => {
    expect(asDone(description)).toBe(done);
  });
});
