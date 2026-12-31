import { getPluginDefinition } from '../../../../shared/integrations';
import { vendorPluginMcpServerName } from '../../../../shared/lib/mcp-tool-name';
import { listConnectedPluginIds } from '../../integrations/plugin-node-derivation';
import { fetchServerDescriptors } from '../../integrations/plugin-node-derivation/schema-cache';
import type { McpToolDescriptor } from '../../mcp/tools-probe';

/** A service the owner connected in Frink, such as their mail, with its tools as Claude names them. */
export type Service = { name: string; server: string; reads: string[]; others: string[] };
export type Services = {
  reached: Service[];
  /** The names of those that did not answer, or do not say of any tool given here that it only reads. */
  missed: string[];
};

const REACH_MS = 15_000;

/** What a look reads, and with which tools: few, as each costs on every look and some have fifty. */
export const LOOKED_IN = new Map([
  ['gmail', ['search_threads', 'get_thread']],
  [
    'clickup',
    [
      'clickup_resolve_assignees',
      'clickup_filter_tasks',
      'clickup_get_task',
      'clickup_get_task_comments',
    ],
  ],
  ['linear', ['list_issues', 'get_issue', 'list_comments']],
  ['shortcut', ['users-get-current', 'stories-search', 'stories-get-by-id']],
  ['atlassian', ['searchJiraIssuesUsingJql', 'getJiraIssue']],
]);

/** What Frink knows of the services connected in it. */
const FRINK = { listConnectedPluginIds, fetchServerDescriptors };

const lookedIn = (frink: typeof FRINK): string[] =>
  [...frink.listConnectedPluginIds()].filter((id) => LOOKED_IN.has(id));

export const servicesLookedIn = (frink = FRINK): string[] =>
  lookedIn(frink).map((id) => getPluginDefinition(id)?.name ?? id);

const toolName = (server: string, tool: string): string =>
  `mcp__${server}__${tool.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

/** Only a tool its own service marks as reading, and not also as able to destroy, counts as one. */
const isReading = ({ annotations }: McpToolDescriptor): boolean =>
  annotations?.readOnlyHint === true && annotations.destructiveHint !== true;

function sortTools(pluginId: string, server: string, tools: McpToolDescriptor[]): Service {
  const isGiven = (tool: McpToolDescriptor) =>
    isReading(tool) && LOOKED_IN.get(pluginId)?.includes(tool.name);
  const named = (given: boolean) =>
    tools.filter((tool) => !!isGiven(tool) === given).map(({ name }) => toolName(server, name));
  const others = named(false);
  // Two names may become the same one for Claude; it reads only if both do.
  const reads = named(true).filter((name) => !others.includes(name));
  return { name: getPluginDefinition(pluginId)?.name ?? pluginId, server, reads, others };
}

async function reach(
  asked: ReturnType<typeof FRINK.fetchServerDescriptors>,
  pluginId: string,
  server: string,
): Promise<Service | null> {
  const late = new Promise<null>((resolve) => {
    setTimeout(() => resolve(null), REACH_MS).unref();
  });
  const found = await Promise.race([asked, late]).catch(() => null);
  const service = found?.ok ? sortTools(pluginId, server, [...found.byTool.values()]) : null;
  return service?.reads.length ? service : null;
}

/** Those of them the owner connected and has turned on, asked now for what their tools do. */
export async function connectedServices(frink = FRINK): Promise<Services> {
  const servers = lookedIn(frink).flatMap((pluginId) => {
    const plugin = getPluginDefinition(pluginId);
    return (plugin?.contents.mcpServers ?? []).flatMap(({ id }) => {
      const server = vendorPluginMcpServerName(pluginId, id);
      return server ? [{ pluginId, id, server, name: plugin?.name ?? pluginId }] : [];
    });
  });
  const answers = await Promise.all(
    servers.map(({ pluginId, id, server }) =>
      reach(frink.fetchServerDescriptors(pluginId, id), pluginId, server),
    ),
  );
  return {
    reached: answers.flatMap((service) => service ?? []),
    missed: servers.flatMap(({ name }, n) => (answers[n] ? [] : [name])),
  };
}
