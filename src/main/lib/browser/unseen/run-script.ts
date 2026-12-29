import { z } from 'zod';
import { type BrowserCdp, CdpProtocolError, PageNavigatedError } from '../driver';
import { NO_PRINTING } from './no-printing';

const RESULT_MAX_BYTES = 1024 * 1024;
const ERROR_MAX_CHARS = 500;
const WORLD = 'frink-read';
const NO_JSON = 'The script has to end in a value that is JSON.';
const TOO_BIG = 'What the script ends in is over 1 MB.';

/** Runs in the page, so what is too big never leaves it. */
const TO_JSON = `function (value, max) {
  const json = JSON.stringify(value);
  return { url: location.href, json: json && json.length > max ? null : json };
}`;

const createdSchema = z.object({
  context: z.object({
    id: z.number(),
    name: z.literal(WORLD),
    origin: z.string(),
    uniqueId: z.string(),
  }),
});
const saidSchema = z.object({ url: z.string(), json: z.string().nullish() });

type RemoteValue = {
  objectId?: string;
  value?: string | number | boolean | null;
  unserializableValue?: string;
  description?: string;
};
type Reply = {
  result: RemoteValue;
  exceptionDetails?: { text: string; exception?: RemoteValue };
};

export type ScriptRun = {
  script: string;
  /** Origins it may run on. */
  sites: readonly string[];
  timeoutMs: number;
};

/** `gone`: the page is on no such site, or left the document the script was in. */
export type ScriptEnd = { url: string; json: string } | { error: string } | 'gone';

/** A world of its own in the document the main frame shows now; null when that is on no such site.
 * Chromium refuses its unique id once that document is gone, so nothing runs in another. */
async function openWorld(cdp: BrowserCdp, { sites, timeoutMs }: ScriptRun): Promise<string | null> {
  const worlds = new Map<number, z.output<typeof createdSchema>['context']>();
  const stop = cdp.on((method, params, sessionId) => {
    if (method !== 'Runtime.executionContextCreated' || sessionId) return;
    const created = createdSchema.safeParse(params);
    if (created.success) worlds.set(created.data.context.id, created.data.context);
  });
  const send = <T>(method: string, params = {}) =>
    cdp.send<T>(method, params, undefined, timeoutMs);
  try {
    const { frameTree } = await send<{ frameTree: { frame: { id: string } } }>('Page.getFrameTree');
    const world = { frameId: frameTree.frame.id, worldName: WORLD };
    const { executionContextId } = await send<{ executionContextId: number }>(
      'Page.createIsolatedWorld',
      world,
    );
    const made = worlds.get(executionContextId);
    return made && sites.includes(made.origin) ? made.uniqueId : null;
  } finally {
    stop();
  }
}

function errorOf({ text, exception }: NonNullable<Reply['exceptionDetails']>): ScriptEnd {
  const said = String(exception?.description ?? exception?.value ?? text);
  return { error: said.split('\n')[0].slice(0, ERROR_MAX_CHARS) };
}

function toArgument({ objectId, unserializableValue, value }: RemoteValue) {
  if (objectId) return { objectId };
  return unserializableValue ? { unserializableValue } : { value };
}

async function runIn(
  cdp: BrowserCdp,
  uniqueContextId: string,
  { script, timeoutMs }: ScriptRun,
): Promise<ScriptEnd> {
  const evaluate = (expression: string) =>
    cdp.evaluateIn<Reply>(
      uniqueContextId,
      // The page's own limit ends a script that never pauses, also where the page shares a process.
      { expression, awaitPromise: true, timeout: timeoutMs },
      timeoutMs,
    );
  await evaluate(NO_PRINTING);
  const ran = await evaluate(script);
  if (ran.exceptionDetails) return errorOf(ran.exceptionDetails);
  const told = await cdp.send<Reply>(
    'Runtime.callFunctionOn',
    {
      uniqueContextId,
      functionDeclaration: TO_JSON,
      arguments: [toArgument(ran.result), { value: RESULT_MAX_BYTES }],
      returnByValue: true,
    },
    undefined,
    timeoutMs,
  );
  if (told.exceptionDetails) return errorOf(told.exceptionDetails);
  const { objectId } = ran.result;
  // A page kept open would pile these up. One that moved on has let go of it already.
  if (objectId) await cdp.send('Runtime.releaseObject', { objectId }).catch(() => undefined);
  const said = saidSchema.safeParse(told.result.value);
  if (!said.success || said.data.json === undefined) return { error: NO_JSON };
  const { url, json } = said.data;
  if (json === null || Buffer.byteLength(json) > RESULT_MAX_BYTES) return { error: TOO_BIG };
  return { url, json };
}

/** Runs an app's script in the page's main frame, out of reach of the page's own scripts, and only
 * while that frame shows one of the sites. `world` is what an earlier script of the same document ran
 * in: Chromium makes one of a name only once. */
export async function runScript(
  cdp: BrowserCdp,
  run: ScriptRun,
  world: string | null = null,
): Promise<{ ran: ScriptEnd; world: string | null }> {
  let used = world;
  try {
    used ??= await openWorld(cdp, run);
    return { ran: used === null ? 'gone' : await runIn(cdp, used, run), world: used };
  } catch (error) {
    if (error instanceof PageNavigatedError || error instanceof CdpProtocolError) {
      return { ran: 'gone', world: null };
    }
    throw error;
  }
}
