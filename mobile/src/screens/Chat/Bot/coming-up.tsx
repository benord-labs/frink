import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { taskSays, taskTime } from '@frink/shared/lib/bot/when';
import type { MobileBotTask } from '@frink/shared/types/remote/mobile-bot';
import { useConnection } from '../../../lib/connection';
import { confirmDestructive } from '../../../ui/confirm';
import { Text } from '../../../ui/text';
import { GUTTER, space } from '../../../ui/theme';
import { SheetSection } from '../Composer/sheet';
import { Note } from '../note';

const timeLine = (task: MobileBotTask): string => {
  const time = taskTime(task, Date.now());
  return task.isOwn ? `${taskSays(task)} · ${time}` : time;
};

/** What the bot will do by itself, as under Coming up on the computer. */
export function ComingUp({ tasks, onSaved }: { tasks: MobileBotTask[]; onSaved: () => void }) {
  const { request } = useConnection();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = async ({ id, title }: MobileBotTask) => {
    if (!(await confirmDestructive(`Remove “${title}”?`, 'It won’t happen anymore.', 'Remove'))) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await request({ type: 'botRemoveTask', id });
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not remove that.');
    }
    setBusy(false);
  };
  return (
    <SheetSection title="Coming up">
      {tasks.map((task) => (
        <View
          key={task.id}
          testID={`bot-task-${task.id}`}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.md,
            paddingHorizontal: GUTTER,
            paddingVertical: space.sm,
          }}
        >
          <View style={{ flex: 1 }}>
            <Text variant="row">{task.title}</Text>
            <Text variant="secondary" color="muted">
              {timeLine(task)}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove: ${task.title}`}
            disabled={busy}
            onPress={() => void remove(task)}
            style={({ pressed }) => ({
              minHeight: 44,
              justifyContent: 'center',
              opacity: pressed || busy ? 0.6 : 1,
            })}
          >
            <Text variant="row" color="danger">
              Remove
            </Text>
          </Pressable>
        </View>
      ))}
      {error && <Note error>{error}</Note>}
    </SheetSection>
  );
}
