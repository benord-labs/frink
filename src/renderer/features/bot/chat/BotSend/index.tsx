import type { ReactElement } from 'react';
import { alwaysSend, SEND_IT } from '../../../../../shared/lib/bot/queue';
import { writtenSchema, writtenText } from '../../../../../shared/lib/browser/written';
import { permissionQuestion } from '../../../../../shared/lib/permissions/question';
import type { PromptData } from '../../../../../shared/types/permissions';
import { BotBubble } from '../BotBubble';
import { BotPermission } from '../BotPermission';
import { BotPreview } from '../BotPreview';

type Props = {
  prompt: PromptData;
  /** The site it would be sent on. */
  site: string;
  onYes: () => void;
  /** Gets the rule that stands for "always". */
  onAlways: (rule: string) => void;
  onNo: () => void;
};

/** A message the bot, or something that works for it, would send: the question and the exact words. */
export function BotSend(props: Props): ReactElement {
  const { prompt, site, onYes, onAlways, onNo } = props;
  const written = writtenSchema.safeParse(prompt.input).data;
  const rule = prompt.suggestedRules?.[0];
  const question = permissionQuestion({
    kind: 'browser',
    tool: prompt.tool,
    path: site,
    project: null,
  });
  return (
    <>
      <BotBubble>{question.map(({ text }) => text).join('')}</BotBubble>
      <BotPreview
        text={written ? writtenText(written) : null}
        picture={null}
        onOpenPicture={() => undefined}
      />
      <BotPermission
        yes={SEND_IT}
        always={rule ? alwaysSend(site) : null}
        onYes={onYes}
        onAlways={() => rule && onAlways(rule)}
        onNo={onNo}
      />
    </>
  );
}
