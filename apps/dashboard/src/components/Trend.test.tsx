// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { drillHref } from '../router.ts';
import { axeViolations, QUERY, summary } from '../test/fixtures.ts';
import { Trend } from './Trend.tsx';

const points = () => summary().trend;

describe('Trend chart', () => {
  it('is an image with a text alternative that names the latest value per channel', () => {
    render(<Trend points={points()} query={QUERY} />);
    const img = screen.getByRole('img');
    expect(img).toHaveAccessibleName(/^Weekly score by channel from Oct 25 to Nov 15\./);
    expect(img).toHaveAccessibleName(/AI agent −100\.0, People 0\.0, AI, then people —/);
    expect(img).toHaveAccessibleName(/Use "Show as table" for every value\./);
  });

  it('labels each line directly at its end, not with a legend', () => {
    const { container } = render(<Trend points={points()} query={QUERY} />);
    const labels = [...container.querySelectorAll('.series__label')].map((l) => l.textContent);
    expect(labels.sort()).toEqual(['AI agent −100.0', 'People 0.0']); // no hybrid data, no label
    expect(container.querySelector('.legend')).toBeNull();
  });

  it('tells lines apart by pattern and marker shape too, and hollows low-confidence points', () => {
    const { container } = render(<Trend points={points()} query={QUERY} />);
    const dash = (c: string) =>
      container.querySelector(`.series--${c} path`)!.getAttribute('stroke-dasharray');
    expect(dash('ai_agent')).toBeNull(); // solid
    expect(dash('human')).toBe('8 4'); // dashed
    expect(container.querySelectorAll('.series--ai_agent circle.marker')).toHaveLength(3);
    expect(container.querySelectorAll('.series--human rect.marker')).toHaveLength(3);
    // Only one week-channel point has fewer than 30 conversations: people, first week (n = 5).
    expect(container.querySelectorAll('.marker--hollow')).toHaveLength(1);
    expect(screen.getByText(/Hollow points cover fewer than 30 conversations/)).toBeInTheDocument();
  });
});

describe('Trend table view', () => {
  it('toggles with a pressed-state button', async () => {
    const user = userEvent.setup();
    render(<Trend points={points()} query={QUERY} />);
    const button = screen.getByRole('button', { name: 'Show as table' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    await user.click(button);
    expect(screen.getByRole('button', { name: 'Show as chart' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show as chart' }));
    expect(screen.getByRole('img')).toBeInTheDocument();
  });

  it('works from the keyboard', async () => {
    const user = userEvent.setup();
    render(<Trend points={points()} query={QUERY} />);
    await user.tab();
    expect(screen.getByRole('button', { name: 'Show as table' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('gives every value, each linking to its conversations', async () => {
    const user = userEvent.setup();
    render(<Trend points={points()} query={{ ...QUERY, line: 'billing' }} />);
    await user.click(screen.getByRole('button', { name: 'Show as table' }));
    const table = screen.getByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Week', 'AI agent', 'People', 'AI, then people']);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    const first = within(rows[0]!);
    expect(first.getByRole('rowheader')).toHaveTextContent('Oct 25 – Oct 31');
    // The people column: five detractors that week.
    expect(first.getByRole('link', { name: /^−100\.0/ })).toHaveAttribute(
      'href',
      drillHref({ from: '2026-10-25', to: '2026-10-31', line: 'billing', channel: 'human' }),
    );
    expect(first.getByText(/n 5, low confidence/)).toBeInTheDocument();
    expect(first.getAllByRole('cell').at(-1)).toHaveTextContent('—'); // no hybrid data: no link
  });

  it('has no WCAG structure issues in either view', async () => {
    const user = userEvent.setup();
    const { container } = render(<Trend points={points()} query={QUERY} />);
    expect(await axeViolations(container)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Show as table' }));
    expect(await axeViolations(container)).toEqual([]);
  });

  it('has an empty state', () => {
    render(<Trend points={[]} query={QUERY} />);
    expect(screen.getByText('No weekly data yet.')).toBeInTheDocument();
  });
});
