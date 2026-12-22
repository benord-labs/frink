// Reset bookkeeping adapted from T3 Code (apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts),
// MIT licence. The blocked reply repeats its limit info; unchanged rate_limit_event frames are not.
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { metersModel } from '../../../../shared/types/rate-limit';

const RateLimitInfo = z.object({
  status: z.string().optional(),
  rateLimitType: z.string().default('unknown'),
  // Epoch seconds on the wire.
  resetsAt: z.number().positive().optional().catch(undefined),
  overageStatus: z.string().optional(),
  isUsingOverage: z.boolean().optional(),
  overageInUse: z.boolean().optional(),
});
type RateLimitInfo = z.infer<typeof RateLimitInfo>;

const LimitFrame = z.union([
  z.object({ type: z.literal('rate_limit_event'), rate_limit_info: RateLimitInfo }),
  z.object({
    type: z.literal('assistant'),
    error: z.literal('rate_limit'),
    api_error_params: z.object({ rate_limit_info: RateLimitInfo }),
  }),
]);

/** The main agent's own reply names its model. A subagent's (with a parent tool call) does not
 * count, nor does the CLI's `<synthetic>` stand-in, such as the blocked reply itself. */
const MainReply = z.object({
  type: z.literal('assistant'),
  parent_tool_use_id: z.null().optional(),
  message: z.object({
    model: z
      .string()
      .min(1)
      .refine((model) => model !== '<synthetic>'),
  }),
});

/** Paid overage keeps the chat running past the window, so that window does not block it. */
function overageAllowed(info: RateLimitInfo): boolean {
  return (
    info.overageStatus === 'allowed' ||
    info.overageStatus === 'allowed_warning' ||
    info.isUsingOverage === true ||
    info.overageInUse === true
  );
}

function rateLimitInfoOf(frame: SDKMessage): RateLimitInfo | undefined {
  if (frame.type !== 'rate_limit_event' && frame.type !== 'assistant') return undefined;
  const parsed = LimitFrame.safeParse(frame);
  if (!parsed.success) return undefined;
  return 'rate_limit_info' in parsed.data
    ? parsed.data.rate_limit_info
    : parsed.data.api_error_params.rate_limit_info;
}

/** When a blocked chat may run again. `perModel` when a model's own weekly window sets that time,
 * which holds no other chat on the login. */
export type LimitReset = { resetsAt: number | null; perModel: boolean };

/** One turn's blocked windows and when each resets. */
export function limitResetTracker() {
  const rejected = new Map<string, number | null>();
  let model: string | null = null;
  return {
    note(frame: SDKMessage): void {
      model = MainReply.safeParse(frame).data?.message.model ?? model;
      const info = rateLimitInfoOf(frame);
      if (!info) return;
      if (info.status === 'rejected' && !overageAllowed(info)) {
        // A later frame that leaves the reset out keeps the one an earlier frame gave.
        const known = rejected.get(info.rateLimitType) ?? null;
        rejected.set(
          info.rateLimitType,
          info.resetsAt === undefined ? known : info.resetsAt * 1000,
        );
      } else if (info.status === 'allowed' || info.status === 'allowed_warning') {
        rejected.delete(info.rateLimitType);
      } else if (overageAllowed(info)) rejected.delete(info.rateLimitType);
    },
    /** The latest reset of the blocked windows that meter this chat's model, since all must clear;
     * null when one is unknown. Another model's weekly window never holds this chat. */
    reset(): LimitReset {
      let latest = { at: 0, shared: true };
      for (const [window, at] of rejected) {
        if (!metersModel(window, model)) continue;
        if (at === null) return { resetsAt: null, perModel: false };
        // A window that meters no model in particular is shared by the whole login, and wins a tie.
        const shared = metersModel(window, null);
        if (at > latest.at || (shared && at === latest.at)) latest = { at, shared };
      }
      return { resetsAt: latest.at || null, perModel: !latest.shared };
    },
  };
}
