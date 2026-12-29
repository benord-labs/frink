import { View } from 'react-native';
import { CircleQuestionMark } from 'lucide-react-native';
import type { MobileAnswered } from '@frink/shared/types/remote/mobile-agent';
import { Text } from '../../../ui/text';
import { answeredHeading } from '../Decision/answers';
import { DecisionCard } from '../questions';

/** Questions that no longer wait, with what was picked: the answer carries the weight. */
export function AnsweredCard({ answered }: { answered: MobileAnswered }) {
  return (
    <DecisionCard icon={CircleQuestionMark} eyebrow={answeredHeading(answered)} settled>
      {answered.questions.map(({ label, answer }, index) => (
        <View key={`${index}-${label}`} style={{ gap: 2 }}>
          <Text variant="secondary" color="muted" numberOfLines={3}>
            {label}
          </Text>
          {!!answer && (
            <Text variant="row" selectable style={{ fontWeight: '400' }}>
              {answer}
            </Text>
          )}
        </View>
      ))}
    </DecisionCard>
  );
}
