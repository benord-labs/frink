import type { BrowserWindow } from 'electron';
import { createGitRouter } from '../../git';
import { router } from '../index';
import { agentAccountsRouter } from './agent-accounts';
import { agentsRouter } from './agents';
import { analyticsRouter } from './analytics';
import { appsRouter } from './apps';
import { botRouter } from './bot';
import { briefRouter } from './brief';
import { browserRouter } from './browser';
import { chatsRouter } from './chats';
import { chatFoldersRouter } from './chats/folders';
import { claudeRouter } from './claude';
import { claudeCodeRouter } from './claude-code';
import { claudeSettingsRouter } from './claude-settings';
import { commandsRouter } from './commands';
import { customNodesRouter } from './custom-nodes';
import { debugRouter } from './debug';
import { explainRouter } from './explain';
import { externalRouter } from './external';
import { filesRouter } from './files';
import { flowsRouter } from './flows';
import { hooksRouter } from './hooks';
import { integrationsRouter } from './integrations';
import { limitWaitsRouter } from './limit-waits';
import { listeningRouter } from './listening';
import { handOversRouter } from './hand-overs';
import { loginsRouter } from './logins';
import { mcpRouter } from './mcp';
import { mobileRouter } from './mobile';
import { permissionsRouter } from './permissions';
import { pluginsRouter } from './plugins';
import { powerRouter } from './power';
import { projectsRouter } from './projects';
import { secretRequestsRouter } from './secret-requests';
import { skillsRouter } from './skills';
import { socketRouter } from './socket';
import { subAgentsRouter } from './sub-agents';
import { tasksRouter } from './tasks';
import { terminalRouter } from './terminal';
import { talkRouter } from './talk';
import { trayRouter } from './tray';
import { triggerBindingsRouter } from './trigger-bindings';
import { triggerRulesRouter } from './trigger-rules';
import { triggerSetupRouter } from './trigger-setup';
import { usageRouter } from './usage';
import { usageHistoryRouter } from './usage-history';
import { voiceRouter } from './voice';
import { worktreeConfigRouter } from './worktree-config';

/**
 * Create the main app router
 * Uses getter pattern to avoid stale window references
 */
export function createAppRouter(_getWindow: () => BrowserWindow | null) {
  return router({
    projects: projectsRouter,
    chats: chatsRouter,
    chatFolders: chatFoldersRouter,
    claude: claudeRouter,
    claudeCode: claudeCodeRouter,
    claudeSettings: claudeSettingsRouter,
    terminal: terminalRouter,
    bot: botRouter,
    brief: briefRouter,
    browser: browserRouter,
    explain: explainRouter,
    external: externalRouter,
    files: filesRouter,
    flows: flowsRouter,
    customNodes: customNodesRouter,
    debug: debugRouter,
    skills: skillsRouter,
    agents: agentsRouter,
    agentAccounts: agentAccountsRouter,
    analytics: analyticsRouter,
    apps: appsRouter,
    hooks: hooksRouter,
    worktreeConfig: worktreeConfigRouter,
    commands: commandsRouter,
    mcp: mcpRouter,
    mobile: mobileRouter,
    permissions: permissionsRouter,
    plugins: pluginsRouter,
    power: powerRouter,
    limitWaits: limitWaitsRouter,
    listening: listeningRouter,
    talk: talkRouter,
    tray: trayRouter,
    tasks: tasksRouter,
    integrations: integrationsRouter,
    triggerRules: triggerRulesRouter,
    triggerSetup: triggerSetupRouter,
    triggerBindings: triggerBindingsRouter,
    secretRequests: secretRequestsRouter,
    handOvers: handOversRouter,
    logins: loginsRouter,
    socket: socketRouter,
    subAgents: subAgentsRouter,
    usage: usageRouter,
    usageHistory: usageHistoryRouter,
    voice: voiceRouter,
    // Git operations - named "changes" to match Superset API
    changes: createGitRouter(),
  });
}

/**
 * Export the router type for client usage
 */
export type AppRouter = ReturnType<typeof createAppRouter>;
