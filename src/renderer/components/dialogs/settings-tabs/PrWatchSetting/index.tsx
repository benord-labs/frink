import { toast } from 'sonner';
import { trpc } from '../../../../lib/trpc';
import { Switch } from '../../../ui/switch';

const LABEL = 'Watch pull requests your agents open';

/** The Preferences row that turns automatic PR watching on or off for new pull requests. */
export function PrWatchSetting() {
  const utils = trpc.useUtils();
  const { data: enabled } = trpc.chats.getPrAutoWatch.useQuery();
  const setAutoWatch = trpc.chats.setPrAutoWatch.useMutation({
    onMutate: async (next) => {
      await utils.chats.getPrAutoWatch.cancel();
      utils.chats.getPrAutoWatch.setData(undefined, next);
    },
    onError: (error) => toast.error(error.message),
    onSettled: () => utils.chats.getPrAutoWatch.invalidate(),
  });
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3">
      <div className="flex flex-col gap-1 min-w-0">
        <span className="text-sm font-medium text-foreground">{LABEL}</span>
        <span className="text-xs text-muted-foreground leading-relaxed">
          When a pull request a chat opened fails its checks, conflicts with its base branch or gets
          a review, Frink sends the chat what happened so the agent can fix it. Needs the GitHub CLI
          (gh) signed in
        </span>
      </div>
      <Switch
        aria-label={LABEL}
        checked={enabled ?? true}
        onCheckedChange={(next) => setAutoWatch.mutate(next)}
        className="shrink-0"
      />
    </div>
  );
}
