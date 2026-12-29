import type { IconProps } from '@iconify/react/offline';
import openaiLogo from '@iconify-icons/ri/openai-fill';
import { Bot } from 'lucide-react';
import type { ReactElement } from 'react';
import { iconifyComponent } from '@/lib/utils/iconify-component';
import { aiProviderIcons } from '../../../shared/lib/ai-provider-icons';

const aiProviderIcon = aiProviderIcons(openaiLogo);

type MarkProps = Omit<IconProps, 'icon'>;
type Mark = (props: MarkProps) => ReactElement;

/** A neutral glyph for a provider with no mark of its own, so it never borrows another's. */
function FallbackMark({ className }: MarkProps): ReactElement {
  return <Bot className={className} aria-hidden />;
}

/** The provider's mark as a stable component; a missing type is a legacy Claude account. */
export function aiProviderMark(provider: string | null | undefined): Mark {
  const icon = aiProviderIcon(provider);
  return icon ? iconifyComponent(icon) : FallbackMark;
}
