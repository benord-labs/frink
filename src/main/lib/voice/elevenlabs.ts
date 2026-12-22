import log from 'electron-log';
import { z } from 'zod';
import type { Voice } from '../../../shared/types/voice';
import { type Speech, VoiceError } from './speech';

/** George, a voice every account has. */
const DEFAULT_VOICE = 'JBFqnCBsd6RMkjVDRZzb';
/** Their most natural model that starts at once, not their cheapest. */
const MODEL = 'eleven_v4_turbo';
const SAMPLE_RATE = 24_000;
/** The slowest and fastest ElevenLabs reads. */
const SPEEDS = { min: 0.7, max: 1.2 };

const failureSchema = z.object({ detail: z.object({ status: z.string() }) });
const voicesSchema = z.object({
  voices: z.array(
    z.object({
      voice_id: z.string(),
      name: z.string(),
      labels: z.record(z.string(), z.string()).nullish(),
    }),
  ),
  next_page_token: z.string().nullish(),
});

/** What went wrong, and what to do about it. */
async function plainFailure(response: Response): Promise<VoiceError> {
  const body = failureSchema.safeParse(await response.json().catch(() => null));
  const status = body.data?.detail.status;
  log.warn(`[voice] ElevenLabs answered ${response.status} ${status ?? ''}`);
  if (response.status === 402 || status === 'quota_exceeded')
    return new VoiceError(
      'Your ElevenLabs credits are used up. Add more at elevenlabs.io, or pick another voice in Settings, Voice.',
    );
  if (response.status === 401)
    return new VoiceError(
      'ElevenLabs did not accept your key. Check it at elevenlabs.io, then save it again in Settings, Voice.',
    );
  if (response.status === 403)
    return new VoiceError(
      'Your ElevenLabs plan or key does not allow this voice. Pick another in Settings, Voice.',
    );
  if (response.status === 429)
    return new VoiceError(
      'ElevenLabs is busy with your other requests. Wait a minute, then try again.',
    );
  if (response.status === 404)
    return new VoiceError('ElevenLabs no longer has this voice. Pick another in Settings, Voice.');
  return new VoiceError('ElevenLabs could not read this. Try again in a few minutes.');
}

/** `apiUrl` is changed only by tests. */
export function createElevenLabs(apiUrl = 'https://api.elevenlabs.io') {
  async function request(path: string, key: string, init: RequestInit = {}): Promise<Response> {
    const headers = { 'xi-api-key': key, 'content-type': 'application/json' };
    const response = await fetch(`${apiUrl}${path}`, { ...init, headers }).catch(
      (cause: unknown) => {
        if (init.signal?.aborted) throw cause;
        throw new VoiceError('Could not reach ElevenLabs. Check your internet connection.');
      },
    );
    if (!response.ok) throw await plainFailure(response);
    return response;
  }

  async function voices(key: string): Promise<Voice[]> {
    const found: Voice[] = [];
    let page: string | null | undefined;
    do {
      const query = new URLSearchParams({
        page_size: '100',
        ...(page && { next_page_token: page }),
      });
      const response = await request(`/v2/voices?${query}`, key);
      const parsed = voicesSchema.parse(await response.json());
      for (const { voice_id, name, labels } of parsed.voices) {
        const detail = [labels?.accent, labels?.gender].filter(Boolean).join(', ');
        found.push({ id: voice_id, name, detail: detail || null });
      }
      page = parsed.next_page_token;
    } while (page);
    return found;
  }

  async function speak(
    key: string,
    job: { text: string; voice: string | null; speed: number },
    signal: AbortSignal,
  ): Promise<Speech> {
    const voice = encodeURIComponent(job.voice ?? DEFAULT_VOICE);
    const speed = Math.min(SPEEDS.max, Math.max(SPEEDS.min, job.speed));
    const response = await request(
      `/v1/text-to-speech/${voice}/stream?output_format=pcm_${SAMPLE_RATE}`,
      key,
      {
        method: 'POST',
        signal,
        body: JSON.stringify({
          text: job.text,
          model_id: MODEL,
          voice_settings: { speed },
        }),
      },
    );
    return { pcm: await response.arrayBuffer(), sampleRate: SAMPLE_RATE, speed };
  }

  return { voices, speak };
}
