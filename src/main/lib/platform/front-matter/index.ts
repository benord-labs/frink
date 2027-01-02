/** gray-matter for files Frink did not write. gray-matter runs a `---js` block as code when it reads
 * one; here such a block is ordinary text, as in a file with no front matter. */
import grayMatter from 'gray-matter';

const IS_CODE = new Error('JavaScript front matter is never run');

function refuse(): never {
  throw IS_CODE;
}

// SAFETY: gray-matter 4 has `engines` at run time; its types leave it out.
const { engines } = grayMatter as typeof grayMatter & {
  engines: Record<string, { parse: () => never; stringify: () => never }>;
};
// `js` and `JS` are looked up under this name too. Changing the shared object covers every call.
engines.javascript = { parse: refuse, stringify: refuse };

type Parsed = Pick<grayMatter.GrayMatterFile<string>, 'data' | 'content'>;

function parse(text: string): Parsed {
  try {
    // With options gray-matter skips its cache, which returns no fields for text that once failed.
    return grayMatter(text, {});
  } catch (error) {
    if (error !== IS_CODE) throw error;
    return { data: {}, content: text };
  }
}

/** `body` under front matter holding `data`, added to any `body` already starts with. */
function stringify(body: string, data: Parsed['data']): string {
  return grayMatter.stringify(parse(body), data);
}

export const matter = Object.assign(parse, { stringify });
