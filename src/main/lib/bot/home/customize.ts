import type { Cookie } from 'electron';
import type { BotConnection, BotCustomize } from '../../../../shared/types/bot';
import { listApps } from '../../apps';
import { readPlugins } from '../../integrations/plugin-list';
import { botHost } from '../host';
import { homeHost } from './host';

/** Names sites give the cookie that keeps somebody signed in. */
const SIGN_IN =
  /(?:^|[^a-z])(?:auth|login|session|sess|sid|token|user)(?:[^a-z]|$)|sess(?:ion)?id/i;

/** Sites the browser looks signed in to: a cookie by such a name, that pages themselves can't read. */
export function countSignedIn(cookies: Pick<Cookie, 'domain' | 'httpOnly' | 'name'>[]): number {
  const kept = cookies.filter(({ httpOnly, name }) => httpOnly && SIGN_IN.test(name));
  return new Set(kept.map(({ domain = '' }) => domain.replace(/^\.|^\.?www\./, ''))).size;
}

async function appConnections(): Promise<BotConnection[]> {
  return (await listApps()).flatMap(({ id, name, icon, tools }) =>
    tools === 'none' ? [] : [{ id, kind: 'app', name, icon, connected: tools === 'on' }],
  );
}

/** What most people have use for, best first. One Frink can't connect yet is left out. */
const SUGGESTED = ['google-calendar', 'google-drive', 'notion', 'canva', 'zoom', 'clickup'];
const SHOWN = 3;

type Connectors = { added: BotConnection[]; others: BotConnection[] };

/** The connectors the owner added and left on, and the others whose tools they can add. One with tools for chats
 * counts as connected by those. */
async function readConnectors(): Promise<Connectors> {
  const [plugins, tools] = await Promise.all([
    readPlugins(botHost.getDatabase()),
    homeHost.connectorTools(),
  ]);
  const has = (list: { pluginName: string }[], id: string) =>
    list.some(({ pluginName }) => pluginName === id);
  const found: Connectors = { added: [], others: [] };
  for (const { definition, installation, connections } of plugins) {
    const { id, name, icon, availability, contents } = definition;
    const connector = { id, kind: 'connector' as const, name, icon, connected: false };
    if (installation?.isInstalled && installation.isEnabled) {
      const hasAccount = connections.some(({ isActive }) => isActive);
      const connected = has(tools.connected, id) || (hasAccount && !has(tools.awaitingAuth, id));
      found.added.push({ ...connector, connected });
    } else if (availability === 'available' && contents.mcpServers.length > 0) {
      found.others.push(connector);
    }
  }
  return found;
}

/** What the bot has to work with, as it is now. */
export async function readCustomize(): Promise<BotCustomize> {
  const [cookies, apps, connectors, phonePaired] = await Promise.all([
    homeHost.cookies().catch(() => null),
    appConnections(),
    readConnectors(),
    homeHost.isPhonePaired(),
  ]);
  const own = [...apps, ...connectors.added];
  const suggested = SUGGESTED.flatMap((id) => connectors.others.filter((each) => each.id === id));
  const shown = suggested.slice(0, Math.max(0, SHOWN - own.length));
  return {
    signedInSites: cookies && countSignedIn(cookies),
    connections: [...own, ...shown],
    more: connectors.others.filter((each) => !shown.includes(each)),
    phonePaired,
    voiceReady: homeHost.isVoiceReady(),
  };
}
