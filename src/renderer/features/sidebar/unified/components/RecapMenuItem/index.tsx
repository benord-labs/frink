import { BellOff, BellRing } from 'lucide-react';
import type { ReactElement } from 'react';
import { toast } from 'sonner';
import { DropdownMenuItem } from '../../../../../components/ui/dropdown-menu';
import { trpc } from '../../../../../lib/trpc';

/** Keeps a private chat out of catch-ups, or lets it back in. */
export function RecapMenuItem({ chatId }: { chatId: string }): ReactElement {
  const utils = trpc.useUtils();
  const { data: leftOut } = trpc.brief.leftOut.useQuery();
  const setLeftOut = trpc.brief.setLeftOut.useMutation({
    onError: (error) => toast.error(error.message),
    onSettled: () => utils.brief.leftOut.invalidate(),
  });
  const isLeftOut = leftOut?.includes(chatId) ?? false;
  const Icon = isLeftOut ? BellRing : BellOff;
  return (
    <DropdownMenuItem
      disabled={!leftOut}
      onClick={() => setLeftOut.mutate({ chatId, leftOut: !isLeftOut })}
    >
      <Icon className="h-4 w-4 mr-2" />
      {isLeftOut ? 'Include in catch-ups' : 'Leave out of catch-ups'}
    </DropdownMenuItem>
  );
}
