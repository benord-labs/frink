import { Button, Input } from '@benord-labs/frink-primitives';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalJustifyCenter,
  AlignHorizontalJustifyEnd,
  AlignHorizontalJustifyStart,
  AlignHorizontalSpaceBetween,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  AlignVerticalSpaceBetween,
  type LucideIcon,
  StretchHorizontal,
  StretchVertical,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignStart,
  Undo2,
} from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useEffect, useState } from 'react';
import {
  EDIT_PROPERTIES,
  type EditProperty,
  type EditPropertySpec,
  nudgeValue,
  sharedValue,
  typedValue,
  WORDS_MAX,
} from '../../../../shared/lib/browser/edit-properties';
import type { BrowserEditPart } from '../../../../shared/types/browser';
import type { PageEditor } from '@/lib/browser/use-page-editor';
import { useFrameCoalesced } from '@/lib/themes/editor/use-frame-coalesced';
import { toHex } from '@/lib/themes/palette/color';
import { cn } from '@/lib/utils';
import { ChangeList } from './ChangeList';

const FIELD_LABELS: Record<EditProperty, string> = {
  width: 'Width',
  height: 'Height',
  'padding-y': 'Space inside ↕',
  'padding-x': 'Space inside ↔',
  'margin-y': 'Space outside ↕',
  'margin-x': 'Space outside ↔',
  gap: 'Gap',
  'border-radius': 'Corners',
  'font-size': 'Text size',
  'font-weight': 'Weight',
  color: 'Text colour',
  'background-color': 'Fill',
  'text-align': 'Align',
  'align-items': 'Line up',
  'justify-content': 'Spread',
  words: 'Words',
};

const TEXT_ALIGN = [TextAlignStart, TextAlignCenter, TextAlignEnd];
const ROW_ITEMS = [
  AlignStartHorizontal,
  AlignCenterHorizontal,
  AlignEndHorizontal,
  StretchVertical,
];
const ROW_SPREAD = [
  AlignHorizontalJustifyStart,
  AlignHorizontalJustifyCenter,
  AlignHorizontalJustifyEnd,
  AlignHorizontalSpaceBetween,
];
const COLUMN_ITEMS = [AlignStartVertical, AlignCenterVertical, AlignEndVertical, StretchHorizontal];
const COLUMN_SPREAD = [
  AlignVerticalJustifyStart,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalSpaceBetween,
];
const CHOICE_NAMES = ['Start', 'Centre', 'End', 'Stretch'];

type FieldProps = { part: BrowserEditPart; property: EditProperty; editor: PageEditor };

/** The properties worth offering for this part, in the order they show. */
function fieldsFor({ layout, hasText, values }: BrowserEditPart): EditProperty[] {
  const box = layout !== 'other';
  const fields: Array<[EditProperty, boolean]> = [
    ['width', true],
    ['height', true],
    ['padding-y', true],
    ['padding-x', true],
    ['margin-y', true],
    ['margin-x', true],
    ['gap', box],
    ['border-radius', true],
    ['font-size', hasText],
    ['font-weight', hasText],
    ['color', hasText],
    ['background-color', true],
    ['text-align', hasText && !box],
    ['align-items', box],
    ['justify-content', box],
    ['words', values.words !== undefined],
  ];
  return fields.flatMap(([property, shown]) => (shown ? [property] : []));
}

/** Keeps what is being typed while focused, so a late update never overwrites it. */
function useDraft(shown: string) {
  const [draft, setDraft] = useState(shown);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setDraft(shown);
  }, [shown, focused]);
  const focus = () => setFocused(true);
  const blur = () => {
    setFocused(false);
    setDraft(shown);
  };
  return { draft, setDraft, focus, blur };
}

/** Sends a property's value at most once a frame, so a drag never queues up edits. */
function useLiveSet({ part, property, editor }: FieldProps) {
  return useFrameCoalesced((value: string) => editor.set(part.id, property, value));
}

function FieldShell({
  label,
  changed,
  onUndo,
  wide,
  children,
}: {
  label: string;
  changed: boolean;
  onUndo: () => void;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cn('flex h-7 min-w-0 items-center gap-2', wide && 'col-span-full')}>
      <span className="w-24 shrink-0 truncate text-xs text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-1 items-center gap-1">
        {children}
        {changed && (
          <Button
            variant="ghost"
            size="xs"
            iconOnly
            aria-label={`Undo ${label}`}
            className="h-6 w-6 shrink-0 rounded-md p-0"
            onClick={onUndo}
          >
            <Undo2 className="size-3.5" aria-hidden />
          </Button>
        )}
      </div>
    </div>
  );
}

