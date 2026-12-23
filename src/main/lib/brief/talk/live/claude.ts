import type { Options } from '@anthropic-ai/claude-agent-sdk';
import { isolatedClaudeOptions } from '../../../claude/one-shot/options';
import { type CredentialResult, isResolvedCredential } from '../../../credentials';
import { NoLogin, type OpenSession } from '../brain';
import { createToolServer, SYSTEM_PROMPT, type ToolDeps } from '../tools';

/** How Claude is run for a conversation: quick, and with no tools but Frink's own. */
export const claudeForTalk = (credential: CredentialResult) =>
  ({
    ...isolatedClaudeOptions(credential),
    model: 'sonnet',
    effort: 'low',
    thinking: { type: 'disabled' },
    systemPrompt: SYSTEM_PROMPT,
    includePartialMessages: true,
    canUseTool: async (name, input) =>
      name.startsWith('mcp__frink__')
        ? { behavior: 'allow', updatedInput: input }
        : { behavior: 'deny', message: 'Tools are off.' },
  }) satisfies Options;

/** Opens Claude on the person's default Claude login. */
export function openClaude(
  readCredential: () => Promise<CredentialResult>,
  deps: Omit<ToolDeps, 'guard'>,
): OpenSession {
  return async (messages, guard) => {
    const [credential, sdk] = await Promise.all([
      readCredential(),
      import('@anthropic-ai/claude-agent-sdk'),
    ]);
    if (!isResolvedCredential(credential)) throw new NoLogin('There is no Claude login.');
    const frink = createToolServer(sdk, { ...deps, guard });
    const options = { ...claudeForTalk(credential), mcpServers: { frink } };
    return sdk.query({ prompt: messages, options });
  };
}
