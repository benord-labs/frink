// Go to definition for imports and aliases: Monaco's TS worker only sees files loaded as models, so
// the main process resolves the import and returns the exact declaration (file top for assets).

import type * as Monaco from 'monaco-editor';
import { encodeFileUri } from '@/lib/code-editor/files';
import { trpcClient } from '@/lib/trpc';
import { openTabBuffers, resolveAliasDefinition } from './resolve-alias-definition';

const SUPPORTED_LANGUAGES = [
  'typescript',
  'typescriptreact',
  'javascript',
  'javascriptreact',
  'css',
  'scss',
  'less',
  'sass',
  'json',
  'jsonc',
  'html',
];

export function registerAliasDefinitionProvider(
  monaco: typeof Monaco,
  projectPath: string,
): Monaco.IDisposable {
  return monaco.languages.registerDefinitionProvider(SUPPORTED_LANGUAGES, {
    async provideDefinition(model, position, token) {
      const found = await resolveAliasDefinition(
        model,
        position,
        token,
        projectPath,
        (input) => trpcClient.files.resolveDefinition.query(input),
        openTabBuffers,
      );
      return found && { uri: monaco.Uri.parse(encodeFileUri(found.path)), range: found.range };
    },
  });
}
