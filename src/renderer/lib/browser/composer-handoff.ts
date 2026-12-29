import { pageCaption } from '../../../shared/lib/chat-artifacts/page-caption';
import { type PageIssues, requestOutcome } from '../../../shared/types/chat-artifacts';
import {
  type BrowserComposerMessage,
  dataUrlToFile,
  sendToComposer,
  useBrowserComposerInbox,
} from '../chat-artifacts';

/** Feeds what the browser panel sends into this composer; page context becomes a text chip. */
export function useBrowserInbox(
  chatId: string,
  /** Only the composer the user is looking at takes items, when one chat shows in two panes. */
  isFocusedComposer: boolean,
  addAttachments: (files: File[]) => void,
  addTextContext: (text: string, sourceId: string) => void,
  queueMessage: (message: BrowserComposerMessage) => void,
): void {
  useBrowserComposerInbox(chatId, {
    addAttachments,
    addContext: addTextContext,
    queueMessage,
    enabled: isFocusedComposer,
  });
}

function issueCount(issues: PageIssues): number {
  return issues.console.length + issues.network.length;
}

function networkLine(entry: PageIssues['network'][number]): string {
  return `${entry.method} ${entry.url} → ${requestOutcome(entry)}`;
}

/** The context block the agent reads for the page's errors, headed "Browser errors (N)". */
function browserErrorsContext(url: string, issues: PageIssues): string {
  const lines = [`Browser errors (${issueCount(issues)}) on ${pageCaption(url)}`];
  for (const entry of issues.console) {
    const source = entry.source ? ` (${entry.source})` : '';
    lines.push(`console ${entry.level}: ${entry.text}${source}`);
  }
  for (const entry of issues.network) lines.push(`request: ${networkLine(entry)}`);
  return lines.join('\n');
}

/** Hands the page's unread errors to the composer; false when there were none left to send. */
export function sendErrorsToComposer(chatId: string, url: string, issues: PageIssues): boolean {
  if (issueCount(issues) === 0) return false;
  const text = browserErrorsContext(url, issues);
  sendToComposer(chatId, [{ kind: 'context', text, source: `browser:${url}` }]);
  return true;
}

export function sendCaptureToComposer(chatId: string, dataUrl: string, filename: string): void {
  sendToComposer(chatId, [{ kind: 'image', file: dataUrlToFile(dataUrl, filename) }]);
}
