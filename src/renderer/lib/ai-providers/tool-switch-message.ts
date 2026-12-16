// The toast shown when the coding tool behind your work changes: what followed you, then
// the deltas. Keep in sync by hand with "What follows you" in user-docs/portable-across-tools.md.

import { toast } from 'sonner';
import { AI_PROVIDERS, type AiProviderId } from '../../../shared/lib/ai-providers';

// A provider without a checked sentence here (null) gets the caller's plain toast instead.
const SWITCH_DESCRIPTION = {
  'claude-code':
    "Your MCP servers, skills, commands & agents came with you. Two things change: agent tool limits are now fully enforced (exact per-tool rules), and agent models reset to Claude's default.",
  // Codex runs through the app-server with the permission gate enforcing exact
  // per-tool rules, like Claude — so no advisory caveat.
  codex:
    "Your MCP servers, skills, commands & agents came with you. Two things change: agent tool limits are now fully enforced (exact per-tool rules), and agent models reset to OpenAI's default.",
  opencode:
    "Frink's own tools came with you, including the in-app browser. Your MCP servers, commands, agents and hooks don't reach OpenCode chats yet.",
  copilot:
    "Frink's own tools came with you, including the in-app browser. Your MCP servers, commands, agents, skills and hooks don't reach Copilot chats yet.",
  cursor: null,
  grok: null,
} satisfies Record<AiProviderId, string | null>;

/**
 * The at-switch toast title + description, or `null` when there is no tool change
 * to announce (same tool, or the new tool is unknown — the caller then shows its
 * plain fallback toast). A `null` resolved old type means the workspace default
 * (Claude Code).
 */
export function describeToolSwitch(
  oldType: AiProviderId | null | undefined,
  newType: AiProviderId | null | undefined,
): { title: string; description: string } | null {
  if (!newType || (oldType ?? 'claude-code') === newType) return null;
  const description = SWITCH_DESCRIPTION[newType];
  return description
    ? { title: `Now running on ${AI_PROVIDERS[newType].name}`, description }
    : null;
}

/**
 * Fire the at-switch toast: the "what changed" message when the tool actually
 * changed, otherwise the caller's plain `fallback`. Shared by both switch
 * surfaces (the header AccountIndicator and Settings → AccountsList) so the
 * toast shape stays identical.
 */
export function notifyToolSwitch(
  oldType: AiProviderId | null | undefined,
  newType: AiProviderId | null | undefined,
  fallback: string,
): void {
  const message = describeToolSwitch(oldType, newType);
  if (message) {
    // 12s: the ~35-word description needs a comfortable single-pass read (sonner
    // also pauses on hover/focus); plain fallbacks use the default duration.
    toast.success(message.title, { description: message.description, duration: 12000 });
  } else {
    toast.success(fallback);
  }
}
