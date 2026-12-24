import { Button } from '@benord-labs/frink-primitives';
import { Plus } from 'lucide-react';
import { cn } from '../../../../lib/utils';
import {
  COMPOSER_ICON_BUTTON_CLASS,
  HIDE_ATTACH_TIER,
} from '../../main/chat-composer-shell-classes';

type Props = { label: string; onClick: () => void; disabled?: boolean };

/** The composer's attach control, shared by the new-chat and active-chat toolbars. */
export function ComposerAttachButton({ label, onClick, disabled = false }: Props) {
  return (
    <Button
      variant="ghost"
      size="sm"
      iconOnly
      className={cn(COMPOSER_ICON_BUTTON_CLASS, HIDE_ATTACH_TIER)}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
    >
      <Plus className="h-4 w-4" />
    </Button>
  );
}
