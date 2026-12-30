// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { BotPages } from '.';

afterEach(cleanup);
const NOW = new Date(2026, 5, 10, 12).getTime();

it('shows a line for each job, and its pages in order once pressed', () => {
  const pages = [
    { url: 'https://shop.example/inbox', ms: 3000 },
    { url: 'https://shop.example/people/7', ms: 9000 },
  ];
  const trail = { id: 'job', title: 'Answer the sellers', app: 'Stockroom', at: NOW, pages };
  render(<BotPages trails={[trail]} now={NOW} />);
  expect(screen.getByText('Today: 2 pages · 12s')).toBeVisible();
  expect(screen.getByText('Stockroom · 2 pages · 12s')).toBeVisible();
  const row = screen.getByRole('button', { name: /Answer the sellers/ });
  expect(row).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryAllByRole('listitem')).toHaveLength(1);
  fireEvent.click(row);
  expect(row).toHaveAttribute('aria-expanded', 'true');
  const [, ...shown] = screen.getAllByRole('listitem');
  expect(shown.map(({ textContent }) => textContent)).toEqual([
    'shop.example/inbox3s',
    'shop.example/people/79s',
  ]);
});

it('says so when no job opened a page', () => {
  render(<BotPages trails={[]} now={NOW} />);
  expect(screen.getByText('Nothing yet')).toBeVisible();
});
