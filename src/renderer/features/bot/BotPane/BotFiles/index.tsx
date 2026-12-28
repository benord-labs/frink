import { Button } from '@benord-labs/frink-primitives';
import { File, Film, Image } from 'lucide-react';
import { type ReactElement, useState } from 'react';
import type { BotFile } from '../../../../../shared/types/bot';

const ICONS = { image: Image, video: Film, file: File };

export type BotFilesProps = {
  /** Newest first. */
  files: BotFile[];
  onOpenFile: (file: BotFile) => void;
};

/** The picture itself; an icon for anything else, and for one that will not load. */
function Preview({ file: { kind, url } }: { file: BotFile }) {
  const [isBroken, setBroken] = useState(false);
  if (url && kind === 'image' && !isBroken) {
    return (
      <img
        src={url}
        alt=""
        loading="lazy"
        className="size-full object-cover"
        onError={() => setBroken(true)}
      />
    );
  }
  const Icon = ICONS[kind];
  return <Icon className="size-6 text-muted-foreground" strokeWidth={1.5} aria-hidden />;
}

/** Pictures and files from the chat and its jobs. */
export function BotFiles({ files, onOpenFile }: BotFilesProps): ReactElement {
  if (files.length === 0) {
    return <p className="py-11 text-center text-sm text-muted-foreground">Nothing yet</p>;
  }
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-x-2.5 gap-y-3.5 p-1">
      {files.map((file) => (
        <li key={file.id} className="min-w-0">
          <Button
            variant="ghost"
            size="auto"
            className="block w-full rounded-[13px] p-0 text-left text-[13px] leading-[18px] font-normal tracking-normal hover:bg-transparent"
            onClick={() => onOpenFile(file)}
          >
            <span className="mb-[7px] grid aspect-4/3 place-items-center overflow-hidden rounded-[13px] bg-foreground/6">
              <Preview file={file} />
            </span>
            <span className="block truncate px-0.5">{file.name}</span>
          </Button>
        </li>
      ))}
    </ul>
  );
}
