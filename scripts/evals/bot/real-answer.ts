import { load } from './told';

type Value = string | boolean | { [field: string]: string | number };
type Call = [tool: string, input: { [name: string]: Value }];
/** What the last of these tools of the bot's chat really answers, after the ones before it. */
export type RealAnswer = { calls: Call[] };

export type Answer = { text: string; isError: boolean };

/** Calls the tools in `root` on an empty database of their own; null when one is not there, or one that
 * has to work first does not. */
export async function readRealAnswer(root: string, { calls }: RealAnswer): Promise<Answer | null> {
  const { freshDb } = await load(root, 'db/test-utils/fresh-db.ts');
  const { appStorage } = await load(root, 'apps/installed.ts');
  const { botHost } = await load(root, 'bot/host.ts');
  const { homeHost } = await load(root, 'bot/home/host.ts');
  const { callHomeTool } = await load(root, 'bot/home/tools/index.ts');
  const db = freshDb();
  appStorage.getDatabase = () => db;
  Object.assign(botHost, { getDatabase: () => db, briefChanged: () => undefined });
  Object.assign(homeHost, { waitingInFrink: async () => [] });
  let answer: Answer | null = null;
  for (const [name, input] of calls) {
    if (answer?.isError) {
      console.log(`No real answer of ${name}. Before it: ${answer.text}`);
      return null;
    }
    // oxlint-disable-next-line no-await-in-loop -- each call acts on what the one before it left
    const result = await callHomeTool({ name, arguments: input });
    if (!result) return null;
    answer = { text: result.content[0].text, isError: result.isError };
  }
  return answer;
}
