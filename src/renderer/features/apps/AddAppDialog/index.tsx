import { useIsMutating } from '@tanstack/react-query';
import { getMutationKey } from '@trpc/react-query';
import { useSetAtom } from 'jotai';
import { type ReactElement, useRef, useState } from 'react';
import type { FolderApp } from '../../../../shared/types/apps';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { openAppAtom } from '@/lib/atoms';
import { trpc } from '@/lib/trpc';
import { isWindows } from '@/lib/utils/platform';
import { AddressForm } from './AddressForm';
import { FolderAppConfirm } from './FolderAppConfirm';
import { FoundApps } from './FoundApps';

type Step = 'find' | 'address' | FolderApp;

type Props = {
  onClose: () => void;
  /** Runs when it closes without adding an app; after one was added, its tab takes the keyboard. */
  onCancelAutoFocus: (event: Event) => void;
  /** Opens the app just added, for a caller with something to settle first. */
  openAdded?: (id: string) => void;
};

/** Adds an app from a folder Frink then runs, or by address, and opens its tab. Mounted only while
 * open, so a typed token goes with it. */
export function AddAppDialog({ onClose, onCancelAutoFocus, openAdded }: Props) {
  // Frink can't run apps on Windows yet, so an address is the only way there.
  const [step, setStep] = useState<Step>(isWindows() ? 'address' : 'find');
  const openApp = useSetAtom(openAppAtom);
  const addingByAddress = useIsMutating({ mutationKey: getMutationKey(trpc.apps.add) });
  const addingFolder = useIsMutating({ mutationKey: getMutationKey(trpc.apps.addFolder) });
  const isAdding = addingByAddress + addingFolder > 0;
  const goBack = (): void => setStep('find');
  const wasAdded = useRef(false);
  const onAdded = (id: string): void => {
    wasAdded.current = true;
    onClose();
    (openAdded ?? openApp)(id);
  };

  const renderStep = (): ReactElement => {
    if (step === 'find') {
      return <FoundApps onPick={setStep} onUseAddress={() => setStep('address')} />;
    }
    if (step === 'address') {
      return <AddressForm onBack={isWindows() ? undefined : goBack} onAdded={onAdded} />;
    }
    return <FolderAppConfirm app={step} onBack={goBack} onAdded={onAdded} />;
  };

  return (
    <Dialog open onOpenChange={() => !isAdding && onClose()}>
      <DialogContent
        className="w-[480px] overflow-y-auto"
        onCloseAutoFocus={(event) => !wasAdded.current && onCancelAutoFocus(event)}
      >
        {renderStep()}
      </DialogContent>
    </Dialog>
  );
}
