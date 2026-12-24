/** Mermaid's own pattern. It removes these, closed or not, joining the text on either side. */
const DIRECTIVE = /%{2}{\s*(?:(\w+)\s*:|(\w+))\s*(?:(\w+)|((?:(?!}%{2}).|\r?\n)*))?\s*(?:}%{2})?/gi;
/** Lines Mermaid removes next. */
const COMMENT_LINE = /^\s*%%.*$/gm;
/** An escape that could spell part of an address: `&#47;`, `&sol;` or Mermaid's `#47;`. */
const CHARACTER_CODE = /&#|&(?!(?:amp|lt|gt|quot|nbsp);)\w+;|(?<!:\s*)#\w+;/;
/** A web address, or a CSS or YAML escape that could spell one. */
const WEB_ADDRESS = /https?[:&#]|\/\/|\\/i;
/** The parts of a diagram that can load an image. */
const LOADS_IMAGE = /src=|url\(|@import|themecss/i;
/** An address still works with line breaks inside it, typed or written as `\n`. */
const BREAKS = /\\n|\s/g;
/** Spaces stay, so `claim granted` does not read as an image. */
const LINE_BREAKS = /\\n|[\r\n\t]/g;

/**
 * Whether drawing this source could contact a website, which Mermaid can do before any drawing
 * shows. Addresses can be disguised, so a diagram that can load an image counts without one.
 */
export function mayContactWeb(code: string): boolean {
  // Mermaid makes every line break a plain one first, which decides where a directive ends.
  const source = code.replace(/\r\n?/g, '\n');
  return [source, source.replace(DIRECTIVE, '').replace(COMMENT_LINE, '')].some((text) => {
    const joined = text.replace(BREAKS, '');
    return (
      CHARACTER_CODE.test(text) ||
      WEB_ADDRESS.test(joined) ||
      LOADS_IMAGE.test(joined) ||
      /img/i.test(text.replace(LINE_BREAKS, ''))
    );
  });
}
