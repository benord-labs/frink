import { eq } from 'drizzle-orm';
import { LAUNCH_FLAGS } from '../../../../shared/launch-flags';
import {
  type AgentRuntime,
  AI_PROVIDERS,
  type AiProviderId,
  selectableProviderIds,
} from '../../../../shared/lib/ai-providers';
import { codexModelsForAccount } from '../../../../shared/lib/codex-cli-models';
import {
  CLAUDE_PICKER_MODELS,
  codexModelToPickerItem,
  isClaudeUltraModel,
} from '../../../../shared/lib/models';
import { rememberedAgentModels } from '../../agent-runner/agent-models';
import { codexCatalogForModel } from '../../agent-runner/codex/usage';
import { claudeCodeCredentials, getDatabase } from '../../db';

type AgentModelRow = { id: string; name: string; ultra?: true };

/** Whether Frink has a login of this provider that works now. */
async function isSignedIn(agent: AiProviderId): Promise<boolean> {
  // Lazy: the credentials pull in the live sessions.
  const { getClaudeCodeTokenById, isResolvedCredential } = await import('../../credentials');
  const logins = getDatabase()
    .select({ id: claudeCodeCredentials.id })
    .from(claudeCodeCredentials)
    .where(eq(claudeCodeCredentials.type, agent))
    .all();
  const found = await Promise.all(logins.map(({ id }) => getClaudeCodeTokenById(id)));
  return found.some(isResolvedCredential);
}

type ReadRows = (wanted?: string) => Promise<AgentModelRow[]>;

/** The runtimes whose models Frink lists itself; any other agent reports its own. Codex's list is
 * read again when it lacks `wanted`, a model somebody named. */
const LISTED_MODELS: Partial<Record<AgentRuntime, ReadRows>> = {
  claude: async () => CLAUDE_PICKER_MODELS,
  codex: async (wanted) =>
    codexModelsForAccount(await codexCatalogForModel(wanted)).map(codexModelToPickerItem),
};

async function pickerRows(agent: AiProviderId, wanted?: string): Promise<AgentModelRow[]> {
  const listed = LISTED_MODELS[AI_PROVIDERS[agent].runtime];
  return listed ? listed(wanted) : rememberedAgentModels(agent);
}

export const AGENT_LOOKUPS = { isSignedIn, pickerRows };
export type AgentLookups = typeof AGENT_LOOKUPS;

/** Ultra runs many agents at once, which nobody watches here, so it is never offered. */
async function modelRows(lookups: AgentLookups, agent: AiProviderId, wanted?: string) {
  const rows = await lookups.pickerRows(agent, wanted);
  return rows.filter(({ id, ultra }) => !ultra && !isClaudeUltraModel(id));
}

/** The ids by the model's name, as one model has an id for each effort. */
function byName(rows: readonly AgentModelRow[]): Record<string, string[]> {
  const names = new Map<string, string[]>();
  for (const { id, name } of rows) names.set(name, [...(names.get(name) ?? []), id]);
  return Object.fromEntries(names);
}

async function signedIn(lookups: AgentLookups): Promise<AiProviderId[]> {
  const ids = selectableProviderIds(LAUNCH_FLAGS, process.platform);
  const answers = await Promise.all(ids.map((id) => lookups.isSignedIn(id)));
  return ids.filter((_id, index) => answers[index]);
}

const MODELS_UNKNOWN =
  'Frink learns its models from the first chat on it. Until then leave out `model`.';

/** The providers that are signed in, with their models. */
export async function listProviders(lookups: AgentLookups) {
  const ids = await signedIn(lookups);
  return Promise.all(
    ids.map(async (agent) => {
      const models = byName(await modelRows(lookups, agent));
      const isUnknown = Object.keys(models).length === 0;
      const { longName: name } = AI_PROVIDERS[agent];
      return { agent, name, models, ...(isUnknown && { note: MODELS_UNKNOWN }) };
    }),
  );
}

/** Why this provider cannot be asked, or has no such model; null when it can. */
export async function agentRefusal(
  lookups: AgentLookups,
  agent: AiProviderId,
  model: string | undefined,
): Promise<string | null> {
  const { longName } = AI_PROVIDERS[agent];
  const ids = await signedIn(lookups);
  if (!ids.includes(agent)) {
    const others = ids.length > 0 ? `You can ask: ${ids.join(', ')}.` : 'No other one is either.';
    return `${longName} is not signed in here. ${others} The owner can sign in to it in Settings, under AI providers.`;
  }
  if (model === undefined) return null;
  const rows = await modelRows(lookups, agent, model);
  if (rows.some(({ id }) => id === model)) return null;
  if (rows.length === 0) return `${longName} has no model ${model} here. ${MODELS_UNKNOWN}`;
  return `${longName} has no model ${model} here. Its models: ${JSON.stringify(byName(rows))}. For a model of another provider, pass \`agent\` too.`;
}
