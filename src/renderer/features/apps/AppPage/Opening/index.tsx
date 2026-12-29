import type { ReactElement, ReactNode } from 'react';
import { Spinner } from '@/components/ui/spinner';

export function Centered({ children }: { children: ReactNode }): ReactElement {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

export function Opening({ name }: { name: string }): ReactElement {
  return (
    <Centered>
      <Spinner className="size-5" />
      <p role="status">Opening {name}…</p>
    </Centered>
  );
}
