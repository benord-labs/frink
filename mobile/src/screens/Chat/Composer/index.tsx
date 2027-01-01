import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  TextInput,
  View,
  useWindowDimensions,
  type TextStyle,
} from 'react-native';
import { ArrowUp, AudioLines, Square } from 'lucide-react-native';
import type {
  MobileActivity,
  MobileChatMode,
  MobileComposer,
} from '@frink/shared/types/remote/mobile';
import { withReference } from '../../../lib/changes/view';
import { useDraft } from '../../../lib/drafts';
import { useSettled } from '../../../lib/use-settled';
import { useDictation, voiceSupported } from '../../../lib/voice/use-dictation';
import type { RootRoutes } from '../../../navigation/routes';
import { IconButton } from '../../../ui/button';
import { GlassSurface } from '../../../ui/material';
import { space, useTheme } from '../../../ui/theme';
import {
  acceptsMessage,
  actionEnabled,
  composerMode,
  composerPlaceholder,
  type ComposerMode,
} from '../chat-state';
import { Note } from '../note';
import { ACTION, AttachButton, AttachmentTray, type Attachments } from './attach';
import { AutoSwitch, ModeMenu, ModelMenus, type ComposerPatch } from './controls';
import { LINE, linesThatFit, messageInputSizing } from './input-sizing';
import { MicButton } from './mic';

export { useComposerAttachments } from './use-attachments';
export { useComposerState } from './use-composer-state';
export { useSharedInto } from './use-shared';
export type { ComposerPatch } from './controls';

// iOS scales lineHeight with Dynamic Type, so every height derived from LINE scales with it too.
const MAX_FONT_SCALE = 2;
/** Web inputs draw a focus outline React Native has no prop for. */
export const bareInput: TextStyle =
  Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : {};

function useLine() {
  const { fontScale } = useWindowDimensions();
  return Math.round(LINE * Math.min(Math.max(fontScale, 1), MAX_FONT_SCALE));
}

/** The trailing control: Send (violet arrow) and Stop (square) share one slot, so typing while
 *  Frink works turns Stop into Send in place. */
