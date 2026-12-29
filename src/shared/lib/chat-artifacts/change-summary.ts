import type { ChatArtifact } from '../../types/chat-artifacts';

type Proof = Pick<
  Extract<ChatArtifact, { kind: 'proof' }>,
  'before' | 'after' | 'regions' | 'changedPct'
>;

/** How much a page changed between the two pictures of a proof, e.g. "12% changed". */
export function changeSummary({ before, after, regions, changedPct }: Proof): string {
  if (before.width !== after.width || before.height !== after.height) return 'Screen size changed';
  if (regions.length === 0) return 'No visible change';
  return `${changedPct < 1 ? '<1' : Math.round(changedPct)}% changed`;
}
