import { vendorPluginMcpTitle } from '../../integrations/vendor-plugin-owner';
import { BROWSER_GRANT_TOOLS } from '../../types/browser';
import { PATH_TOOLS } from '../../types/permissions';
import { parseMcpToolFullName } from '../mcp-tool-name';
import { mcpQuestion, type QuestionPart } from './mcp-question';

export type PermissionKind = 'bash' | 'browser' | 'file' | 'flow' | 'mcp' | 'tool';

const BROWSER_TOOLS: ReadonlySet<string> = new Set(Object.values(BROWSER_GRANT_TOOLS));

export function permissionKind(tool: string, isBash: boolean): PermissionKind {
  if (isBash) return 'bash';
  if (BROWSER_TOOLS.has(tool)) return 'browser';
  if (PATH_TOOLS.has(tool)) return 'file';
  if (!tool.startsWith('mcp__')) return 'tool';
  return parseMcpToolFullName(tool)?.toolName === 'frink_flows_patch' ? 'flow' : 'mcp';
}

type Asked = {
  kind: PermissionKind;
  tool: string;
  /** The command, file path or site it is about; empty when there is none. */
  path: string;
  /** The project a file is in; null for a file outside it. */
  project: string | null;
};

function siteName(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}

function fileQuestion({ tool, project }: Asked): QuestionPart[] {
  const asked: QuestionPart[] = [{ text: 'Allow ' }, { text: tool.toLowerCase(), as: 'strong' }];
  if (project === null) return [...asked, { text: ' for an external path?' }];
  return [...asked, { text: ' in ' }, { text: project, as: 'project' }, { text: '?' }];
}

function browserQuestion({ tool, path }: Asked): QuestionPart[] {
  const site: QuestionPart = { text: siteName(path), as: 'strong' };
  if (tool === BROWSER_GRANT_TOOLS.script)
    return [
      { text: 'Let the agent run its own code on ' },
      site,
      {
        text: ' in the browser? It can read and change anything there, signed in as you if you are.',
      },
    ];
  if (tool === BROWSER_GRANT_TOOLS.send) return [{ text: 'Send this on ' }, site, { text: '?' }];
  return [
    { text: 'Let the agent use ' },
    site,
    { text: ' in the browser? It can read and click there, signed in as you if you are.' },
  ];
}

/** What a permission request asks, in words. The desktop draws a command, a Flow's changes and a tool
 * it does not know in place of a sentence. */
export function permissionQuestion(asked: Asked): QuestionPart[] {
  switch (asked.kind) {
    case 'bash':
      return [{ text: 'Run this command?' }];
    case 'browser':
      return browserQuestion(asked);
    case 'file':
      return fileQuestion(asked);
    case 'flow':
      return [{ text: 'Let the agent change a Flow?' }];
    case 'mcp':
      return mcpQuestion(asked.tool, vendorPluginMcpTitle);
    case 'tool':
      return [{ text: `Let the agent use ${asked.tool}?` }];
  }
}

/** The project a chat's requests name, as its owner reads it. */
export const askedProject = (name: string | undefined): string => name?.trim() || 'this project';
