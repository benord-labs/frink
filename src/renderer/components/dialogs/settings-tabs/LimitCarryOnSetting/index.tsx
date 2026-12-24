import { toast } from 'sonner';
import { trpc } from '../../../../lib/trpc';
import { Switch } from '../../../ui/switch';

const LABEL = 'Carry on by itself';

/** The Preferences row for carrying chats on by themselves after a usage limit or Frink closing. */
export function LimitCarryOnSetting() {
  const utils = trpc.useUtils();
  const { data } = trpc.limitWaits.setting.useQuery();
  const setSetting = trpc.limitWaits.setSetting.useMutation({
    onError: (error) => toast.error(error.message),
    onSettled: () => utils.limitWaits.setting.invalidate(),
  });
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3">
      <div className="flex flex-col gap-1 min-w-0">
        <span className="text-sm font-medium text-foreground">{LABEL}</span>
        <span className="text-xs text-muted-foreground leading-relaxed">
          When a chat is cut off, because its AI plan's usage limit is reached or because Frink
          closed, Frink carries it on by itself once it can. This uses your plan. Chats cut off over
          a day ago wait for you
        </span>
      </div>
      <Switch
        aria-label={LABEL}
        checked={data?.enabled ?? true}
        onCheckedChange={(enabled) => setSetting.mutate({ enabled })}
        className="shrink-0"
      />
    </div>
  );
}
