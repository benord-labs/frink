import { Button } from '@benord-labs/frink-primitives';
import type { ReactElement } from 'react';
import { type LookState, lookTargetKey } from '@/lib/brief/use-look';
import { aiProvider, isInstalledAgent } from '../../../../../shared/lib/ai-providers';
import type { BriefLook } from '../../../../../shared/types/brief';
import { LookPicture } from '../LookPicture';

type LookViewProps = { look: LookState; picture: NonNullable<BriefLook['picture']> };

/** A picture of the screen, and the chat it will go to. */
export function LookView({ look, picture }: LookViewProps): ReactElement {
  const { target, targets } = look;
  const agent = aiProvider(target?.provider);
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-3 px-3 pb-1">
      {picture.reason && (
        <p role="alert" className="w-full">
          Not sent. {picture.reason}
        </p>
      )}
      <LookPicture look={look} url={picture.url} />
      <div className="min-w-0 flex-1 space-y-2">
        {target ? (
          <label className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">To</span>
            {/* The system's own menu: any other would be cut off at this small window's edge. */}
            <select
              value={lookTargetKey(target)}
              onChange={(event) => look.choose(event.target.value)}
              // The panel moves focus to the box on a click, which would shut the menu.
              onClick={(event) => event.stopPropagation()}
              className="h-8 min-w-0 flex-1 truncate rounded-[10px] border border-border bg-transparent px-2 text-sm outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              {targets.map((each) => (
                <option key={lookTargetKey(each)} value={lookTargetKey(each)}>
                  {each.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p>There is no chat to send this to yet. Add a project in Frink first.</p>
        )}
        {isInstalledAgent(agent) && (
          <p className="text-xs text-muted-foreground">
            {agent.name} can see pictures only with some of its models.
          </p>
        )}
        <div className="-ml-2 flex">
          <Button variant="ghost" className="px-2" onClick={look.remove}>
            Remove
          </Button>
          <Button variant="ghost" className="px-2" onClick={look.capture}>
            Take it again
          </Button>
        </div>
      </div>
    </div>
  );
}
