/**
 * Custom protocol handler for `frink-attachment://<runId>/<filename>`.
 *
 * Renderer code (FlowEditor.BatchMonitor.RunAttachmentsSection) consumes
 * `RunAttachment.url`. Cloud returned a Vercel blob proxy URL; locally we hand
 * back `frink-attachment://...` and resolve via this handler so `<img src>`
 * works without a data-URL round-trip through the renderer.
 *
 * Mime type inferred from extension (png/jpeg/webp covers the only allowed
 * upload types — see ALLOWED_ATTACHMENT_MIME_TYPES in shared/run-attachment).
 */

import { protocol, session } from 'electron';
import log from 'electron-log';
import { RENDERER_PARTITION } from '../../windows/renderer-window';
import { serveBotPicture } from '../bot/home/files';
import {
  ATTACHMENT_PROTOCOL,
  AttachmentPathError,
  attachmentMimeType,
  readAttachment,
} from './attachments-storage';

const LEADING_SLASH_RE = /^\//;

/**
 * Register the scheme as privileged BEFORE `app.whenReady()`. Tells Electron
 * the scheme is `secure` + `standard` so the renderer's CSP `'self'` and
 * fetch/img loads work. Without this, CSP blocks `<img src="frink-attachment://...">`.
 */
export function registerAttachmentSchemeAsPrivileged(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: ATTACHMENT_PROTOCOL,
      privileges: {
        secure: true,
        standard: true,
        supportFetchAPI: true,
        stream: true,
        bypassCSP: false,
      },
    },
  ]);
}

/** `frink-attachment://<runId>/<filename>`, or a picture of the bot's under `bot`. */
async function serve({ hostname: runId, pathname }: URL): Promise<Response> {
  if (runId === 'bot') return serveBotPicture(pathname);
  const filename = pathname.replace(LEADING_SLASH_RE, '');
  const body = new Uint8Array(await readAttachment(runId, filename));
  return new Response(body, { headers: { 'Content-Type': attachmentMimeType(filename) } });
}

/**
 * Register the protocol handler. Must be called after `app.whenReady()`.
 * It goes on the session of Frink's own windows: the global `protocol` only serves the default one.
 * Idempotent — calling twice unregisters and re-registers.
 */
export function registerAttachmentProtocol(): void {
  const pages = session.fromPartition(RENDERER_PARTITION).protocol;
  if (pages.isProtocolHandled(ATTACHMENT_PROTOCOL)) {
    pages.unhandle(ATTACHMENT_PROTOCOL);
  }
  pages.handle(ATTACHMENT_PROTOCOL, async (req) => {
    try {
      return await serve(new URL(req.url));
    } catch (err) {
      const status = err instanceof AttachmentPathError ? 400 : 404;
      log.warn('[FlowsAttachments] protocol handle error', {
        url: req.url,
        error: err instanceof Error ? err.message : String(err),
      });
      return new Response(`Attachment unavailable`, { status });
    }
  });
}
