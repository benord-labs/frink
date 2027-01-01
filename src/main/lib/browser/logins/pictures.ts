import type { WebContents } from 'electron';
import { BrowserCdp } from '../driver';
import type { BrowserPage, CdpParams } from '../types';
import { hidesPasswords, isTold } from './scrub';

const SHOWS_IT =
  'This page shows a password that Frink typed, so Frink takes no picture of it. An agent can still read the page with browser_snapshot, which hides the password.';

const UNREADABLE =
  'Frink could not read a frame of this page, and it may show a password that Frink typed, so Frink takes no picture of it. Try again in a moment, or read the page with browser_snapshot.';

/** Texts are places in the list `strings`. */
type Values = { index: number[]; value: number[] };
type SeenDocument = {
  nodes: {
    attributes: number[][];
    nodeName: number[];
    nodeValue: number[];
    parentIndex: number[];
    inputValue: Values;
    textValue: Values;
    optionSelected: { index: number[] };
  };
  layout: { nodeIndex: number[]; styles: number[][]; text: number[] };
};
type DomSnapshot = { documents: SeenDocument[]; strings: string[] };

const DOTS = '-webkit-text-security';

/** What a document draws as text, one entry for each kind of place. Each is joined, as a page can
 * put every letter in an element of its own. A field that shows dots counts as those. */
function drawnText({ nodes, layout }: SeenDocument, strings: string[]): string[] {
  const text = (at: number | undefined) => strings[at ?? -1] ?? '';
  const drawn = new Map(layout.nodeIndex.map((node, at) => [node, text(layout.styles[at]?.[0])]));
  const attribute = (node: number, name: string) => {
    const pairs = nodes.attributes[node] ?? [];
    return text(pairs.find((_, at) => at % 2 === 1 && text(pairs[at - 1]) === name));
  };
  const isReadable = (node: number) =>
    drawn.get(node) === 'none' && attribute(node, 'type').toLowerCase() !== 'password';
  const inFields = [nodes.inputValue, nodes.textValue].map(({ index, value }) =>
    value.filter((_, at) => isReadable(index[at] ?? -1)).map(text),
  );
  // Chromium doesn't list the words of a choice as drawn, nor the chosen one of a closed list.
  const shown = new Set([...drawn.keys(), ...nodes.optionSelected.index]);
  const isInShownChoice = (node: number): boolean => {
    let at = node;
    while (at >= 0 && text(nodes.nodeName[at]) !== 'OPTION') at = nodes.parentIndex[at] ?? -1;
    return shown.has(at);
  };
  const choices = nodes.nodeValue.filter((_, node) => isInShownChoice(node)).map(text);
  const said = (name: string) => [...shown].map((node) => attribute(node, name));
  const kinds = [layout.text.map(text), ...inFields, choices];
  return [...kinds, said('label'), said('placeholder'), said('alt')].map((kind) => kind.join(''));
}

/** Everything a page and its frames draw as text. */
async function textOf(cdp: BrowserCdp): Promise<string[]> {
  const read = async (sessionId?: string): Promise<string[]> => {
    const { documents, strings } = await cdp.send<DomSnapshot>(
      'DOMSnapshot.captureSnapshot',
      { computedStyles: [DOTS] },
      sessionId,
    );
    return documents.flatMap((one) => drawnText(one, strings));
  };
  const frames = () => [...cdp.frameSessions.values()];
  const inFrame = (sessionId: string) =>
    read(sessionId).catch((error) => {
      if (frames().includes(sessionId)) throw new Error(UNREADABLE, { cause: error });
      // It went away while it was read, and is then in no picture.
      return [];
    });
  return (await Promise.all([read(), ...frames().map(inFrame)])).flat();
}

async function refuseShown(cdp: BrowserCdp): Promise<void> {
  if ((await textOf(cdp)).some(isTold)) throw new Error(SHOWS_IT);
}

/** A picture of a page as base64, but not while the page shows a password: in a picture, `scrub`
 * can't hide it. The page is read before and after, as it may change in between. */
export async function takePicture(
  contents: WebContents,
  cdp: BrowserPage['cdp'],
  params: CdpParams,
): Promise<string> {
  const refuseIfShown = async () => {
    if (hidesPasswords()) await refuseShown(BrowserCdp.for(contents));
  };
  await refuseIfShown();
  const { data } = await cdp.send<{ data: string }>('Page.captureScreenshot', params);
  await refuseIfShown();
  return data;
}