function ActionButton({
  mode,
  enabled,
  busy,
  stopLabel,
  onSend,
  onStop,
}: {
  mode: ComposerMode;
  enabled: boolean;
  busy: boolean;
  stopLabel: string;
  onSend: () => void;
  onStop: () => void;
}) {
  const t = useTheme();
  const stop = mode === 'stop';
  const bg = !enabled ? t.fill : stop ? t.text : t.accent;
  return (
    <Pressable
      // Its own button, so a press that began on Send can't end on Stop.
      key={stop ? 'stop' : 'send'}
      accessibilityRole="button"
      accessibilityLabel={stop ? stopLabel : 'Send message'}
      accessibilityState={{ disabled: !enabled, busy }}
      disabled={!enabled}
      onPress={stop ? onStop : onSend}
      hitSlop={6}
      style={({ pressed }) => ({
        width: ACTION,
        height: ACTION,
        borderRadius: ACTION / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: bg,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      {busy ? (
        <ActivityIndicator size="small" color={t.muted} />
      ) : stop ? (
        <Square size={12} color={t.background} fill={t.background} />
      ) : (
        <ArrowUp size={19} color={enabled ? t.onAccent : t.muted} strokeWidth={2.5} />
      )}
    </Pressable>
  );
}

/** Adds text another screen asked for, such as a line picked in Changes, to the draft once. */
function useAskedText(value: string, update: (value: string) => void) {
  const navigation = useNavigation<NativeStackNavigationProp<RootRoutes, 'Chat'>>();
  const ask = useRoute<RouteProp<RootRoutes, 'Chat'>>().params?.ask;
  useEffect(() => {
    if (!ask) return;
    update(withReference(value, ask));
    navigation.setParams({ ask: undefined });
  }, [ask]);
}

/** Sends just after the tap. iOS corrects the last word on that same tap, and says so after it: sent
 * before that, the message goes out uncorrected and its text comes back in the emptied box. */
function useSendSoon(draft: string, canSend: boolean, onSend: () => void) {
  const waiting = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef({ canSend, onSend });
  const send = () => {
    if (!waiting.current) return;
    clearTimeout(waiting.current);
    waiting.current = undefined;
    // By then a first tap may have sent it.
    if (latest.current.canSend) latest.current.onSend();
  };
  // Another conversation takes the box over: what was tapped here goes first, from here.
  useEffect(() => send, [draft]);
  useEffect(() => {
    latest.current = { canSend, onSend };
  });
  return () => {
    clearTimeout(waiting.current);
    waiting.current = setTimeout(send, 50);
  };
}

export function Composer({
  activity,
  executionReady,
  flowRun,
  busy,
  note,
  draft,
  onSend,
  onStop,
  composer,
  inline,
  below,
  attach = true,
  autoFocus = false,
  attachments,
  input,
  onUpdate,
  onMode,
  onAccount,
  onVoice,
  name,
  room,
}: {
  activity: MobileActivity;
  executionReady: boolean;
  /** Stopping this chat ends a whole Flow run. */
  flowRun: boolean;
  busy: boolean;
  note: { text: string; error?: boolean } | null;
  /** The draft this box edits; it redraws only the box, not the conversation, as you type. */
  draft: string;
  onSend: () => void;
  onStop: () => void;
  composer?: MobileComposer;
  /** Stand in for the model menus and the row under the box, for a chat that doesn't exist yet. */
  inline?: ReactNode;
  below?: ReactNode;
  /** Uploads belong to a chat, so a blank one takes files once it exists. */
  attach?: boolean;
  autoFocus?: boolean;
  attachments: Attachments;
  /** The box itself, for a chat that writes in it. */
  input?: RefObject<TextInput | null>;
  onUpdate: (patch: ComposerPatch) => void;
  onMode: (mode: MobileChatMode) => void;
  onAccount?: (accountId: string) => void;
  /** Opens hands-free voice mode; offered only while the box is empty. */
  onVoice?: () => void;
  /** Who it writes to, when that isn't Frink. */
  name?: string;
  /** The height there is for it. It grows to its usual lines without one. */
  room?: number;
}) {
  const t = useTheme();
  const line = useLine();
  const { value, update } = useDraft(draft, '');
  useAskedText(value, update);
  const [contentHeight, setContentHeight] = useState(LINE);
  const mode = composerMode(
    activity,
    { text: value, files: attachments.items.length },
    executionReady,
    flowRun,
  );
  // A second tap on Send finds Stop there, once the turn it started runs.
  const settled = useSettled(mode, true);
  const dictation = useDictation(draft, mode !== 'unavailable');
  // Any message that can start a turn takes files, so Attach stays put as Stop turns into Send.
  const attachable = attach && acceptsMessage(activity, executionReady, flowRun);
  const enabled =
    !busy &&
    (mode !== 'stop' || settled) &&
    actionEnabled(mode, {
      text: value,
      files: attachments.ids.length,
      uploading: attachments.uploading,
      failed: attachments.failed,
    });
  const dictationNote = dictation.notice ? { text: dictation.notice, error: false } : null;
  const shown =
    note ??
    dictationNote ??
    (flowRun && activity === 'background' && value.trim()
      ? { text: 'Kept until the background work finishes.' }
      : null);
  const settings =
    inline ??
    (composer && (
      <ModelMenus composer={composer} disabled={busy} onUpdate={onUpdate} onAccount={onAccount} />
    ));
  const context =
    below ??
    (composer && (
      <>
        <ModeMenu
          mode={composer.mode}
          debugAvailable={composer.debugAvailable}
          accountType={composer.account?.type}
          disabled={busy}
          onMode={onMode}
        />
        <AutoSwitch composer={composer} disabled={busy} onUpdate={onUpdate} />
      </>
    ));
  const sendSoon = useSendSoon(draft, enabled && mode !== 'stop', onSend);
  const [above, setAbove] = useState(0);
  const [tray, setTray] = useState(0);
  const hasAbove = !!shown || (executionReady && !!context);
  const hasTray = attachable && attachments.items.length > 0;
  // Only from what is measured apart from the text: going by its own height, it would never settle.
  const others = (hasAbove ? above + 6 : 0) + (hasTray ? tray + 10 : 0);
  const most = linesThatFit(room, others, line);
  const sizing = messageInputSizing(Platform.OS === 'web', line, contentHeight, !!value, most);
  // Context stays above the floating composer; the model and Send share its lower row.
  return (
    <View style={{ gap: 6 }}>
      {hasAbove && (
        <View
          style={{ gap: 6 }}
          onLayout={({ nativeEvent }) => setAbove(nativeEvent.layout.height)}
        >
          {shown && (
            <View style={{ paddingHorizontal: space.md }}>
              <Note error={shown.error}>{shown.text}</Note>
            </View>
          )}
          {executionReady && context && (
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                alignItems: 'center',
                columnGap: space.lg,
                paddingHorizontal: space.lg,
              }}
            >
              {context}
            </View>
          )}
        </View>
      )}
      <GlassSurface style={{ borderRadius: 25, padding: 12, gap: 10 }}>
        {hasTray && (
          <View onLayout={({ nativeEvent }) => setTray(nativeEvent.layout.height)}>
            <AttachmentTray attachments={attachments} />
          </View>
        )}
        <View style={{ paddingHorizontal: 4 }}>
          <TextInput
            ref={input}
            accessibilityLabel="Message"
            placeholder={composerPlaceholder(activity, executionReady, flowRun, name)}
            placeholderTextColor={t.muted}
            selectionColor={t.accent}
            value={value}
            onChangeText={(text) => {
              update(text);
              dictation.edited(text);
            }}
            editable={mode !== 'unavailable'}
            autoFocus={autoFocus}
            multiline
            maxLength={32000}
            maxFontSizeMultiplier={MAX_FONT_SCALE}
            scrollEnabled={sizing.scrollEnabled}
            onContentSizeChange={
              sizing.measure
                ? (event) => setContentHeight(event.nativeEvent.contentSize.height)
                : undefined
            }
            style={[{ padding: 0, fontSize: 17, color: t.text }, sizing.style, bareInput]}
          />
        </View>
        <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          {attachable && <AttachButton attachments={attachments} disabled={busy} />}
          <View
            style={{
              flex: 1,
              minWidth: 0,
              flexDirection: 'row',
              alignItems: 'center',
              gap: space.md,
            }}
          >
            {executionReady && settings}
          </View>
          {onVoice && mode !== 'unavailable' && !value.trim() && (
            <IconButton icon={AudioLines} label="Voice mode" size={ACTION} onPress={onVoice} />
          )}
          {voiceSupported && mode !== 'unavailable' && (
            <MicButton
              listening={dictation.phase !== 'idle'}
              disabled={busy}
              onPress={dictation.toggle}
            />
          )}
          <ActionButton
            mode={mode}
            enabled={enabled}
            busy={mode === 'send' && attachments.uploading}
            stopLabel={flowRun ? 'Stop run' : 'Stop'}
            onSend={() => {
              dictation.abort();
              sendSoon();
            }}
            onStop={onStop}
          />
        </View>
      </GlassSurface>
    </View>
  );
}
