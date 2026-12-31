import { z } from 'zod';
import { frinkToolPartName } from '../../../../../shared/lib/mcp-tool-name';
import { botHost } from '../../host';
import { appToolOf, isPublicSite } from '../../scope';
import type { YesTo } from '../../sends';
import type { BotChat, BotJobRow } from '../../store';
import type { ToolInput, TurnLimit } from '../registry';

// Work from an app can hold a stranger's words, such as a mail the owner copied into a to-do. So until the
// owner writes, the bot only looks and drafts, and carries nothing out in the addresses it opens.

const SEARCH = 'WebSearch';
const OPEN_PAGE = 'WebFetch';
const LOOKS: ReadonlySet<string> = new Set([
  SEARCH,
  OPEN_PAGE,
  'ToolSearch',
  frinkToolPartName('tasks'),
]);

// What it takes to press a button the owner said yes to. No scripts: those reach any address.
const ACT = frinkToolPartName('browser_act');
const OPENS: ReadonlySet<string> = new Set(
  ['browser_open', 'browser_navigate'].map(frinkToolPartName),
);
const READS: ReadonlySet<string> = new Set(
  ['browser_snapshot', 'browser_screenshot'].map(frinkToolPartName),
);

const NOT_NOW =
  'Not in this reply: until the owner writes, Frink lets you only look things up, draft and ask, and what they write meanwhile counts from your next reply on. Do all else you can. Then end this reply with what you have, and the one go-ahead you need.';
const NOT_SEEN =
  'In this reply you can only open an address that the owner gave with this, or that a search found just now, letter for letter. Search for it first.';
const NOT_HERE =
  'Not in this reply: after the owner’s yes you can only read and use the page with that message, until you press its button. Nothing on another site, and no files.';

const ADDRESS = /https?:\/\/[^\s"'`<>\\]+/gi;
/** As people write it, without https. */
const BARE = /(?<![\p{L}\p{N}@/.-])(?:[a-z\d-]+\.)+[a-z]{2,}(?:\/[^\s"'`<>\\]*)?/giu;
const SENTENCE_END = /[).,;:!?\]}*]+$/;

/** One spelling for what opens the same page. */
function sameFor(address: string): string[] {
  const url = URL.canParse(address) ? new URL(address) : null;
  if (!url) return [];
  url.protocol = 'https:';
  url.hash = '';
  return [url.href];
}

/** An address at the end of a sentence may or may not own its last sign. */
const untrimmed = (address: string): string[] => [address, address.replace(SENTENCE_END, '')];

const TEXT = /"(?:[^"\\]|\\.)*"/g;
const textsIn = (input: ToolInput): string[] =>
  (JSON.stringify(input).match(TEXT) ?? []).map((text) => String(JSON.parse(text)));

const IS_ADDRESS = /^\s*https?:/i;
const originOf = (address: string | null): string | null =>
  address && URL.canParse(address) ? new URL(address).origin : null;

/** What the owner said yes to meanwhile in this chat, as it is now. */
type Yeses = { chat: BotChat; now: () => YesTo[] };

/** What the turn that does this work may use. */
export function limitTo(work: BotJobRow[], yeses?: Yeses): TurnLimit {
  const seen = new Set<string>();
  const saw = (addresses: string[]): void =>
    addresses.flatMap(sameFor).forEach((address) => seen.add(address));
  for (const { summary, data } of work) {
    const text = `${summary ?? ''}\n${data ?? ''}`;
    const bare = text.replace(ADDRESS, ' ').match(BARE) ?? [];
    saw([...(text.match(ADDRESS) ?? []), ...bare.map((it) => `https://${it}`)].flatMap(untrimmed));
  }
  const from = new Set(work.map(({ sourceId }) => sourceId));

  async function mayUse(name: string): Promise<boolean> {
    if (LOOKS.has(name)) return true;
    const called = appToolOf(name);
    if (!called) return false;
    const { reads, adds } = await botHost.toolMarks(called.appId);
    // The app it came from may be told how it went: a to-do that is done gets ticked off.
    return reads.includes(called.tool) || (from.has(called.appId) && adds.includes(called.tool));
  }

  const isPageOfYes = (address: string): boolean =>
    yeses
      ?.now()
      .flatMap(({ written }) => [written.url, written.url + (written.thread ?? '')])
      .flatMap(sameFor)
      .includes(address) ?? false;
  const mayOpen = (address: string): boolean =>
    sameFor(address).some(
      (it) => (seen.has(it) || isPageOfYes(it)) && isPublicSite(new URL(it).origin),
    );
  /** A link in the message with the yes may be written there again, but not opened: a stranger may have
   * sent it. */
  const isInMessage = (address: string): boolean =>
    yeses?.now().some(({ written }) =>
      written.messages
        .flatMap(({ value }) => value.match(ADDRESS) ?? [])
        .flatMap(untrimmed)
        .includes(address),
    ) ?? false;
  /** A text that starts as an address is opened whole, so what follows in it counts too. */
  const maySay = (text: string, may = mayOpen): boolean =>
    IS_ADDRESS.test(text)
      ? may(text)
      : (text.match(ADDRESS) ?? []).every((it) => untrimmed(it).some(may));

  /** Why a tool of the browser may not run now: it is only there for a message with a yes. */
  function refuseBrowser(chat: BotChat, yes: YesTo[], name: string, input: ToolInput) {
    // It is signed in, so only what the owner saw opens here, and not what came with the work.
    if (OPENS.has(name))
      return sameFor(String(input.url)).some(isPageOfYes) && mayOpen(String(input.url))
        ? null
        : NOT_HERE;
    const pageId = z.string().optional().catch(undefined).parse(input.pageId);
    const site = originOf(botHost.pageUrl(chat, pageId));
    const here = yes.filter(({ written }) => site !== null && originOf(written.url) === site);
    const mayRun =
      name === ACT ? here.some((it) => !it.isUsed) && input.action !== 'upload' : here[0];
    if (!mayRun) return NOT_HERE;
    const mayType = (address: string): boolean => mayOpen(address) || isInMessage(address);
    return textsIn(input).every((text) => maySay(text, mayType)) ? null : NOT_SEEN;
  }

  return {
    refuse: async (name, input) => {
      const yes = yeses?.now() ?? [];
      if (yeses && yes.length > 0 && (name === ACT || OPENS.has(name) || READS.has(name)))
        return refuseBrowser(yeses.chat, yes, name, input);
      if (!(await mayUse(name))) return NOT_NOW;
      if (name === SEARCH) return null;
      const fits =
        name === OPEN_PAGE
          ? mayOpen(String(input.url))
          : textsIn(input).every((text) => maySay(text));
      return fits ? null : NOT_SEEN;
    },
    saw,
  };
}
