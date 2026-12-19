import { EDIT_PROPERTIES, sharedValue } from '../../../shared/lib/browser/edit-properties';
import type { BrowserEditChange, BrowserEditHandoff } from '../../../shared/types/browser';
import type { BrowserComposerMessage } from './composer-inbox';
import { pagePartText } from './page-part';

const CLOSING =
  'Change the source files, not inline styles. Where the project already has a matching spacing, colour or type value, use it.';

/** `padding-top and padding-bottom 8px → 12px`, or each side when they started apart. */
function changeLine({ property, before, after, part }: BrowserEditChange): string {
  if (property === 'words') return `its words, exactly as “New words” in Part ${part} gives them`;
  const { css } = EDIT_PROPERTIES[property];
  const shared = sharedValue(before);
  if (shared !== null) return `${css.join(' and ')} ${shared} → ${after}`;
  return css.map((longhand, at) => `${longhand} ${before[at]} → ${after}`).join(', ');
}

/** The retyped words ride the part's note, delimited as data, since most of them are page text. */
function partNote(text: string, changes: BrowserEditChange[]): string {
  const words = changes.find((change) => change.property === 'words');
  return words
    ? `${text}\nNew words (replace its text with exactly this): ${JSON.stringify(words.after)}`
    : text;
}

/** Apply's hand-off as one queued message: a note per part, before and after pictures, and the
 * changes in Frink's own words. Both pictures or neither, so the text never points at a missing one. */
export function pageEditMessage(handoff: BrowserEditHandoff): BrowserComposerMessage {
  const { before, after, viewport, appearance } = handoff;
  const id = handoff.parts[0]?.element.id ?? 'page';
  const pictures = before && after;
  const theme = appearance ? `, in its ${appearance} theme` : '';
  const text = [
    `Make these design changes in the code.${pictures ? ' The first picture shows the page before them, the second after.' : ''}`,
    ...handoff.parts.map(
      ({ changes }, at) => `Part ${at + 1}: ${changes.map(changeLine).join('; ')}`,
    ),
    `The page was ${viewport.width} × ${viewport.height} px${theme}.`,
    CLOSING,
  ].join('\n');
  return {
    kind: 'message',
    text,
    contexts: handoff.parts.map(({ element, changes }) => ({
      text: partNote(pagePartText(element), changes),
      source: `page-part:${element.id}`,
    })),
    images: pictures
      ? [
          { dataUrl: before, filename: `page-edit-before-${id}.jpg` },
          { dataUrl: after, filename: `page-edit-after-${id}.jpg` },
        ]
      : [],
  };
}
