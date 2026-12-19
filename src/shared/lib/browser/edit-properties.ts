import { z } from 'zod';

export type EditPropertySpec = {
  /** The longhands written for it; only longhands are ever written, so undo stays exact. */
  css: readonly string[];
  kind: 'length' | 'weight' | 'color' | 'choice' | 'words';
  min?: number;
  choices?: readonly string[];
};

/** Everything the page editor can change. Main and the inspector both read this one table. */
export const EDIT_PROPERTIES = {
  width: { css: ['width'], kind: 'length', min: 0 },
  height: { css: ['height'], kind: 'length', min: 0 },
  'padding-y': { css: ['padding-top', 'padding-bottom'], kind: 'length', min: 0 },
  'padding-x': { css: ['padding-left', 'padding-right'], kind: 'length', min: 0 },
  'margin-y': { css: ['margin-top', 'margin-bottom'], kind: 'length', min: -9999 },
  'margin-x': { css: ['margin-left', 'margin-right'], kind: 'length', min: -9999 },
  gap: { css: ['row-gap', 'column-gap'], kind: 'length', min: 0 },
  'border-radius': {
    css: [
      'border-top-left-radius',
      'border-top-right-radius',
      'border-bottom-right-radius',
      'border-bottom-left-radius',
    ],
    kind: 'length',
    min: 0,
  },
  'font-size': { css: ['font-size'], kind: 'length', min: 1 },
  'font-weight': { css: ['font-weight'], kind: 'weight' },
  color: { css: ['color'], kind: 'color' },
  'background-color': { css: ['background-color'], kind: 'color' },
  'text-align': { css: ['text-align'], kind: 'choice', choices: ['start', 'center', 'end'] },
  'align-items': {
    css: ['align-items'],
    kind: 'choice',
    choices: ['flex-start', 'center', 'flex-end', 'stretch'],
  },
  'justify-content': {
    css: ['justify-content'],
    kind: 'choice',
    choices: ['flex-start', 'center', 'flex-end', 'space-between'],
  },
  /** The part's own words, written into its text nodes rather than its style. */
  words: { css: [], kind: 'words' },
} as const satisfies Record<string, EditPropertySpec>;

export type EditProperty = keyof typeof EDIT_PROPERTIES;

// SAFETY: the keys of a non-empty literal object.
const PROPERTY_NAMES = Object.keys(EDIT_PROPERTIES) as [EditProperty, ...EditProperty[]];

/** Every longhand the editor reads from a part's computed style. */
export const EDIT_LONGHANDS: string[] = Object.values(EDIT_PROPERTIES).flatMap((spec) => spec.css);

export const WORDS_MAX = 300;
export const EDIT_ENDED = 'Edit mode has ended.';
const LENGTH_MAX = 9999;

function validValue(property: EditProperty, value: string): boolean {
  const spec: EditPropertySpec = EDIT_PROPERTIES[property];
  if (spec.kind === 'words') return true;
  if (spec.kind === 'color') return value.trim() !== '' && value.length <= 200;
  if (spec.kind === 'choice') return spec.choices?.includes(value) ?? false;
  if (spec.kind === 'weight') return /^\d{3}$/.test(value) && +value >= 100 && +value <= 900;
  const px = /^(-?\d+(?:\.\d+)?)px$/.exec(value);
  return px !== null && Number(px[1]) >= (spec.min ?? 0) && Number(px[1]) <= LENGTH_MAX;
}

/** One value for one part's property, as the inspector sends it. */
export const editValueSchema = z
  .object({
    op: z.literal('set'),
    part: z.string().min(1).max(40),
    property: z.enum(PROPERTY_NAMES),
    value: z.string().max(WORDS_MAX),
  })
  .refine(({ property, value }) => validValue(property, value), 'That value cannot be used here.');

/** Everything the inspector and the edit strip ask of main's edit session. */
export const editOpSchema = z.discriminatedUnion('op', [
  editValueSchema,
  z.object({ op: z.literal('undo'), changeId: z.string().min(1).max(80) }),
  z.object({ op: z.literal('undoAll') }),
  z.object({ op: z.literal('leave'), discard: z.boolean() }),
  z.object({ op: z.literal('stay') }),
  z.object({ op: z.literal('apply') }),
]);

export type BrowserEditOp = z.infer<typeof editOpSchema>;

/** The value every longhand shares; null when they differ, which the inspector shows as Mixed. */
export function sharedValue(values: readonly string[] | undefined): string | null {
  const [first] = values ?? [];
  return first !== undefined && values?.every((value) => value === first) ? first : null;
}

/** What a number field sends for what was typed; null while it is not a usable value. */
export function typedValue(property: EditProperty, typed: string): string | null {
  const number = Number(typed.trim());
  if (typed.trim() === '' || !Number.isFinite(number)) return null;
  const value = EDIT_PROPERTIES[property].kind === 'weight' ? `${number}` : `${number}px`;
  return validValue(property, value) ? value : null;
}

/** ↑/↓ on a number field: 1 or 10 at a time (weight by 100), kept in range; null with no
 * number to start from, such as a mixed or automatic value. */
export function nudgeValue(property: EditProperty, shown: string, up: boolean, big: boolean) {
  const spec: EditPropertySpec = EDIT_PROPERTIES[property];
  const from = shown.trim() === '' ? Number.NaN : Number(shown);
  if (!Number.isFinite(from)) return null;
  const weight = spec.kind === 'weight';
  const step = (weight ? 100 : big ? 10 : 1) * (up ? 1 : -1);
  const [min, max] = weight ? [100, 900] : [spec.min ?? 0, LENGTH_MAX];
  return typedValue(property, String(Math.min(max, Math.max(min, from + step))));
}

/** `rgb(15, 118, 110)` → `#0f766e`, `rgba(0, 0, 0, 0)` → `transparent`, anything else as is. */
export function formatColor(value: string): string {
  const rgb = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(value);
  if (!rgb) return value;
  const alpha = rgb[4] === undefined ? 1 : Number(rgb[4]);
  if (alpha === 0) return 'transparent';
  if (alpha < 1) return value;
  const hex = rgb.slice(1, 4).map((channel) => Number(channel).toString(16).padStart(2, '0'));
  return `#${hex.join('')}`;
}

/** `12.3456px` → `12.3px`; `normal` and `auto` stay words. */
function formatLength(value: string): string {
  const px = /^(-?\d+(?:\.\d+)?)px$/.exec(value);
  return px ? `${Math.round(Number(px[1]) * 10) / 10}px` : value;
}

/** A computed longhand the way the inspector shows it and the message reports it. */
export function formatEditValue(property: EditProperty, value: string): string {
  const { kind } = EDIT_PROPERTIES[property];
  if (kind === 'color') return formatColor(value);
  // A flex or grid gap of `normal` is no gap at all.
  if (property === 'gap' && value === 'normal') return '0px';
  return kind === 'length' ? formatLength(value) : value;
}
