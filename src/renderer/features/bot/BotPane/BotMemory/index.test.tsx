// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BotFact } from '../../../../../shared/types/bot';
import { BotMemory } from '.';

afterEach(cleanup);

const FACTS: BotFact[] = [
  { id: 'a', text: 'Sells phones in Springfield' },
  { id: 'b', text: 'Hates long messages' },
];
const LETTERS: BotFact[] = ['a', 'b', 'c', 'd'].map((id) => ({ id, text: id }));
const button = (name: string): HTMLElement => screen.getByRole('button', { name });
const lines = (): (string | null)[] =>
  screen
    .queryAllByRole('listitem')
    .map((each) => each.querySelector('textarea')?.value ?? each.textContent);

/** Keeps the facts as main does. */
function Memory({ start = FACTS, onFact = () => {} }: { start?: BotFact[]; onFact?: () => void }) {
  const [facts, setFacts] = useState(start);
  return (
    <BotMemory
      facts={facts}
      onFact={onFact}
      onForgetFact={({ id }) => setFacts((now) => now.filter((each) => each.id !== id))}
      onRestoreFact={() => setFacts(FACTS)}
      onForgetAll={() => setFacts([])}
    />
  );
}

it('says something friendly while it knows nothing, and offers nothing to forget', () => {
  render(<Memory start={[]} />);
  expect(screen.getByText('Nothing yet. Tell me one thing about you!')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});

it('changes a line on Enter; Escape or an empty line keeps it', () => {
  const onFact = vi.fn();
  render(<Memory onFact={onFact} />);
  const type = (value: string, key: string): void => {
    const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Hates long messages' });
    box.focus();
    fireEvent.change(box, { target: { value } });
    fireEvent.keyDown(box, { key });
  };
  type('Something else', 'Escape');
  type('  ', 'Enter');
  expect(onFact).not.toHaveBeenCalled();
  expect(lines()).toEqual(FACTS.map(({ text }) => text));
  type(' Likes short\nmessages ', 'Enter');
  expect(onFact).toHaveBeenCalledExactlyOnceWith({ id: 'b', text: 'Likes short messages' });
});

it('forgets a line at once, and Undo brings it back to its place', () => {
  render(<Memory />);
  fireEvent.click(button('Forget: Sells phones in Springfield'));
  expect(lines()).toEqual(['ForgottenUndo', 'Hates long messages']);
  expect(document.activeElement).toBe(button('Undo'));
  fireEvent.click(button('Undo'));
  expect(lines()).toEqual(FACTS.map(({ text }) => text));
});

it('leaves the Undo where each line stood, when two are forgotten in a row', () => {
  render(<Memory start={LETTERS} />);
  fireEvent.click(button('Forget: a'));
  fireEvent.click(button('Forget: b'));
  expect(lines()).toEqual(['ForgottenUndo', 'c', 'd']);
  fireEvent.click(button('Forget: d'));
  expect(lines()).toEqual(['c', 'ForgottenUndo']);
});

it('does not take a double-click or a held key for a second press', () => {
  render(<Memory />);
  fireEvent.click(button('Forget everything'), { detail: 1 });
  fireEvent.click(button('Sure? Press again'), { detail: 2 });
  expect(lines()).toHaveLength(2);
  expect(fireEvent.keyDown(button('Sure? Press again'), { key: 'Enter', repeat: true })).toBe(
    false,
  );
  fireEvent.click(button('Sure? Press again'), { detail: 1 });
  expect(lines()).toEqual([]);
});

it('forgets everything only at a second press', () => {
  render(<Memory />);
  fireEvent.click(button('Forget everything'));
  fireEvent.blur(button('Sure? Press again'));
  fireEvent.click(button('Forget everything'));
  expect(lines()).toHaveLength(2);
  fireEvent.click(button('Sure? Press again'));
  expect(lines()).toEqual([]);
  expect(screen.getByText('Nothing yet. Tell me one thing about you!')).toBeTruthy();
});
