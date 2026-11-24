// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { formatNrs, formatPct } from '../format.ts';
import { drillHref } from '../router.ts';
import { axeViolations, driver, meta, QUERY, summary } from '../test/fixtures.ts';
import { DashboardView, Drivers, Filters, Headline, Tiles } from './Dashboard.tsx';

describe('Headline', () => {
  it('shows the score as a link to every conversation behind it', () => {
    const s = summary();
    render(<Headline s={s} />);
    const score = formatNrs(s.report.overall.nrs);
    const link = screen.getByRole('link', { name: (name) => name.startsWith(`Score ${score}:`) });
    expect(link).toHaveAttribute('href', drillHref(QUERY));
    expect(link).toHaveTextContent(formatNrs(s.report.overall.nrs));
    expect(
      screen.getByRole('heading', { level: 2, name: 'Net Resolution Score' }),
    ).toBeInTheDocument();
  });

  it('explains the number in plain words and shows the change', () => {
    const s = summary();
    render(<Headline s={s} />);
    expect(
      screen.getByText(/the share whose problem was fixed easily minus the share/),
    ).toBeInTheDocument();
    expect(screen.getByText(/from the previous period, which is better/)).toBeInTheDocument();
    expect(screen.getByText('Calibrating')).toBeInTheDocument();
  });

  it('flags a headline built on fewer than 30 conversations', () => {
    const s = summary();
    s.report.overall = { ...s.report.overall, n: 12, warning: 'low confidence' };
    render(<Headline s={s} />);
    expect(screen.getByText(/Low confidence: only 12 conversations/)).toBeInTheDocument();
  });
});

describe('Tiles', () => {
  it('compares AI with people and states the gap in words', () => {
    const s = summary();
    render(<Tiles s={s} />);
    const tile = screen.getByRole('region', { name: 'AI agent vs. people' });
    expect(within(tile).getByRole('link', { name: formatNrs(s.aiVsHuman.ai.nrs) })).toHaveAttribute(
      'href',
      drillHref({ ...QUERY, channel: 'ai_agent' }),
    );
    expect(
      within(tile).getByRole('link', { name: formatNrs(s.aiVsHuman.human.nrs) }),
    ).toHaveAttribute('href', drillHref({ ...QUERY, channel: 'human' }));
    const gap = s.aiVsHuman.gap!;
    expect(
      within(tile).getByRole('link', {
        name: `AI is ${Math.abs(gap).toFixed(1)} pts ${gap < 0 ? 'behind' : 'ahead of'} people`,
      }),
    ).toBeInTheDocument();
    // Once for the eye, once as the screen-reader sentence.
    expect(within(tile).getAllByText(/^Gap: /)).toHaveLength(2);
  });

  it('marks the AI-vs-people tile low confidence when either side has n < 30', () => {
    render(<Tiles s={summary()} />);
    const tile = screen.getByRole('region', { name: 'AI agent vs. people' });
    expect(within(tile).getByText(/Low confidence: only 12 conversations/)).toBeInTheDocument();
  });

  it('says when there is not enough data to compare', () => {
    const s = summary();
    s.aiVsHuman = { ...s.aiVsHuman, gap: null, priorGap: null };
    render(<Tiles s={s} />);
    expect(screen.getByText('Not enough data to compare.')).toBeInTheDocument();
  });

  it('links each rate to its conversations, with counts and the direction a rise means', () => {
    const s = summary();
    render(<Tiles s={s} />);
    const r = s.report.rates;
    const cases = [
      ['Asked for a person', r.escape, 'escape'],
      ["Told it was fixed, but it wasn't", r.falseResolution.overall, 'false_resolution'],
      ['Gave up mid-conversation', r.abandonment.overall, 'abandoned'],
    ] as const;
    for (const [title, rate, metric] of cases) {
      const tile = screen.getByRole('region', { name: title });
      const link = within(tile).getByRole('link', {
        name: `${formatPct(rate.pct)}: see the ${rate.count} conversations`,
      });
      expect(link).toHaveAttribute('href', drillHref({ ...QUERY, metric }));
      expect(
        within(tile).getByText(new RegExp(`^${rate.count} of ${rate.n} `)),
      ).toBeInTheDocument();
    }
    // The escape rate fell (20 of 30 → 4 of 40), which is better for a "bad" rate.
    const escape = screen.getByRole('region', { name: 'Asked for a person' });
    expect(within(escape).getByText(/Down .* which is better/)).toBeInTheDocument();
  });

  it('uses thousands separators in counts', () => {
    const s = summary();
    s.report.rates.abandonment.overall = {
      ...s.report.rates.abandonment.overall,
      count: 1234,
      n: 56789,
    };
    render(<Tiles s={s} />);
    expect(screen.getByText(/^1,234 of 56,789 /)).toBeInTheDocument();
  });
});

