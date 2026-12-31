import { getPluginDefinition } from '../../../../shared/integrations';
import { vendorPluginMcpOwner } from '../../../../shared/integrations/vendor-plugin-owner';
import {
  isFrinkOwnedMcpTool,
  parseMcpToolFullName,
  vendorPluginMcpServerName,
} from '../../../../shared/lib/mcp-tool-name';
import { fetchServerDescriptors } from '../../integrations/plugin-node-derivation/schema-cache';
import { getGlobalMcpServers, getMcpCredentials } from '../../mcp/config';
import {
  fetchMcpToolDescriptors,
  fetchMcpToolDescriptorsStdio,
  type McpToolDescriptor,
} from '../../mcp/tools-probe';
import { isAppServer } from '../scope';
import { type Sender, type SendRule, sendRuleOrAsk } from './rule';

/** A service's tools seldom change, and a chat may call one many times in a reply. */
const KEEP_MS = 10 * 60_000;

async function toolsOf(serverName: string): Promise<McpToolDescriptor[]> {
  const plugin = vendorPluginMcpOwner(serverName);
  if (plugin) {
    const server = getPluginDefinition(plugin.id)?.contents.mcpServers.find(
      ({ id }) => vendorPluginMcpServerName(plugin.id, id) === serverName,
    );
    const listed = server && (await fetchServerDescriptors(plugin.id, server.id));
    return listed?.ok ? [...listed.byTool.values()] : [];
  }
  const config = (await getGlobalMcpServers())[serverName];
  if (!config) return [];
  const saved = await getMcpCredentials(serverName);
  const listed = config.url
    ? await fetchMcpToolDescriptors(config.url, saved?.headers, serverName)
    : await fetchMcpToolDescriptorsStdio(
        { command: config.command ?? '', args: config.args, env: saved?.env },
        serverName,
      );
  return listed.ok ? listed.tools : [];
}

/** Says of itself that it only reads, or that what it changes can be undone and reaches nobody, as a
 * draft does. */
const staysHere = ({ annotations }: McpToolDescriptor): boolean =>
  annotations?.readOnlyHint === true ||
  (annotations?.destructiveHint === false && annotations.openWorldHint === false);

const known = new Map<string, { at: number; tools: Promise<McpToolDescriptor[]> }>();

function knownTools(serverName: string): Promise<McpToolDescriptor[]> {
  const kept = known.get(serverName);
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.tools;
  const tools = toolsOf(serverName)
    .catch((): McpToolDescriptor[] => [])
    .then((listed) => {
      // One that did not answer is asked again at the next call.
      if (listed.length === 0) known.delete(serverName);
      return listed;
    });
  known.set(serverName, { at: Date.now(), tools });
  return tools;
}

/** What holds a call to a connected service's tool: `free` when it only reads or keeps a private draft,
 * else as for any message. The owner's own rules still apply to what is free. */
export async function serviceRule(sender: Sender, tool: string): Promise<SendRule> {
  const named = parseMcpToolFullName(tool);
  if (!named || isFrinkOwnedMcpTool(tool) || isAppServer(named.serverName)) return 'free';
  const rule = sendRuleOrAsk(sender);
  if (rule === 'free') return rule;
  const listed = (await knownTools(named.serverName)).find(({ name }) => name === named.toolName);
  return listed && staysHere(listed) ? 'free' : rule;
}

export const forgetServices = (): void => known.clear();
