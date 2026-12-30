import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Globe } from 'lucide-react-native';
import { pageRows, todayWords, trailWords } from '@frink/shared/lib/bot/pages';
import type { BotTrail } from '@frink/shared/types/bot';
import { useResource } from '../../lib/connection';
import { usePageTitle } from '../../navigation/page-title';
import { EmptyState, ListGroup, ListRow } from '../../ui/list';
import { ResourceStatus } from '../../ui/resource-status';
import { Screen } from '../../ui/screen';
import { Text } from '../../ui/text';
import { GUTTER, space } from '../../ui/theme';

function Trail({ trail }: { trail: BotTrail }) {
  const [open, setOpen] = useState(false);
  const from = [trail.app, trailWords(trail)].filter(Boolean).join(' · ');
  return (
    <View>
      <ListRow title={trail.title} subtitle={from} onPress={() => setOpen(!open)} />
      {open && (
        <View style={{ paddingHorizontal: GUTTER, paddingBottom: space.md, gap: space.sm }}>
          {pageRows(trail).map(({ place, time }, n) => (
            <View key={n} style={{ flexDirection: 'row', gap: space.md }}>
              <Text variant="secondary" style={{ flex: 1 }}>
                {place}
              </Text>
              <Text variant="secondary" color="muted">
                {time}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

/** The pages each of the bot's jobs was on, and for how long. */
export function BotPagesScreen() {
  const heading = usePageTitle('Pages');
  const { data, ...status } = useResource({ type: 'botPages' });
  const today = data && todayWords(data, Date.now());
  return (
    <Screen>
      <ScrollView
        testID="bot-pages"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: 64, gap: space.md }}
      >
        {heading}
        <ResourceStatus {...status} />
        {today && (
          <Text variant="secondary" color="muted" style={{ paddingHorizontal: GUTTER }}>
            {today}
          </Text>
        )}
        {data?.length === 0 && <EmptyState icon={Globe} title="Nothing yet" />}
        {!!data?.length && (
          <ListGroup>
            {data.map((trail) => (
              <Trail key={trail.id} trail={trail} />
            ))}
          </ListGroup>
        )}
      </ScrollView>
    </Screen>
  );
}
