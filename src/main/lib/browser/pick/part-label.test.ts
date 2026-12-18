import { describe, expect, it } from 'vitest';
import { type PartFacts, partLabel } from './part-label';

const facts = (over: Partial<PartFacts>): PartFacts => ({
  role: 'generic',
  name: '',
  text: '',
  tag: 'div',
  components: [],
  ...over,
});

describe('partLabel', () => {
  it('names a part by what it is and what it says', () => {
    expect(partLabel(facts({ role: 'button', name: 'Start free trial', tag: 'button' }))).toBe(
      'Button “Start free trial”',
    );
    expect(partLabel(facts({ role: 'textbox', name: 'Email', tag: 'input' }))).toBe(
      'Text box “Email”',
    );
  });

  it('falls back to the first line of visible text, cut to a chip’s length', () => {
    const text = 'Try searching to get started\nStart watching videos to help us build a feed';
    expect(partLabel(facts({ text }))).toBe('Box “Try searching to get started”');
    expect(partLabel(facts({ text: 'A heading that goes on for far too long to show' }))).toBe(
      'Box “A heading that goes on for far…”',
    );
  });

  it('calls a plain box by its component, and the body the whole page', () => {
    expect(partLabel(facts({ components: ['PricingCard'], text: 'Pro' }))).toBe(
      'PricingCard “Pro”',
    );
    expect(partLabel(facts({ role: 'RootWebArea', tag: 'body', text: 'Everything' }))).toBe(
      'Whole page',
    );
    expect(partLabel(facts({ role: 'image', tag: 'img' }))).toBe('Image');
  });

  it('strips characters a page could use to hide text', () => {
    const hidden = String.fromCodePoint(0x200b, 0x202e);
    expect(partLabel(facts({ role: 'link', name: `Pay${hidden}now`, tag: 'a' }))).toBe(
      'Link “Paynow”',
    );
  });
});
