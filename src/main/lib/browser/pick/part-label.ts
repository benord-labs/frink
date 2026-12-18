import { cleanPageText } from '../safety';

/** What the accessibility tree says a node is, and what the page shows of it. */
export type PartFacts = {
  /** Chromium's accessible role, e.g. `button`; empty when the tree has none. */
  role: string;
  /** Chromium's accessible name: aria-label, label text, alt or own text. */
  name: string;
  /** Visible text, as the page reports it. */
  text: string;
  tag: string;
  /** Framework component names, innermost first. */
  components: string[];
};

const NAME_MAX = 32;

const KIND_BY_ROLE = new Map<string, string>([
  ['button', 'Button'],
  ['link', 'Link'],
  ['textbox', 'Text box'],
  ['searchbox', 'Search box'],
  ['combobox', 'Dropdown'],
  ['listbox', 'List'],
  ['checkbox', 'Checkbox'],
  ['switch', 'Switch'],
  ['radio', 'Option'],
  ['slider', 'Slider'],
  ['tab', 'Tab'],
  ['menuitem', 'Menu item'],
  ['img', 'Image'],
  ['image', 'Image'],
  ['heading', 'Heading'],
  ['paragraph', 'Text'],
  ['StaticText', 'Text'],
  ['LabelText', 'Text'],
  ['list', 'List'],
  ['listitem', 'List item'],
  ['table', 'Table'],
  ['row', 'Table row'],
  ['cell', 'Table cell'],
  ['navigation', 'Menu'],
  ['menu', 'Menu'],
  ['banner', 'Header'],
  ['contentinfo', 'Footer'],
  ['form', 'Form'],
  ['dialog', 'Dialog'],
  ['main', 'Main area'],
  ['article', 'Article'],
  ['region', 'Section'],
]);

const KIND_BY_TAG = new Map<string, string>([
  ['svg', 'Image'],
  ['picture', 'Image'],
  ['canvas', 'Image'],
  ['video', 'Video'],
  ['body', 'Whole page'],
  ['html', 'Whole page'],
]);

/** The first line of `value`, tidied and cut to a chip's length. */
function shortName(value: string): string {
  const line = cleanPageText(value, 200).trim().split('\n')[0]?.replace(/\s+/g, ' ') ?? '';
  return line.length > NAME_MAX ? `${line.slice(0, NAME_MAX - 1).trimEnd()}…` : line;
}

/** A page part in plain words, as people would point at it: `Button “Start free trial”`.
 * Page-derived, so it is cleaned here and still treated as untrusted wherever it goes. */
export function partLabel(facts: PartFacts): string {
  const whole = KIND_BY_TAG.get(facts.tag) === 'Whole page';
  const kind =
    KIND_BY_ROLE.get(facts.role) ??
    KIND_BY_TAG.get(facts.tag) ??
    shortName(facts.components[0] ?? 'Box');
  if (whole) return kind;
  const name = shortName(facts.name) || shortName(facts.text);
  return name ? `${kind} “${name}”` : kind;
}
