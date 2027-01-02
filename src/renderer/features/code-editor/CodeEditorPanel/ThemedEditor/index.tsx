// First import: points the loader at the bundled Monaco, before anything asks it for one.
import '@/lib/code-editor/monaco/monaco-loader-config';
import MonacoEditor, { type EditorProps } from '@monaco-editor/react';
import { useMonacoTheme } from '@/lib/code-editor/monaco/use-monaco-theme';

/** Monaco in the app's code theme. Import it only through lazy(), so Monaco stays out of launch. */
export function ThemedEditor(props: Omit<EditorProps, 'theme'>) {
  return <MonacoEditor {...props} theme={useMonacoTheme()} />;
}