describe('Drivers', () => {
  it('shows up to three cards with share, channel mix, quote and AI-suggested owner', () => {
    const s = summary();
    render(<Drivers s={s} />);
    const cards = screen.getAllByRole('listitem').filter((li) => li.classList.contains('driver'));
    expect(cards).toHaveLength(2);
    const first = within(cards[0]!);
    expect(first.getByRole('heading', { name: 'Customers hit problem 1.' })).toBeInTheDocument();
    expect(first.getByRole('link', { name: '12.5% of unhappy customers' })).toHaveAttribute(
      'href',
      drillHref({ ...QUERY, metric: 'driver', driverRun: 7, driverRank: 1 }),
    );
    expect(first.getByText('AI agent')).toBeInTheDocument();
    expect(first.getByText('75.0%')).toBeInTheDocument();
    expect(first.queryByText('AI, then people')).not.toBeInTheDocument(); // zero share is hidden
    expect(first.getByText('“I was charged twice for [NAME]”')).toBeInTheDocument();
    expect(first.getByText('Team 1')).toBeInTheDocument();
    expect(first.getAllByText('AI-suggested')).toHaveLength(2); // owner and first step
  });

  it('never presents a missing suggestion as one', () => {
    render(<Drivers s={summary()} />);
    const second = within(
      screen.getAllByRole('listitem').filter((li) => li.classList.contains('driver'))[1]!,
    );
    expect(second.getByText('No suggestion yet')).toBeInTheDocument();
    expect(second.queryByText('AI-suggested')).not.toBeInTheDocument();
    expect(second.getByText(/Low confidence: only 12 conversations/)).toBeInTheDocument();
  });

  it('says when drivers cover a different period or every business line', () => {
    const s = summary({ query: { ...QUERY, line: 'billing' } });
    s.drivers = {
      ...s.drivers!,
      matchesPeriod: false,
      periodStart: '2026-09-01T00:00:00.000Z',
      periodEnd: '2026-10-01T00:00:00.000Z',
    };
    render(<Drivers s={s} />);
    expect(
      screen.getByText(/From the latest analysis, which covers Sep 1 – Sep 30, 2026\./),
    ).toBeInTheDocument();
    expect(screen.getByText(/Covers all business lines\./)).toBeInTheDocument();
  });

  it('has an empty state that says how to fill it', () => {
    render(<Drivers s={summary({ drivers: null })} />);
    expect(screen.getByText(/No analysis yet/)).toBeInTheDocument();
  });

  it('orders cards by rank', () => {
    const s = summary();
    s.drivers!.top = [driver(1), driver(2), driver(3)];
    render(<Drivers s={s} />);
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Customers hit problem 1.',
      'Customers hit problem 2.',
      'Customers hit problem 3.',
    ]);
  });
});

describe('Filters', () => {
  it('switches period presets through the URL', async () => {
    const user = userEvent.setup();
    render(<Filters meta={meta()} query={QUERY} />);
    const period = screen.getByLabelText('Period');
    expect(period).toHaveValue('30');
    await user.selectOptions(period, 'Last 7 days');
    expect(window.location.hash).toBe('#/?from=2026-11-08&to=2026-11-14');
  });

  it('offers custom dates, bounded by the data, and applies them', async () => {
    const user = userEvent.setup();
    render(<Filters meta={meta()} query={QUERY} />);
    expect(screen.queryByLabelText('From')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Period'), 'Custom dates…');
    const from = screen.getByLabelText('From');
    expect(from).toHaveAttribute('min', '2026-09-16');
    expect(from).toHaveAttribute('max', '2026-11-14');
    await user.clear(from);
    await user.type(from, '2026-10-01');
    await user.click(screen.getByRole('button', { name: 'Apply dates' }));
    expect(window.location.hash).toBe('#/?from=2026-10-01&to=2026-11-14');
  });

  it('opens in custom mode for a non-preset range, and ignores a reversed one', async () => {
    const user = userEvent.setup();
    render(<Filters meta={meta()} query={{ from: '2026-10-01', to: '2026-10-10' }} />);
    expect(screen.getByLabelText('Period')).toHaveValue('custom');
    const from = screen.getByLabelText('From');
    await user.clear(from);
    await user.type(from, '2026-10-20');
    await user.click(screen.getByRole('button', { name: 'Apply dates' }));
    expect(window.location.hash).toBe('');
  });

  it('filters by business line in plain names, keeping the period', async () => {
    const user = userEvent.setup();
    render(<Filters meta={meta()} query={QUERY} />);
    const line = screen.getByLabelText('Business line');
    expect(
      within(line)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['All business lines', 'Account changes', 'Billing', 'Tech support']);
    await user.selectOptions(line, 'Tech support');
    expect(window.location.hash).toBe('#/?from=2026-10-16&to=2026-11-14&line=tech_support');
    await user.selectOptions(line, 'All business lines');
    expect(window.location.hash).toBe('#/?from=2026-10-16&to=2026-11-14');
  });
});

describe('DashboardView', () => {
  it('lays out headline, tiles, drivers and trend in order, with one h2 per section', () => {
    render(<DashboardView meta={meta()} s={summary()} />);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Net Resolution Score',
      'What to fix next',
      'Score over time, by who handled it',
    ]);
    expect(
      screen.getByText(/Showing Oct 16 – Nov 14, 2026, all business lines/),
    ).toBeInTheDocument();
  });

  it('every figure is a link (keyboard reachable) and the page has no WCAG structure issues', async () => {
    const { container } = render(<DashboardView meta={meta()} s={summary()} />);
    const links = screen.getAllByRole('link');
    expect(links.length).toBeGreaterThanOrEqual(9);
    for (const a of links) expect(a.getAttribute('href')).toMatch(/^#\/drill\?/);
    expect(await axeViolations(container)).toEqual([]);
  });
});
