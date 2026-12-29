import { View } from 'react-native';
import { stepWords } from '@frink/shared/lib/work-log/step-words';
import type { StatusGlyph as GlyphName, StatusTone } from '../../../lib/status';
import { StatusGlyph } from '../../../ui/glyphs';
import { Text } from '../../../ui/text';
import { space, useTheme } from '../../../ui/theme';
import { Disclosure } from './disclosure';
import { realSteps, STEP_ENDS, toolRunSummary, type Tool } from './parts';

const GLYPH: Record<Tool['state'], { glyph: GlyphName; tone: StatusTone }> = {
  running: { glyph: 'live', tone: 'accent' },
  completed: { glyph: 'done', tone: 'quiet' },
  failed: { glyph: 'failed', tone: 'danger' },
  interrupted: { glyph: 'cancelled', tone: 'quiet' },
  unknown: { glyph: 'never', tone: 'quiet' },
};
const SUMMARY = {
  running: { ...GLYPH.running, color: 'accent' },
  done: { ...GLYPH.completed, color: 'muted' },
  failed: { ...GLYPH.failed, color: 'danger' },
  stopped: { ...GLYPH.interrupted, color: 'muted' },
} as const;

function ToolLine({ tool: { name, state } }: { tool: Tool }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 28 }}>
      <StatusGlyph {...GLYPH[state]} size={14} />
      <Text variant="secondary" numberOfLines={1} style={{ flexShrink: 1 }}>
        {stepWords(name, state !== 'running')}
      </Text>
      {STEP_ENDS[state] && (
        <Text variant="secondary" color="muted">
          {STEP_ENDS[state]}
        </Text>
      )}
    </View>
  );
}

/** A run of steps as one quiet line ("Ran 3 commands, read 2 files") that opens to the step list. A
 * live one still belongs to a reply being written, and says what it does now. */
export function ToolRun({ tools, isLive = false }: { tools: Tool[]; isLive?: boolean }) {
  const t = useTheme();
  const { label, state } = toolRunSummary(tools, isLive);
  const { color, ...glyph } = SUMMARY[state];
  const steps = realSteps(tools);
  return (
    <Disclosure label={label} color={color} glyph={<StatusGlyph {...glyph} size={15} />}>
      {steps.length > 0 && (
        <View
          style={{
            marginLeft: 7,
            paddingLeft: space.md + 3,
            borderLeftWidth: 1,
            borderColor: t.border,
            paddingVertical: space.xs,
          }}
        >
          {steps.map((tool) => (
            <ToolLine key={tool.id} tool={tool} />
          ))}
        </View>
      )}
    </Disclosure>
  );
}
