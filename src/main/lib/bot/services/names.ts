import { getPluginDefinition } from '../../../../shared/integrations';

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

export const serviceName = (pluginId: string): string =>
  getPluginDefinition(pluginId)?.name ?? pluginId;

/** Those a look can read in, by the names the owner knows them by. */
export const SERVICE_NAMES = [...LOOKED_IN.keys()].map(serviceName);
