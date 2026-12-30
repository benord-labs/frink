/** Reads the client file Google's setup page downloads. Only the id and secret are used: its addresses are never trusted. */
import { z } from 'zod';

const clientFile = z.object({
  installed: z.object({ client_id: z.string().min(1), client_secret: z.string().min(1) }),
});
const websiteFile = z.object({ web: z.object({}) });

export type GoogleClient = { id: string; secret: string };

const NOT_GOOGLE = {
  error: 'This isn’t the file from Google. Its name starts with client_secret.',
};
const FOR_WEBSITE = {
  error:
    'This key is for a website. On Google’s setup page choose Desktop app, then download the new file.',
};

export function readGoogleClientFile(text: string): { client: GoogleClient } | { error: string } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return NOT_GOOGLE;
  }
  const file = clientFile.safeParse(json);
  if (!file.success) return websiteFile.safeParse(json).success ? FOR_WEBSITE : NOT_GOOGLE;
  const { client_id, client_secret } = file.data.installed;
  return { client: { id: client_id, secret: client_secret } };
}
