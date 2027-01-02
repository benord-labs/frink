import type { EditorProps } from '@monaco-editor/react';
import { lazy, Suspense } from 'react';

const ThemedEditor = lazy(() =>
  import('../ThemedEditor').then((m) => ({ default: m.ThemedEditor })),
);

export function EditorLoading() {
  return (
    <div className="flex items-center justify-center h-full text-muted-foreground">Loading...</div>
  );
}

/** Loads Monaco when the first file opens: it is most of the renderer's code. */
export function LazyEditor(props: EditorProps) {
  return (
    <Suspense fallback={<EditorLoading />}>
      <ThemedEditor {...props} />
    </Suspense>
  );
}
