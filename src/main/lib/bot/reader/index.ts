import log from 'electron-log';
import { askClaudeOnce } from '../../claude/one-shot';
import { claudeLoginFor } from '../../claude/one-shot/chat-login';
import { readHome } from '../home/store';
import { botHost } from '../host';

// Reads what the owner's words mean, in any language. It is a Claude of its own that has no tools and is
// shown only those words and what they are about: never a page, so none can talk it into an answer.

/** It is asked while the owner waits, so a slow one counts as no answer. */
const TIMEOUT_MS = 15_000;

async function ask(question: string, input: string): Promise<string | null> {
  const home = readHome(botHost.getDatabase());
  const from = performance.now();
  try {
    const login = await claudeLoginFor(home ? [home.chatId] : []);
    const reply = await askClaudeOnce(login, input, {
      // The smallest model is quicker, but missed one yes in four: "sim", "bet", "tes".
      model: 'sonnet',
      thinking: { type: 'disabled' },
      systemPrompt: question,
      timeoutMs: TIMEOUT_MS,
    });
    // Each one is a use of the owner's Claude plan, so they can be counted. Not what was read.
    log.info(`[bot] read the owner's words in ${Math.round(performance.now() - from)} ms`);
    return reply?.text ?? null;
  } catch (error) {
    log.warn("[bot] could not read the owner's words", error);
    return null;
  }
}

/** Injection seam for tests; production keeps the default. */
export const readerHost = {
  /** The reply as it came; null for none, as without a Claude login. */
  ask,
};
