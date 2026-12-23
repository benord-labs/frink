import { tmpdir } from 'node:os';
import type { Options } from '@anthropic-ai/claude-agent-sdk';
import type { CredentialResult } from '../../credentials';
import { buildOneShotClaudeLaunch, getBundledClaudeBinaryPath } from '../env';

/** Options for a Claude that sees only what Frink sends it: no tools, no saved session, no project,
 * and none of the person's settings, hooks or servers. */
export function isolatedClaudeOptions(credential: CredentialResult) {
  const { env, ...launch } = buildOneShotClaudeLaunch(credential);
  return {
    // Never a project folder: the CLI would show the model its git status and recent commits.
    cwd: tmpdir(),
    ...launch,
    env: { ...env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false' },
    // The binary download-claude-binary.mjs asserts CLAUDE_SECURESTORAGE_CONFIG_DIR support on.
    pathToClaudeCodeExecutable: getBundledClaudeBinaryPath(),
    settingSources: [],
    persistSession: false,
    settings: { disableAllHooks: true },
    tools: [],
    mcpServers: {},
    strictMcpConfig: true,
    permissionMode: 'default',
    includePartialMessages: false,
    canUseTool: async () => ({ behavior: 'deny', message: 'Tools are off.' }),
  } satisfies Options;
}
