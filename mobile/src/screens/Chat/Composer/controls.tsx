import { useState } from 'react';
import { Pressable } from 'react-native';
import { ToggleLeft, ToggleRight } from 'lucide-react-native';
import { unsupportedModes } from '@frink/shared/lib/ai-providers';
import { autoModeLabel } from '@frink/shared/lib/auto-mode-label';
import {
  EFFORT_LABEL,
  findPickerSelection,
  groupPickerModels,
  pickInWindow,
  type PickerFamily,
  type PickerWindow,
} from '@frink/shared/lib/model-picker-label/groups';
import type { MobileChatMode, MobileComposer } from '@frink/shared/types/remote/mobile';
import type { MobilePickerModel } from '@frink/shared/types/remote/mobile-picker';
import { tell } from '../../../ui/tell';
import { Text } from '../../../ui/text';
import { useTheme } from '../../../ui/theme';
import { MenuChip } from './menu';
import { MODES, ModelSheet, modelLabel, selectedTier, type ComposerPatch } from './sheets';

export type { ComposerPatch } from './sheets';

const MORE = 'more';

type Family = PickerFamily<MobilePickerModel>;
type Selection = { family: Family; window: PickerWindow<MobilePickerModel> };
type Tier = ReturnType<typeof selectedTier>;

const familyName = (family: Family) =>
  modelLabel({ ...family.defaultWindow.defaultTier, detail: undefined });

/** Model and effort, inside the message box beside Attach. The rarer settings (context window,
 *  Thinking, speed, account) stay one tap further, in the sheet. */
export function ModelMenus({
  composer,
  disabled,
  onUpdate,
  onAccount,
}: {
  composer: MobileComposer;
  disabled: boolean;
  onUpdate: (patch: ComposerPatch) => void;
  onAccount?: (accountId: string) => void;
}) {
  const [sheet, setSheet] = useState(false);
  const families = groupPickerModels(composer.models);
  const current = findPickerSelection(families, composer.settings.modelId);
  const tier = current ? selectedTier(current.window, composer.settings.modelId) : undefined;
  return (
    <>
      <FamilyMenu
        families={families}
        current={current}
        tier={tier}
        title={composer.provider === 'claude' ? 'Claude' : 'Codex'}
        disabled={disabled}
        onUpdate={onUpdate}
        onMore={() => setSheet(true)}
      />
      {current && (
        <EffortMenu
          current={current}
          tier={tier}
          xhigh={composer.xhighSupported}
          disabled={disabled}
          onUpdate={onUpdate}
        />
      )}
      {sheet && (
        <ModelSheet
          composer={composer}
          onClose={() => setSheet(false)}
          onUpdate={onUpdate}
          onAccount={onAccount}
        />
      )}
    </>
  );
}

function FamilyMenu({
  families,
  current,
  tier,
  title,
  disabled,
  onUpdate,
  onMore,
}: {
  families: Family[];
  current: Selection | undefined;
  tier: Tier;
  title: string;
  disabled: boolean;
  onUpdate: (patch: ComposerPatch) => void;
  onMore: () => void;
}) {
  const model = current ? familyName(current.family) : 'Model';
  return (
    <MenuChip
      label={model}
      accessibilityLabel={`Model: ${model}`}
      disabled={disabled}
      groups={[
        {
          title,
          value: current?.family.key,
          options: families.map((family) => ({ id: family.key, label: familyName(family) })),
          onPick: (key) => {
            const family = families.find((candidate) => candidate.key === key);
            if (family)
              onUpdate({
                modelId: pickInWindow(family.defaultWindow, tier?.effort, Boolean(tier?.ultra)).id,
              });
          },
        },
        { options: [{ id: MORE, label: 'More settings…' }], onPick: onMore },
      ]}
    />
  );
}

function EffortMenu({
  current,
  tier,
  xhigh,
  disabled,
  onUpdate,
}: {
  current: Selection;
  tier: Tier;
  xhigh: boolean;
  disabled: boolean;
  onUpdate: (patch: ComposerPatch) => void;
}) {
  const efforts = current.window.tiers.filter(
    (candidate) => candidate.effort && (xhigh || candidate.effort !== 'xhigh'),
  );
  if (!tier?.effort || efforts.length < 2) return null;
  const effort = EFFORT_LABEL[tier.effort];
  return (
    <MenuChip
      label={effort}
      accessibilityLabel={`Effort: ${effort}`}
      disabled={disabled}
      groups={[
        {
          title: 'Effort',
          value: tier.effort,
          options: efforts.map((candidate) => ({
            id: candidate.effort!,
            label: EFFORT_LABEL[candidate.effort!],
          })),
          onPick: (id) => {
            const picked = efforts.find((candidate) => candidate.effort === id);
            if (picked)
              onUpdate({
                modelId: pickInWindow(current.window, picked.effort, Boolean(tier.ultra)).id,
              });
          },
        },
      ]}
    />
  );
}

/** How Frink works in this chat, in the quiet row under the message box. */
export function ModeMenu({
  mode,
  debugAvailable,
  accountType,
  disabled,
  onMode,
}: {
  mode: MobileChatMode;
  debugAvailable: boolean;
  /** The login that answers: some have no Plan or Debug, which are then not offered. */
  accountType?: string;
  disabled: boolean;
  onMode: (mode: MobileChatMode) => void;
}) {
  const missing = unsupportedModes(accountType);
  const modes = MODES.filter(
    ({ id }) => !missing.includes(id) && (id !== 'debug' || debugAvailable),
  );
  const label = modes.find((candidate) => candidate.id === mode)?.label ?? MODES[0].label;
  return (
    <MenuChip
      label={label}
      accessibilityLabel={`Mode: ${label}`}
      disabled={disabled}
      groups={[
        {
          title: 'Mode',
          value: mode,
          options: modes.map(({ id, label, detail }) => ({ id, label, detail })),
          onPick: (id) => onMode(id as MobileChatMode),
        },
      ]}
    />
  );
}

/** Whether routine steps are approved without asking, and one tap to change it. */
export function AutoSwitch({
  composer,
  disabled,
  onUpdate,
}: {
  composer: MobileComposer;
  disabled: boolean;
  onUpdate: (patch: ComposerPatch) => void;
}) {
  const t = useTheme();
  const reason = composer.autoUnavailableReason;
  const isOn = !reason && composer.settings.autoMode;
  const label = autoModeLabel(isOn, !reason);
  const Icon = isOn ? ToggleRight : ToggleLeft;
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel="Auto"
      accessibilityHint={reason || undefined}
      accessibilityState={{ checked: isOn, disabled }}
      aria-checked={isOn}
      disabled={disabled}
      onPress={() => (reason ? tell(label, reason) : onUpdate({ autoMode: !isOn }))}
      hitSlop={{ top: 8, bottom: 8 }}
      style={({ pressed }) => ({
        minHeight: 28,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        opacity: disabled ? 0.45 : pressed ? 0.6 : 1,
      })}
    >
      <Icon size={17} color={isOn ? t.accent : t.muted} strokeWidth={2} />
      <Text
        variant="secondary"
        color={isOn ? 'accent' : reason ? 'muted' : 'secondary'}
        style={{ fontWeight: '500' }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