function NumberField(props: FieldProps & { label: string }) {
  const { part, property, label } = props;
  const shared = sharedValue(part.values[property]);
  // Only a px length or a bare weight is a number to nudge; anything else shows as it is.
  const number =
    shared !== null && /^-?\d+(\.\d+)?(px)?$/.test(shared) ? Number.parseFloat(shared) : Number.NaN;
  const draft = useDraft(Number.isFinite(number) ? String(Math.round(number * 10) / 10) : '');
  const hint = shared === 'auto' ? 'Auto' : (shared ?? 'Mixed');
  const { push, flush } = useLiveSet(props);
  const weight = property === 'font-weight';
  const send = (typed: string) => {
    const value = typedValue(property, typed);
    if (value !== null) push(value);
  };
  const nudge = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const next = nudgeValue(property, draft.draft, event.key === 'ArrowUp', event.shiftKey);
    if (next === null) return;
    draft.setDraft(String(Number.parseFloat(next)));
    push(next);
  };
  return (
    <div className="flex items-center gap-1">
      <Input
        size="xs"
        aria-label={label}
        inputMode="decimal"
        className="w-16 px-2 tabular-nums"
        value={draft.draft}
        placeholder={Number.isFinite(number) ? undefined : hint}
        disabled={shared === 'auto'}
        onFocus={draft.focus}
        onBlur={() => {
          flush();
          draft.blur();
        }}
        onChange={(event) => {
          draft.setDraft(event.target.value);
          send(event.target.value);
        }}
        onKeyDown={nudge}
      />
      {!weight && <span className="text-xs text-muted-foreground">px</span>}
    </div>
  );
}

/** A native colour well, which opens outside the app window so the page never freezes, and the
 * value as text, which takes any CSS colour. */
function ColorField(props: FieldProps & { label: string }) {
  const shown = sharedValue(props.part.values[props.property]) ?? '';
  const draft = useDraft(shown);
  const { push, flush } = useLiveSet(props);
  const take = (value: string) => {
    draft.setDraft(value);
    if (CSS.supports('color', value)) push(value);
  };
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <input
        type="color"
        aria-label={`${props.label}, pick a colour`}
        value={toHex(draft.draft) ?? '#000000'}
        onChange={(event) => take(event.target.value)}
        onBlur={flush}
        className="size-4 shrink-0 cursor-pointer rounded-sm border border-border/60 bg-transparent p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-sm [&::-webkit-color-swatch]:border-0"
      />
      <Input
        size="xs"
        aria-label={props.label}
        className="w-24 px-2 tabular-nums"
        value={draft.draft}
        onFocus={draft.focus}
        onBlur={() => {
          flush();
          draft.blur();
        }}
        onChange={(event) => take(event.target.value)}
      />
    </div>
  );
}

function iconsFor(property: EditProperty, layout: BrowserEditPart['layout']): LucideIcon[] {
  if (property === 'text-align') return TEXT_ALIGN;
  const column = layout === 'flex-column';
  if (property === 'align-items') return column ? COLUMN_ITEMS : ROW_ITEMS;
  return column ? COLUMN_SPREAD : ROW_SPREAD;
}

/** One choice of a few, as a radio group; ← and → move between them. */
function ChoiceField({ part, property, editor, label }: FieldProps & { label: string }) {
  const spec: EditPropertySpec = EDIT_PROPERTIES[property];
  const choices = spec.choices ?? [];
  const current = sharedValue(part.values[property]);
  const icons = iconsFor(property, part.layout);
  const pick = (choice: string) => editor.set(part.id, property, choice);
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    // From the focused choice; the checked one waits for the page.
    const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
    const from = buttons.findIndex((button) => button === event.target);
    const at = (from + step + choices.length) % choices.length;
    pick(choices[at] ?? '');
    buttons[at]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className="flex" onKeyDown={move}>
      {choices.map((choice, at) => {
        const Icon = icons[at] ?? Undo2;
        const on = choice === current;
        const name = property === 'justify-content' && at === 3 ? 'Spread out' : CHOICE_NAMES[at];
        return (
          <button
            key={choice}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={name}
            tabIndex={on || (at === 0 && !choices.includes(current ?? '')) ? 0 : -1}
            onClick={() => pick(choice)}
            className={cn(
              'flex size-7 items-center justify-center rounded-md hover:text-foreground',
              on ? 'bg-foreground/10 text-foreground' : 'text-muted-foreground',
            )}
          >
            <Icon className="size-4" aria-hidden />
          </button>
        );
      })}
    </div>
  );
}

