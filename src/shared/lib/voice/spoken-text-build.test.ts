// @vitest-environment node
import { resolve } from 'node:path';
import { build } from 'vite';
import { expect, it } from 'vitest';

const ENTRY = 'virtual:entry';
const spokenText = resolve(__dirname, 'spoken-text.ts');

// Vite writes `new URL(...)` for a bundled file after it has settled every name in the chunk,
// so a top-level constant called URL there stops the page from starting.
it('leaves the browser its own URL when built into one file with an asset', async () => {
  let code = '';
  await build({
    configFile: false,
    logLevel: 'silent',
    base: './',
    build: { write: false, minify: false, assetsInlineLimit: 0, rollupOptions: { input: ENTRY } },
    plugins: [
      {
        name: 'entry',
        resolveId: (id) => (id === ENTRY ? id : null),
        load: (id) =>
          id === ENTRY
            ? `import { spokenText } from ${JSON.stringify(spokenText)};
               import asset from ${JSON.stringify(`${spokenText}?url`)};
               document.title = asset + spokenText('Hello.', true).sentences;`
            : null,
        generateBundle: (_, bundle) => {
          for (const file of Object.values(bundle)) if (file.type === 'chunk') code += file.code;
        },
      },
    ],
  });
  expect(code).toContain('new URL(');
  expect(code).not.toMatch(/\b(?:const|let|var|function|class) URL\b/);
});
