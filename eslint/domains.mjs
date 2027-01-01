// DOMAIN REGISTRY — the closed vocabulary of lib/ domain folders.
//
// lib/ roots are folder-only (a flat file at lib/ root is a lint error), and a
// first-level lib/ subfolder must be one of the names below. This is what stops
// agents inventing junk-drawer folders (lib/misc/, lib/helpers/) or dumping
// files flat instead of picking a domain.
//
// ADDING A NEW DOMAIN is deliberate and cheap: append ONE name to the right
// array below (kebab-case, named after the CONCERN it owns — never a grab-bag
// like "misc"/"common"/"helpers"), and say why in the commit message.
// eslint.config.mjs imports this file. A new MAIN domain also requires an index.ts
// (module public API — enforceExistence applies under main/lib).

/** First-level domains under src/renderer/lib/ (renderer-process logic, by concern). */
export const RENDERER_LIB_DOMAINS = [
  'agent-chat',
  // Per-provider chat options: each AI provider's models and the controls its chats offer.
  'ai-providers',
  'analytics',
  // Web apps the user added to Frink, as the sidebar and their pages read them.
  'apps',
  'atoms',
  'audio',
  // Frink's bot as its page and sidebar row read it, and the routine being written.
  'bot',
  // The brief panel: which rows show, the answer being written, and its keyboard.
  'brief',
  // The in-app browser panel: page state, the native view slot, picker handoff to the composer.
  'browser',
  // Chat artifacts in the renderer: browser images and picked elements bound for the composer.
  'chat-artifacts',
  // The signed-in Codex account as the chat composer and Flows both read it (models, paid speeds).
  'codex',
  'code-editor',
  'commands',
  'file-links',
  'flow-rehearsal',
  'flows',
  // The Cmd+K box: what it lists for what is typed, and where each row leads.
  'go-to',
  'hooks',
  'hotkeys',
  'mascot',
  'mentions',
  // Placing main-process native views (browser pages, HTML artifacts) over a DOM slot.
  'native-view',
  // "Where was I": whether it is on, for its page and its sidebar row.
  'noticed',
  'perf',
  'plugins',
  'query-keys',
  'sentry',
  // The pages of Settings, as its own sidebar and the Cmd+K box list them.
  'settings',
  'stores',
  'tasks',
  // Reading a terminal pane's output, which the chat composer takes as an attachment.
  'terminal',
  'test-utils',
  'themes',
  'tree-navigation',
  'utils',
  // Reading replies aloud: the players, what is being read, and the voice settings.
  'voice',
  'webgl',
  'work-queue',
  'workspace-context',
  'worktree',
];

/**
 * Named root folders of src/main (no generic kebab match at main root). A new
 * root folder needs BOTH a one-line append here AND a named entry in
 * eslint.config.mjs mainStructure (shapes differ per root, so the config entry
 * stays hand-written).
 */
export const MAIN_ROOT_FOLDERS = ['lib', 'windows'];

/** First-level domains under src/main/lib/ (main-process modules, by domain). */
export const MAIN_LIB_DOMAINS = [
  'agent-runner',
  'agents',
  'analytics',
  // Web apps the user runs and added to Frink: their description, page and tool server.
  'apps',
  // Frink's bot: jobs apps and routines ask for, what a job may use, and the address apps call.
  'bot',
  // What needs the person across every chat, and sending back their answers.
  'brief',
  // The in-app browser: one native page view per tab, its CDP driver, tiers and safety policy.
  'browser',
  // Files and chat parts for images Frink tools publish into chats.
  'chat-artifacts',
  // Per-chat composer settings (model / Auto / Fast / Thinking) main owns for every window + phone.
  'chat-composer',
  'claude',
  // Command-line launch arguments (`frink <dir>`) parsed at startup.
  'cli',
  'cloud',
  // Go to definition in the code viewer: tsconfig ownership, module resolution, export positions.
  'code-navigation',
  'commands',
  'credentials',
  'custom-nodes',
  'db',
  'debug-ingest',
  'diagnostics',
  // Find-in-files: the content search worker, its runner, globs and the shared ignore policy.
  'file-search',
  'flows',
  'git',
  'integrations',
  // Chats waiting for an AI plan's usage limit to reset, and carrying them on.
  'limit-waits',
  'mcp',
  'mobile',
  // What was on the screen while the owner let Frink watch: its shape, rules, switch and memory.
  'noticed',
  'permissions',
  'platform',
  // Keeps the Mac awake while agents, background waits or Flow nodes are working.
  'power',
  // Project creation and GitHub cloning: insert-or-adopt by path, one clone per repo.
  'projects',
  'provider',
  'sentry',
  'skills',
  'socket',
  // Agents a chat started as separate chats: starting, following and ending them.
  'sub-agents',
  'task-executor',
  'tasks',
  'terminal',
  'test-utils',
  'trpc',
  // Speech for replies: the downloaded voice and its process, ElevenLabs, and the voice settings.
  'voice',
  'webhooks',
  'worktree',
];
