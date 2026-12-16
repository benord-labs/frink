import { describe, expect, it } from 'vitest';
import { RefTable } from './ref-table';

function refNumber(ref: string): number {
  return Number(ref.slice(1));
}

describe('RefTable', () => {
  it('drops the refs of an iframe session, including frames nested inside it', () => {
    const refs = new RefTable();
    const main = refs.assign({ backendNodeId: 1, role: 'button', name: 'Save' });
    const inFrame = refs.assign({
      backendNodeId: 1,
      sessionId: 'frame-1',
      role: 'button',
      name: 'Pay',
    });
    const nested = refs.assign({
      backendNodeId: 7,
      sessionId: 'frame-2',
      owner: { backendNodeId: 3, sessionId: 'frame-1' },
      role: 'link',
      name: 'Terms',
    });

    refs.dropSession('frame-1');
    expect(refs.resolve(main).name).toBe('Save');
    expect(() => refs.resolve(inFrame)).toThrow(`Ref ${inFrame} is stale: its frame reloaded.`);
    expect(() => refs.resolve(nested)).toThrow(`Ref ${nested} is stale: its frame reloaded.`);
    const again = refs.assign({
      backendNodeId: 1,
      sessionId: 'frame-1',
      role: 'button',
      name: 'Pay',
    });
    expect(refNumber(again)).toBeGreaterThan(refNumber(nested));
  });

  it('never resolves a ref another page handed out, so a mixed-up pageId cannot click the wrong element', () => {
    const pageA = new RefTable();
    const pageB = new RefTable();
    const onA = pageA.assign({ backendNodeId: 4, role: 'button', name: 'Delete account' });
    const onB = pageB.assign({ backendNodeId: 4, role: 'button', name: 'Cancel' });
    expect(onB).not.toBe(onA);
    expect(() => pageB.resolve(onA)).toThrow(
      `Ref ${onA} is stale: no snapshot of this page gave it out.`,
    );
  });
});
