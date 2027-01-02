import type { ReactElement } from 'react';
import type { SmallCalls, SmallCallUse } from '../../../../../../shared/types/usage-history';
import { Panel, Row } from '../UsageInsights';

const LABELS: Record<SmallCallUse, string> = {
  bot: 'Reading your answers to your bot',
  explain: 'Explaining part of a reply',
  lines: 'Saying what each chat needs from you',
  names: 'Naming chats and projects',
  recap: 'Summing up what your chats did',
  route: 'Finding the chat you mean',
};

const CENT = 0.01;
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const price = (usd: number): string =>
  usd > 0 && usd < CENT ? `under ${money.format(CENT)}` : money.format(usd);

const times = (calls: number): string =>
  `${calls.toLocaleString()} ${calls === 1 ? 'time' : 'times'}`;

/** What Frink's own short questions to Claude came to, by what they were for. */
export function SmallClaudeCalls({ uses, calls, usd, todayUsd }: SmallCalls): ReactElement {
  return (
    <Panel title="Small questions to Claude">
      <p className="mb-1 text-sm text-muted-foreground">
        What Frink asked Claude outside your chats in the last 30 days, at Claude's API prices. On a
        Claude plan this isn't a bill: it uses a little of your plan.
      </p>
      {uses.map(({ use, ...own }) => (
        <Row key={use} label={LABELS[use]}>
          {times(own.calls)} · {price(own.usd)}
        </Row>
      ))}
      <Row label="Today">{price(todayUsd)}</Row>
      <Row label="All 30 days">
        <span className="font-medium">
          {times(calls)} · {price(usd)}
        </span>
      </Row>
    </Panel>
  );
}
