import { useEffect, useState } from 'react';
import type { MobileApp } from '@frink/shared/types/remote/mobile-app';
import { askApp } from '../../lib/apps/ask';
import { createAppLink, type Problem } from '../../lib/apps/link';
import { useConnection } from '../../lib/connection';
import type { PageControls } from './page';
import { Opening, ProblemState } from './states';

/** The web preview has no server of its own, so it draws the app's first page and nothing after. */
export default function AppPage({
  app,
  onControls,
}: {
  app: MobileApp;
  onControls: (controls: PageControls) => void;
}) {
  const { connection } = useConnection();
  const [html, setHtml] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!connection) return;
    const decoder = new TextDecoder();
    let text = '';
    const link = createAppLink(
      { id: app.id, origin: app.origin },
      {
        body: () => new Uint8Array(),
        begin: () => undefined,
        write: (_id, bytes) => void (text += decoder.decode(bytes, { stream: true })),
        end: (_id, complete) => void (complete && text && setHtml(text)),
      },
      askApp(connection),
      { answered: () => undefined, failed: setProblem },
    );
    setProblem(null);
    link.receive({ id: tries, method: 'GET', path: app.page, headers: [] });
    return link.stop;
  }, [connection, app.id, app.origin, app.page, tries]);
  useEffect(() => {
    onControls({ canGoBack: false, back: () => {}, reload: () => setTries((n) => n + 1) });
  }, [onControls]);
  if (problem)
    return <ProblemState app={app} problem={problem} onRetry={() => setTries(tries + 1)} />;
  if (html === null) return <Opening app={app} />;
  // Without "allow-same-origin" the app's code can't read this preview's own storage.
  return (
    <iframe title={app.name} sandbox="allow-scripts" srcDoc={html} style={{ flex: 1, border: 0 }} />
  );
}
