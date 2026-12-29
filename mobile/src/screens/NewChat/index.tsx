import { useHeaderHeight } from '@react-navigation/elements';
import { useEffect, useRef, useState } from 'react';
import { AppState, KeyboardAvoidingView, Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { deliver } from '../../lib/chat/deliver';
import { keepLocalPhotos } from '../../lib/chat/local-photos';
import { addPending, changePending, pendingKey, type PendingEntry } from '../../lib/chat/pending';
import { useConnection, useResource } from '../../lib/connection';
import { useDrafts } from '../../lib/drafts';
import { useOverview } from '../../lib/overview';
import { readPreferences, savePreferences, type NewChatPreferences } from '../../lib/preferences';
import { useRootNavigation } from '../../navigation/routes';
import { ResourceStatus } from '../../ui/resource-status';
import { Text } from '../../ui/text';
import { GUTTER, space } from '../../ui/theme';
import {
  Composer,
  useComposerAttachments,
  useComposerState,
  useSharedInto,
} from '../Chat/Composer';
import { ChipButton } from '../Chat/Composer/chip';
import { AutoSwitch, ModeMenu, ModelMenus } from '../Chat/Composer/controls';
import { MenuChip } from '../Chat/Composer/menu';
import { Sheet } from '../Chat/Composer/sheet';
import { useExecutionReady, useKeyboardShown } from '../Chat/environment';
import { useChatHeader } from '../Chat/header';
import { chosenProject, creationChoiceChanged, PLACES } from './new-chat-options';
import { ProjectPicker } from './project-picker';
import { useStartChat } from './use-start-chat';

const ios = Platform.OS === 'ios';
const NO_PROJECTS = 'Add a project in Frink on your computer to start a chat.';
const DRAFT = 'new-chat';

/**
 * A new chat is a blank conversation: the same message box as any chat, with the project, where
 * it works, the mode and the model chosen in it. The chat is made on the computer by the first message,
 * or by asking for the models, since the model list belongs to a chat.
 */
export function NewChat({ requestedProjectId }: { requestedProjectId?: string }) {
  const navigation = useRootNavigation();
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const keyboard = useKeyboardShown();
  const projects = useResource({ type: 'projects' }, { interval: 10_000 });
  const ready = useExecutionReady();
  const { connection, request } = useConnection();
  const drafts = useDrafts();
  const [choice, setChoice] = useState<NewChatPreferences | null>(null);
  const [picking, setPicking] = useState(false);
  const chat = useStartChat();
  const { created } = chat;
  const settings = useComposerState(created?.chatId ?? '', created?.subChatId);
  const project = chosenProject(projects.data, choice?.projectId ?? null);
  const start = () =>
    choice && project ? chat.create({ ...choice, projectId: project.id }) : undefined;
  const attachments = useComposerAttachments(created, { retainPicked: true, ensureTarget: start });
  // What is shared from another app goes to the bot; an older computer has none.
  const overview = useOverview().data;
  const takesShares = overview && !overview.bot && choice && project;
  const input = useSharedInto(takesShares ? DRAFT : null, attachments);

  useChatHeader(
    { name: 'New chat', kind: undefined, project: project?.name, activity: undefined, elapsed: '' },
    null,
  );
  useEffect(() => {
    void readPreferences().then((saved) =>
      setChoice(
        (current) => current ?? { ...saved, projectId: requestedProjectId ?? saved.projectId },
      ),
    );
  }, [requestedProjectId]);
  // Leaving after only looking at the models would strand an empty chat on the computer.
  const leave = useRef(chat.leave);
  leave.current = chat.leave;
  useEffect(() => () => leave.current(), []);

  // The project and where it works are fixed when a chat is made, so changing either starts over.
  function choose(next: NewChatPreferences) {
    // Compared by the project each choice resolves to: a saved project that no longer exists
    // shows the first one, and picking that same one again changes nothing.
    const target = chosenProject(projects.data, next.projectId);
    const shown = choice && { ...choice, projectId: project?.id ?? choice.projectId };
    if (
      creationChoiceChanged(shown, { ...next, projectId: target?.id ?? next.projectId }, !!created)
    ) {
      chat.discard();
      if (attachments.items.length && target) void chat.create({ ...next, projectId: target.id });
    }
    setChoice(next);
  }

  // The first message shows on the chat's own screen while it goes out.
  async function send() {
    const made = await start();
    if (!made || !choice || !project) return;
    // A model or mode picked a moment ago must be saved before the message that uses it.
    if (!(await settings.settled()) || !chat.claim(made)) return;
    const { value, requestId } = drafts.get(DRAFT, '');
    const first: PendingEntry = {
      id: requestId,
      text: value,
      attachments: attachments.files,
      kind: 'send',
      state: 'sending',
    };
    keepLocalPhotos(requestId, attachments.photos);
    const outbox = { key: pendingKey(connection?.deviceId, made.chatId, made.subChatId), ...made };
    changePending(outbox.key, (entries) => addPending(entries, first));
    drafts.clear(DRAFT, requestId);
    void savePreferences({ ...choice, projectId: project.id });
    navigation.replace('Chat', { id: made.chatId, subChatId: made.subChatId });
    void deliver({ request, app: AppState }, outbox, first);
  }

  const note = chat.error
    ? { text: chat.error, error: true }
    : settings.error
      ? { text: settings.error, error: true }
      : projects.data?.length === 0
        ? { text: NO_PROJECTS }
        : null;
  const busy = chat.busy;
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={ios ? 'padding' : undefined}>
      <View
        testID="chat-transcript"
        style={{
          flex: 1,
          justifyContent: 'flex-end',
          paddingTop: ios ? headerHeight : 0,
          paddingHorizontal: 10,
          paddingBottom: keyboard ? space.sm : Math.max(insets.bottom, space.sm),
          gap: space.md,
        }}
      >
        {!keyboard && (
          <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: GUTTER }}>
            <Text style={{ textAlign: 'center' }}>What would you like to work on?</Text>
          </View>
        )}
        <ResourceStatus {...projects} />
        {choice && (
          <View testID="composer" style={{ width: '100%', maxWidth: 720, alignSelf: 'center' }}>
            <Composer
              activity="idle"
              executionReady={ready}
              flowRun={false}
              busy={busy}
              note={note}
              draft={DRAFT}
              onSend={() => void send()}
              onStop={() => {}}
              attachments={attachments}
              input={input}
              onUpdate={(patch) => settings.change({ type: 'updateComposer', patch })}
              onMode={() => {}}
              inline={
                created && settings.composer ? (
                  <ModelMenus
                    composer={settings.composer}
                    disabled={busy}
                    onUpdate={(patch) => settings.change({ type: 'updateComposer', patch })}
                  />
                ) : (
                  <ChipButton
                    label="Model"
                    accessibilityLabel="Choose model"
                    disabled={busy || !!created || !project || !ready}
                    onPress={() => void start()}
                  />
                )
              }
              below={
                <>
                  <ChipButton
                    label={project?.name ?? 'Project'}
                    accessibilityLabel={project ? `Project: ${project.name}` : 'Choose project'}
                    disabled={busy}
                    onPress={() => setPicking(true)}
                  />
                  <MenuChip
                    label={choice.useWorktree ? 'Worktree' : 'Local'}
                    accessibilityLabel={`Work in: ${choice.useWorktree ? 'Worktree' : 'Local'}`}
                    disabled={busy}
                    groups={[
                      {
                        title: 'Work in',
                        value: choice.useWorktree ? 'worktree' : 'local',
                        options: PLACES,
                        onPick: (id) => choose({ ...choice, useWorktree: id === 'worktree' }),
                      },
                    ]}
                  />
                  <ModeMenu
                    mode={settings.composer?.mode ?? choice.mode}
                    debugAvailable={!!settings.composer?.debugAvailable}
                    accountType={settings.composer?.account?.type}
                    // A made chat takes its mode as a saved setting, which needs its settings read.
                    disabled={busy || (!!created && !settings.composer)}
                    onMode={(mode) => {
                      if (created) settings.change({ type: 'setMode', mode });
                      if (mode !== 'debug') choose({ ...choice, mode });
                    }}
                  />
                  {created && settings.composer && (
                    <AutoSwitch
                      composer={settings.composer}
                      disabled={busy}
                      onUpdate={(patch) => settings.change({ type: 'updateComposer', patch })}
                    />
                  )}
                </>
              }
            />
          </View>
        )}
      </View>
      {picking && choice && (
        <Sheet title="Project" onClose={() => setPicking(false)}>
          <ProjectPicker
            projects={projects.data ?? []}
            selectedId={project?.id ?? null}
            onSelect={(projectId) => {
              choose({ ...choice, projectId });
              setPicking(false);
            }}
          />
        </Sheet>
      )}
    </KeyboardAvoidingView>
  );
}
