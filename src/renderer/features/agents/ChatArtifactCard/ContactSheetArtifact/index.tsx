import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ChatArtifact } from '../../../../../shared/types/chat-artifacts';
import type { ReadImageFile } from '../../../../lib/code-editor/files/use-read-image-file';
import { ImageFullscreen } from '../../ui/ImageFullscreen';
import { MissingArtifact } from '../MissingArtifact';

type SheetData = Extract<ChatArtifact, { kind: 'contact-sheet' }>;
type Cell = SheetData['cells'][number];

const THEME_ORDER: Record<Cell['theme'], number> = { light: 0, dark: 1 };

function cellLabel(cell: Cell): string {
  return `${cell.width} px · ${cell.theme === 'dark' ? 'Dark' : 'Light'}`;
}

/** Rows by theme, columns by width, so each row reads narrow to wide. */
function orderCells(cells: Cell[]): Cell[] {
  return [...cells].sort(
    (a, b) => THEME_ORDER[a.theme] - THEME_ORDER[b.theme] || a.width - b.width,
  );
}

type CellProps = {
  cell: Cell;
  useReadImage: ReadImageFile;
  onLoaded: (path: string, url: string) => void;
  onOpen: (path: string) => void;
};

function SheetCell({ cell, useReadImage, onLoaded, onOpen }: CellProps) {
  const { dataUrl, error } = useReadImage(cell.view.path);
  useEffect(() => {
    if (dataUrl) onLoaded(cell.view.path, dataUrl);
  }, [cell.view.path, dataUrl, onLoaded]);
  const label = cellLabel(cell);
  return (
    <div className="min-w-0">
      {error ? (
        <MissingArtifact />
      ) : (
        <button
          type="button"
          aria-label={`Open ${label}`}
          className="block aspect-3/4 w-full cursor-zoom-in overflow-hidden rounded-md border border-border/60 bg-foreground/[0.06]"
          onClick={() => onOpen(cell.view.path)}
        >
          {dataUrl && (
            <img src={dataUrl} alt={label} className="h-full w-full object-cover object-top" />
          )}
        </button>
      )}
      <p className="mt-1 truncate text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

/** One page at several widths and both themes; zoom steps through every cell. */
export function ContactSheetArtifact({
  artifact,
  useReadImage,
}: {
  artifact: SheetData;
  useReadImage: ReadImageFile;
}) {
  const cells = useMemo(() => orderCells(artifact.cells), [artifact.cells]);
  const columns = new Set(cells.map((cell) => cell.width)).size;
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [openPath, setOpenPath] = useState<string | null>(null);
  const onLoaded = useCallback(
    (path: string, url: string) =>
      setUrls((known) => (known[path] === url ? known : { ...known, [path]: url })),
    [],
  );
  const loaded = cells.filter((cell) => urls[cell.view.path]);
  const openIndex = loaded.findIndex((cell) => cell.view.path === openPath);
  return (
    <>
      <div
        className="grid gap-2"
        style={{ gridTemplateColumns: `repeat(${Math.max(1, columns)}, minmax(0, 1fr))` }}
      >
        {cells.map((cell) => (
          <SheetCell
            key={cell.view.path}
            cell={cell}
            useReadImage={useReadImage}
            onLoaded={onLoaded}
            onOpen={setOpenPath}
          />
        ))}
      </div>
      {openIndex >= 0 && (
        <ImageFullscreen
          images={loaded.map((cell) => ({
            id: cell.view.path,
            filename: cellLabel(cell),
            url: urls[cell.view.path] ?? '',
          }))}
          initialIndex={openIndex}
          onClose={() => setOpenPath(null)}
        />
      )}
    </>
  );
}
