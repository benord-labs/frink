import { Button } from '@benord-labs/frink-primitives';
import { type ReactElement, useEffect, useState } from 'react';
import { useSettingsNavigation } from '../../../../../hooks/useSettingsNavigation';
import { trpc } from '../../../../../lib/trpc';
import { naturalVoiceOffered, rememberNaturalVoiceOffer } from '../../../../../lib/voice/offer';

function OfferButton({ className }: { className: string }): ReactElement {
  const { openSettingsTab } = useSettingsNavigation();
  useEffect(rememberNaturalVoiceOffer, []);
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => openSettingsTab('voice')}
      className={className}
    >
      Try the natural voice
    </Button>
  );
}

/** Points to the better voice during one reading, and never again. */
export function NaturalVoiceOffer({ className }: { className: string }): ReactElement | null {
  const [offered] = useState(naturalVoiceOffered);
  const { data: localVoice } = trpc.voice.localState.useQuery(undefined, { enabled: !offered });
  if (offered || localVoice?.kind !== 'missing') return null;
  return <OfferButton className={className} />;
}
