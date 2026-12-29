import { toast } from 'sonner';
import { Switch } from '@/components/ui/switch';
import { trpc } from '@/lib/trpc';

/** Whether this computer stays awake on its charger so a paired phone can reach it. */
export function StayAwakeSwitch() {
  const utils = trpc.useUtils();
  const { data } = trpc.power.stayAwakeForPhone.useQuery();
  const save = trpc.power.setStayAwakeForPhone.useMutation({
    onError: (error) => toast.error(error.message),
    onSettled: () => utils.power.stayAwakeForPhone.invalidate(),
  });
  return (
    <div className="flex items-start justify-between gap-4 border-t border-border/60 px-4 py-4">
      <div className="space-y-1">
        <label htmlFor="stay-awake-for-phone" className="text-sm font-medium">
          Stay awake for my phone
        </label>
        <p
          id="stay-awake-for-phone-hint"
          className="max-w-prose text-xs leading-relaxed text-muted-foreground"
        >
          Works while plugged in. Closing a laptop's lid still puts it to sleep, unless a display is
          attached.
        </p>
      </div>
      <Switch
        id="stay-awake-for-phone"
        aria-describedby="stay-awake-for-phone-hint"
        checked={data?.enabled ?? true}
        disabled={save.isPending}
        onCheckedChange={(enabled) => save.mutate({ enabled })}
      />
    </div>
  );
}
