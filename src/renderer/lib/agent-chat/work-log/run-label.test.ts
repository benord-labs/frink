import { describe, expect, it } from 'vitest';
import {
  asDone,
  asOngoing,
  briefPhrase,
  finishedRunLabel,
  liveRunLabel,
  runLeadIns,
} from './run-label';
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
const described = (description: string): Part => ({ ...step('a'), input: { description } });
const NO_CLEAN_CUT = "I'm settling on the idea that a held session hasn't actually finished yet.";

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

  it('hands over to the steps when a finished thought has no short phrase', () => {
    const parts = [thought(NO_CLEAN_CUT), step('edit', 'input-available')];
    expect(liveRunLabel(parts, stepLabel)).toBe('step edit');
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
    expect(
      finishedRunLabel([thought("I'm checking the logs."), described('Run the date tests')]),
    ).toBe('Checking the logs');
  });

  it('passes over an opening thought with no short phrase for the next one', () => {
    const parts = [
      thought(NO_CLEAN_CUT),
      step('a'),
      thought("I'm checking the test file."),
      step('b'),
    ];
    expect(finishedRunLabel(parts)).toBe('Checking the test file');
  });

  it('falls back to the first command description that gives a short phrase, done', () => {
    const long = described(
      'Read how the re-declared test of the first clause ended (exit code only)',
    );
    expect(finishedRunLabel([long, described('Run the date tests')])).toBe('Ran the date tests');
  });

  it('does not say a command finished when its reply ended before the command did', () => {
    const cutOff = { ...described('Build the release'), state: 'input-available' };
    expect(finishedRunLabel([cutOff])).toBe('Build the release');
  });

  it('names nothing for a run that only thought, or whose thoughts name no intent', () => {
    expect(finishedRunLabel([thought("I'm drafting the reply.")])).toBeUndefined();
    expect(finishedRunLabel([thought('The tests pass.'), step('a')])).toBeUndefined();
  });
});

describe('briefPhrase', () => {
  it.each([
    ['Checking for an import cycle', 'Checking for an import cycle'],
    [
      'Checking that check:fallow passes on src/lib/date.ts',
      'Checking that check:fallow passes on src/lib/date.ts',
    ],
    ['Find and read lineUpBehind', 'Find and read lineUpBehind'],
    ['Drafting the merged entry now', 'Drafting the merged entry'],
    [
      'Checking whether the recorder is actually running',
      'Checking whether the recorder is running',
    ],
    [
      'Read the pending background work derivation and its UI users',
      'Read the pending background work derivation',
    ],
    ['Checking whether PR 750 can be closed as redundant', 'Checking whether PR 750 can be closed'],
    [
      'Check the time, disk, guards and API, rebuild the batch 22 script from the live list',
      'Check the time, disk, guards and API',
    ],
    [
      'Read how the second clause ended (exit code and log lines only), then check swap',
      'Read how the second clause ended',
    ],
    ['Light check: clock, changelog, recorder liveness', 'Light check'],
    ['Build QA app, record the flow, then ship the PR', 'Build QA app'],
    [
      'Treating this as an FYI rather than a question for me',
      'Treating this as an FYI rather than a question',
    ],
  ])('%s → %s', (text, brief) => {
    expect(briefPhrase(text)).toBe(brief);
  });

  it.each([
    ['an open quote', 'Weighing the "usage has been reset'],
    ['no clean cut within the ceiling', NO_CLEAN_CUT.replace("I'm s", 'S')],
    ['a single word', 'Survey'],
  ])('gives nothing for %s', (_case, text) => {
    expect(briefPhrase(text)).toBeUndefined();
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
