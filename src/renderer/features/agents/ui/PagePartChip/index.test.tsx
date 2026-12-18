// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PagePartChips } from '.';

afterEach(cleanup);

describe('PagePartChips', () => {
  it('numbers each part and removes its picture with it', () => {
    const onRemove = vi.fn();
    const context = (id: string, text: string) => ({
      id,
      text,
      sourceMessageId: `page-part:${id}`,
    });
    const picture = { id: 'img-1', filename: 'page-part-b.jpg', url: 'blob:b' };
    const { getByLabelText, getByRole } = render(
      <PagePartChips
        parts={[
          { context: context('a', 'Box\nPage: http://a.test/'), number: 1, picture: null },
          { context: context('b', 'Button “Save”\nPage: http://a.test/'), number: 2, picture },
        ]}
        onRemove={onRemove}
      />,
    );

    expect(getByLabelText('Page part 2: Button “Save”')).toHaveTextContent('2Button “Save”');
    fireEvent.click(getByRole('button', { name: 'Remove page part 2' }));
    expect(onRemove).toHaveBeenCalledWith({ context: 'b', picture: 'img-1' });
  });
});
