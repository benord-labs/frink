import { z } from 'zod';
import type {
  BrowserFreezeRequest,
  BrowserPresentRequest,
  BrowserShortcutEvent,
  ViewRect,
} from '../../types/browser';

// Guards for the raw browser IPC, checked on both sides of the bridge.
const MAX_CSS_PX = 100_000;
const chatIdSchema = z.string().min(1).max(200);
const epochSchema = z.number().int().nonnegative();
const coordinateSchema = z.number().finite().min(-MAX_CSS_PX).max(MAX_CSS_PX);
const sizeSchema = z.number().finite().min(0).max(MAX_CSS_PX);

const viewRectSchema = z.strictObject({
  x: coordinateSchema,
  y: coordinateSchema,
  width: sizeSchema,
  height: sizeSchema,
}) satisfies z.ZodType<ViewRect>;

const presentRequestSchema = z.strictObject({
  chatId: chatIdSchema,
  bounds: viewRectSchema.nullable(),
  epoch: epochSchema,
}) satisfies z.ZodType<BrowserPresentRequest>;

const freezeRequestSchema = z.strictObject({
  chatId: chatIdSchema,
  epoch: epochSchema,
}) satisfies z.ZodType<BrowserFreezeRequest>;

const shortcutEventSchema = z.strictObject({
  chatId: chatIdSchema,
  key: z.string().max(40),
  code: z.string().max(40),
  alt: z.boolean(),
  control: z.boolean(),
  meta: z.boolean(),
  shift: z.boolean(),
  repeat: z.boolean(),
}) satisfies z.ZodType<BrowserShortcutEvent>;

export function isBrowserPresentRequest(value: unknown): value is BrowserPresentRequest {
  return presentRequestSchema.safeParse(value).success;
}

export function isBrowserFreezeRequest(value: unknown): value is BrowserFreezeRequest {
  return freezeRequestSchema.safeParse(value).success;
}

export function isBrowserShortcutEvent(value: unknown): value is BrowserShortcutEvent {
  return shortcutEventSchema.safeParse(value).success;
}
