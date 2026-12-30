// First import: the modules below already report to Sentry while they load (stored themes decode).
import './lib/sentry/init';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider as JotaiProvider } from 'jotai';
import { ThemeProvider } from 'next-themes';
import ReactDOM from 'react-dom/client';
import { BriefWindow, NoticeStack } from './features/brief';
import { appStore } from './lib/jotai-store';
import { paintStoredTheme } from './lib/themes/paint-theme';
import { ThemeEffects } from './lib/themes/theme-effects';
import { trpc, trpcClient } from './lib/trpc';
import { getUrlParam } from './lib/utils/url-params';
import './styles/globals.css';

// Everything is answered on this machine, so being offline must not pause a query or an answer.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { networkMode: 'always', retry: false, refetchOnWindowFocus: false },
    mutations: { networkMode: 'always', retry: false },
  },
});

const rootElement = document.getElementById('root');

if (rootElement) {
  paintStoredTheme(appStore);
  ReactDOM.createRoot(rootElement).render(
    <JotaiProvider store={appStore}>
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
        <ThemeEffects>
          <trpc.Provider client={trpcClient} queryClient={queryClient}>
            <QueryClientProvider client={queryClient}>
              {getUrlParam('view') === 'notice' ? <NoticeStack /> : <BriefWindow />}
            </QueryClientProvider>
          </trpc.Provider>
        </ThemeEffects>
      </ThemeProvider>
    </JotaiProvider>,
  );
}
