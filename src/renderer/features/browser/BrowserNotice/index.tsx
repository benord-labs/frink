import { Button } from '@benord-labs/frink-primitives';
import { Download, ExternalLink, type LucideIcon, X } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { isAllowedShellOpenExternalUrl } from '../../../../shared/shell-external-url';
import type { BrowserDownloadEntry, BrowserPageState } from '../../../../shared/types/browser';
import type { BrowserActions } from '@/lib/browser/browser-actions';

const DOWNLOAD_SHOWN_MS = 8_000;
const HOST_SHOWN_CHARS = 40;

type NoticeActions = Pick<BrowserActions, 'answerExternalLink' | 'showDownload'>;

type NoticeRowProps = {
  icon: LucideIcon;
  text: string;
  title?: string;
  action?: ReactNode;
  onClose: () => void;
};

function NoticeRow({ icon: Icon, text, title, action, onClose }: NoticeRowProps) {
  return (
    <div
      role="status"
      className="flex h-8 shrink-0 items-center gap-2 border-b border-border/30 px-2 text-xs text-muted-foreground"
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate" title={title}>
        {text}
      </span>
      {action}
      <Button
        variant="ghost"
        size="xs"
        iconOnly
        aria-label="Dismiss"
        className="size-5 shrink-0 p-0"
        onClick={onClose}
      >
        <X className="size-3.5" aria-hidden />
      </Button>
    </div>
  );
}

function NoticeButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button variant="secondary" size="xs" className="h-6 shrink-0 text-xs" onClick={onClick}>
      {label}
    </Button>
  );
}

type LinkNoticeProps = { pageId: string; link: string; actions: NoticeActions };

function linkQuestion(link: string): string {
  if (!isAllowedShellOpenExternalUrl(link)) {
    return "This link needs another app, and Frink can't open it from here.";
  }
  if (!/^https?:/i.test(link)) return 'This link opens another app. Open it?';
  const { host } = new URL(link);
  // The end of a long address names the site; a page can put anything in front of it.
  const site = host.length > HOST_SHOWN_CHARS ? `…${host.slice(-HOST_SHOWN_CHARS)}` : host;
  return `Open ${site} in your browser?`;
}

/** A link that leaves Frink: an email link, or an app's link to another site. Nothing opens until
 * the user says so. */
function LinkNotice({ pageId, link, actions }: LinkNoticeProps) {
  const openable = isAllowedShellOpenExternalUrl(link);
  return (
    <NoticeRow
      icon={ExternalLink}
      title={link}
      text={linkQuestion(link)}
      action={
        openable && (
          <NoticeButton label="Open" onClick={() => actions.answerExternalLink(pageId, true)} />
        )
      }
      onClose={() => actions.answerExternalLink(pageId, false)}
    />
  );
}

type DownloadNoticeProps = { latest: BrowserDownloadEntry; actions: NoticeActions };

/** The newest download, for eight seconds after it finished; keyed by its id. */
function DownloadNotice({ latest, actions }: DownloadNoticeProps) {
  const [mountedAt] = useState(Date.now);
  const [hidden, setHidden] = useState(false);
  const left = latest.at + DOWNLOAD_SHOWN_MS - mountedAt;
  useEffect(() => {
    if (left <= 0) return;
    const timer = setTimeout(() => setHidden(true), left);
    return () => clearTimeout(timer);
  }, [left]);
  if (hidden || left <= 0) return null;
  const done = latest.status === 'done';
  return (
    <NoticeRow
      icon={Download}
      title={latest.path}
      text={done ? `Downloaded ${latest.name}` : `${latest.name} didn't finish downloading.`}
      action={
        done && (
          <NoticeButton label="Show in folder" onClick={() => actions.showDownload(latest.id)} />
        )
      }
      onClose={() => setHidden(true)}
    />
  );
}

type BrowserNoticeProps = {
  page: BrowserPageState;
  downloads: BrowserDownloadEntry[] | undefined;
  actions: NoticeActions;
};

/** Quiet one-line rows above the page: a link for another app, and a finished download. */
export function BrowserNotice({ page, downloads, actions }: BrowserNoticeProps) {
  const latest = downloads?.at(-1);
  return (
    <>
      {page.externalLink && (
        <LinkNotice pageId={page.pageId} link={page.externalLink} actions={actions} />
      )}
      {latest && <DownloadNotice key={latest.id} latest={latest} actions={actions} />}
    </>
  );
}
