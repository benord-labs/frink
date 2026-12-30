import type { HookCallbackMatcher } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import type { ClaudeTurnContext } from '../../claude-turn-context';

// Only what the search engine found. The rest of an answer, and all of what WebFetch says of a page, can
// repeat the agent's own words, so an address it made up would come back as one it was shown.
const foundSchema = z.object({
  results: z.array(
    z.union([
      z.object({ content: z.array(z.object({ url: z.string() })) }),
      z.string().transform(() => ({ content: [] })),
    ]),
  ),
});

/** A turn with limits may open only the addresses it was shown. */
export const noteAddresses = (activeTurn: () => ClaudeTurnContext | null): HookCallbackMatcher => ({
  matcher: 'WebSearch',
  hooks: [
    async (input) => {
      const found =
        input.hook_event_name === 'PostToolUse' && foundSchema.safeParse(input.tool_response).data;
      if (found) {
        activeTurn()?.limit?.saw(
          found.results.flatMap(({ content }) => content.map(({ url }) => url)),
        );
      }
      return {};
    },
  ],
});
