import type { ComponentProps } from 'react';
import { Text as Span } from 'react-native';
import { Text } from '../../../ui/text';
import { type as ramp } from '../../../ui/theme';
import { type InlineRun, inlineRuns } from './inline-runs';

function Run({ run: { text, bold, italic, code } }: { run: InlineRun }) {
  if (!bold && !italic && !code) return text;
  return (
    <Span
      style={{
        ...(bold && { fontWeight: '700' }),
        ...(italic && { fontStyle: 'italic' }),
        ...(code && { fontFamily: ramp.mono.fontFamily }),
      }}
    >
      {text}
    </Span>
  );
}

/** A few words with bold, italics and code drawn, inside a row that is itself tapped. */
export function InlineMarkdown({
  children,
  ...props
}: Omit<ComponentProps<typeof Text>, 'children'> & { children: string }) {
  return (
    <Text {...props}>
      {inlineRuns(children).map((run, index) => (
        <Run key={index} run={run} />
      ))}
    </Text>
  );
}