function WordsField(props: FieldProps & { label: string }) {
  const draft = useDraft(props.part.values.words?.[0] ?? '');
  const { push, flush } = useLiveSet(props);
  return (
    <Input
      size="xs"
      aria-label={props.label}
      maxLength={WORDS_MAX}
      className="px-2"
      value={draft.draft}
      onFocus={draft.focus}
      onBlur={() => {
        flush();
        draft.blur();
      }}
      onChange={(event) => {
        draft.setDraft(event.target.value);
        push(event.target.value);
      }}
    />
  );
}

function Field(props: FieldProps & { changeId: string | null }) {
  const { property, changeId, editor } = props;
  const label = FIELD_LABELS[property];
  const { kind } = EDIT_PROPERTIES[property];
  const control =
    kind === 'color' ? (
      <ColorField {...props} label={label} />
    ) : kind === 'choice' ? (
      <ChoiceField {...props} label={label} />
    ) : kind === 'words' ? (
      <WordsField {...props} label={label} />
    ) : (
      <NumberField {...props} label={label} />
    );
  return (
    <FieldShell
      label={label}
      changed={changeId !== null}
      wide={kind === 'words'}
      onUndo={() => changeId && editor.undo(changeId)}
    >
      {control}
    </FieldShell>
  );
}

function PartView({ part, editor }: { part: BrowserEditPart; editor: PageEditor }) {
  const changes = new Map(
    (editor.edit?.changes ?? []).flatMap((change) =>
      change.id.startsWith(`${part.id}:`) ? [[change.property, change.id]] : [],
    ),
  );
  return (
    <div className="flex flex-col gap-2">
      <p className="-mt-1.5 truncate text-xs text-muted-foreground">
        {part.source ?? 'No file found for this part'}
      </p>
      {part.gone && (
        <p className="text-muted-foreground">This part left the page, so it can’t be changed.</p>
      )}
      <div
        hidden={part.gone}
        className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-x-4 gap-y-1.5"
      >
        {fieldsFor(part).map((property) => (
          <Field
            key={`${part.id}:${property}`}
            part={part}
            property={property}
            editor={editor}
            changeId={changes.get(property) ?? null}
          />
        ))}
      </div>
    </div>
  );
}

function ViewButton(props: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={props.active}
      onClick={props.onClick}
      className={cn(
        'text-sm',
        props.active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
      )}
    >
      {props.label}
    </button>
  );
}

/** Under the page for the whole edit session, at one height so the page never re-lays out as
 * parts are selected. Nothing in it opens over the page, which would freeze it to a still. */
export function BrowserEditInspector({ editor }: { editor: PageEditor }) {
  const [view, setView] = useState<'part' | 'changes'>('part');
  const { edit } = editor;
  if (!edit) return null;
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    if (edit.confirmingLeave) editor.stay();
    else editor.leave(false);
  };
  return (
    <section
      aria-label="Edit the selected part"
      className="flex h-56 max-h-[45%] shrink-0 flex-col gap-2 overflow-y-auto border-t border-border/30 px-2.5 py-2 text-sm"
      onKeyDown={onKeyDown}
    >
      <div className="flex items-baseline gap-3">
        <p className="min-w-0 flex-1 truncate text-foreground">
          {edit.selected ? `${edit.selected.number} · ${edit.selected.label}` : 'Nothing selected'}
        </p>
        <ViewButton active={view === 'part'} label="This part" onClick={() => setView('part')} />
        <ViewButton
          active={view === 'changes'}
          label={`All changes (${edit.changes.length})`}
          onClick={() => setView('changes')}
        />
      </div>
      {/* Locked while Apply sends: the session ends after it, so a later edit would be lost. */}
      <fieldset disabled={editor.sending} className="min-w-0">
        {view === 'changes' ? (
          <ChangeList changes={edit.changes} labels={FIELD_LABELS} onUndo={editor.undo} />
        ) : edit.selected ? (
          <PartView part={edit.selected} editor={editor} />
        ) : (
          <p className="text-muted-foreground">Its size, spacing, colours and words show here.</p>
        )}
      </fieldset>
    </section>
  );
}
