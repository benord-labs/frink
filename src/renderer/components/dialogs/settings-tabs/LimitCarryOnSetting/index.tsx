import { toast } from 'sonner';
import { trpc } from '../../../../lib/trpc';
import { Switch } from '../../../ui/switch';

const LABEL = 'Carry on after usage limits';

/** The Preferences row for carrying chats on by themselves once their plan's usage limit resets. */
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
          When a chat reaches its AI plan's usage limit, Frink waits for the limit to reset and
          carries on by itself. Frink needs to be open then; if it's closed or your computer is
          asleep, it carries on once it's back, unless that is over a day later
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
