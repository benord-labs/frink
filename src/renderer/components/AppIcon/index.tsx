import { AppWindow } from 'lucide-react';
import { cn } from '@/lib/utils';

/** An added app's own icon, or a plain window for one without. */
export function AppIcon({ icon, className }: { icon: string | null; className?: string }) {
  if (!icon) return <AppWindow className={cn('size-4', className)} aria-hidden />;
  return (
    <img
      src={icon}
      alt=""
      draggable={false}
      className={cn('size-4 rounded-sm object-contain', className)}
    />
  );
}
