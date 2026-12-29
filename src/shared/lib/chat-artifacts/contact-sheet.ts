import type { ChatArtifact } from '../../types/chat-artifacts';

type Cell = Extract<ChatArtifact, { kind: 'contact-sheet' }>['cells'][number];
type Look = Pick<Cell, 'width' | 'theme'>;

const THEME_ORDER: Record<Cell['theme'], number> = { light: 0, dark: 1 };

/** What one picture of a sheet shows, e.g. "390 px · Light". */
export const cellLabel = ({ width, theme }: Look): string =>
  `${width} px · ${theme === 'dark' ? 'Dark' : 'Light'}`;

/** Rows by theme, columns by width, so each row reads narrow to wide. */
export const orderCells = <Each extends Look>(cells: Each[]): Each[] =>
  [...cells].sort((a, b) => THEME_ORDER[a.theme] - THEME_ORDER[b.theme] || a.width - b.width);
