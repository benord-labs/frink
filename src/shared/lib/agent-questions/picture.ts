/** The small drawing an agent can send with a choice. It may show but never act: only the tags below
 *  pass, and both apps draw it in a frame that runs no code and reaches no website. */

import { z } from 'zod';

/** A drawing of a card or a page is about 1,000 characters. */
export const PICTURE_MAX = 12_000;

const SHOWING_TAGS: ReadonlySet<string> = new Set(
  (
    'div span p b i u s em strong small sub sup br hr h1 h2 h3 h4 h5 h6 ul ol li dl dt dd pre code ' +
    'blockquote section article header footer main nav aside figure figcaption button label ' +
    'table thead tbody tfoot tr th td caption ' +
    'svg g path rect circle ellipse line polyline polygon text tspan defs lineargradient ' +
    'radialgradient stop clippath'
  ).split(' '),
);

function onlyShows(html: string): boolean {
  const opened = html.split('<').slice(1);
  const everyTagShows = opened.every((rest) => {
    const name = /^\/?([a-z][a-z0-9]*)[\s/>]/i.exec(rest)?.[1];
    return !!name && SHOWING_TAGS.has(name.toLowerCase());
  });
  return opened.length > 0 && everyTagShows;
}

/** The drawing when it only shows, else nothing: the choice then keeps its words alone. */
export const safePicture = z
  .string()
  .max(PICTURE_MAX)
  .refine(onlyShows)
  .optional()
  .catch(undefined);

/** The page a frame shows it in, clear so the frame gives the light paper a drawing expects. Long
 *  text wraps at 640 px; a wider drawing keeps its width, so the fitting of `#picture` sees it all. */
export function pictureDocument(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{height:100%;margin:0;overflow:hidden;color:#18181b;font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}body{display:flex;align-items:center;justify-content:center}#picture{flex:none;width:max-content;min-width:min-content;max-width:640px;visibility:hidden}</style></head><body><div id="picture">${html}</div></body></html>`;
}

/** As much of a page as fitting a drawing reads and writes. */
type PicturePage = {
  getElementById(id: string): {
    offsetWidth: number;
    offsetHeight: number;
    style: { transform: string; visibility: string };
  } | null;
  documentElement: { clientWidth: number; clientHeight: number };
};

/** Scale the drawing so all of it shows, 12 px from the edges and never larger than it was drawn,
 *  then let it be seen. Not by `zoom`: iPhones keep zoomed text at 9 px, and it spills out. */
export function fitPicture(page: PicturePage) {
  const picture = page.getElementById('picture');
  if (!picture) return;
  const { clientWidth, clientHeight } = page.documentElement;
  const across = (clientWidth - 24) / Math.max(picture.offsetWidth, 1);
  const down = (clientHeight - 24) / Math.max(picture.offsetHeight, 1);
  picture.style.transform = `scale(${Math.max(0.01, Math.min(1, across, down))})`;
  picture.style.visibility = 'visible';
}

/** `fitPicture` as a script, for the phone's web view: the app cannot reach into that page, and its
 *  engine does not keep a function's source. */
export const FIT_PICTURE = `(function () {
  function fit() {
    var picture = document.getElementById('picture');
    if (!picture) return;
    var room = document.documentElement;
    var across = (room.clientWidth - 24) / Math.max(picture.offsetWidth, 1);
    var down = (room.clientHeight - 24) / Math.max(picture.offsetHeight, 1);
    picture.style.transform = 'scale(' + Math.max(0.01, Math.min(1, across, down)) + ')';
    picture.style.visibility = 'visible';
  }
  fit();
  window.addEventListener('resize', fit);
})();
true;`;
