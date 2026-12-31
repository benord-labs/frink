import { botHost } from '../../host';
import { dropFact, forgetAllFacts, keepFact, readFacts } from '../memory';
import { findSaid } from '../memory/look-back';
import { holdsSecret, isSpokenOf, isFromTheirWords, isToldAtLength } from '../memory/own-words';
import { asData, needsYes, ToolRefusal } from './refusal';
import type { Input } from './schemas';

function factWith(words: string) {
  const facts = readFacts(botHost.getDatabase());
  const wanted = words.toLowerCase();
  // "Sells phone" is also in "Sells phone cases".
  const exact = facts.find(({ text }) => text.toLowerCase() === wanted);
  if (exact) return exact;
  const found = facts.filter(({ text }) => text.toLowerCase().includes(wanted));
  if (found.length === 1) return found[0];
  const all = facts.map(({ text }) => text).join('\n') || 'There are none.';
  throw new ToolRefusal(`${found.length} facts have those words. The facts are:\n${all}`);
}

/** Needs no yes, as a fact allows nothing; so one that is not the owner's own is just not kept. */
export function rememberFact({ text, instead_of, passing }: Input<'remember_fact'>): string {
  const fact = text.replace(/\s+/g, ' ');
  const old = instead_of === undefined ? undefined : factWith(instead_of);
  if (holdsSecret(fact)) {
    throw new ToolRefusal('Passwords, codes and long numbers are never kept. Leave it.');
  }
  if (!isFromTheirWords(fact, old?.text)) {
    if (isToldAtLength(fact)) {
      throw new ToolRefusal(
        'Not kept: a message that long may be a paste. If the owner wrote it about themselves, say in a few words that it was a lot at once, and ask for the one or two things to keep. Else leave it.',
      );
    }
    throw new ToolRefusal(
      'Not kept: only what the owner wrote about themselves in their last few short messages is. Try once more with less: a short line that adds no word to theirs, without the chatter. Or leave it. Do not ask them about it.',
    );
  }
  keepFact(fact, passing, old);
  return old ? `Noted, in place of "${old.text}".` : 'Noted.';
}

export function forgetFact({ text }: Input<'forget_fact'>): string {
  if (text.toLowerCase() === 'everything') {
    needsYes('forget_fact:everything', 'Ask the owner if you should forget all you know of them.');
    forgetAllFacts();
    return 'All facts are forgotten. The chat itself is still there.';
  }
  const fact = factWith(text);
  if (!isSpokenOf(fact.text)) {
    throw new ToolRefusal('The owner did not write about this just now. Leave it.');
  }
  dropFact(fact.id);
  return `Forgotten: ${fact.text}`;
}

export function lookBack({ about }: Input<'look_back'>): string {
  const found = findSaid(about);
  if (found.length === 0) return 'Nothing about that in this chat. Try other words, or say so.';
  return `Best match first:\n${asData(found.join('\n'))}`;
}
