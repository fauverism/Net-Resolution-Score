// @vitest-environment jsdom
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from './App.tsx';
import { drillHref } from './router.ts';
import {
  axeViolations,
  drillResponse,
  meta,
  mockApi,
  QUERY,
  requested,
  summary,
} from './test/fixtures.ts';

const go = async (hash: string) => {
  await act(async () => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
};

describe('App', () => {
  it('loads the last 30 days by default', async () => {
    const api = mockApi({ '/api/meta': meta(), '/api/summary': summary() });
    render(<App />);
    expect(
      await screen.findByRole('heading', { name: 'Net Resolution Score' }),
    ).toBeInTheDocument();
    expect(requested(api)).toContain('/api/summary?from=2026-10-16&to=2026-11-14');
    expect(
      screen.getByRole('heading', { level: 1, name: 'Customer outcomes' }),
    ).toBeInTheDocument();
  });

  it('shows the demo banner only for demo data', async () => {
    mockApi({ '/api/meta': meta({ demo: true }), '/api/summary': summary() });
    const { unmount } = render(<App />);
    expect(await screen.findByRole('note')).toHaveTextContent(/^Demo data\./);
    unmount();
    mockApi({ '/api/meta': meta(), '/api/summary': summary() });
    render(<App />);
    await screen.findByRole('heading', { name: 'Net Resolution Score' });
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('says how to get data when there is none', async () => {
    mockApi({ '/api/meta': meta({ earliestDate: null, latestDate: null, businessLines: [] }) });
    render(<App />);
    expect(await screen.findByRole('status')).toHaveTextContent('No data yet. Run npm run seed.');
  });

  it('reports an unreachable API', async () => {
    mockApi({ '/api/meta': { status: 503, body: { error: 'No data yet. Run `npm run seed`.' } } });
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't reach the data: No data yet.",
    );
  });

  it('starts keyboard users at a skip link that moves focus without changing the page', async () => {
    const user = userEvent.setup();
    mockApi({ '/api/meta': meta(), '/api/summary': summary() });
    render(<App />);
    await screen.findByRole('heading', { name: 'Net Resolution Score' });
    await user.tab();
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    expect(skip).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('main')).toHaveFocus();
    expect(window.location.hash).toBe('');
    expect(screen.getByRole('heading', { name: 'Net Resolution Score' })).toBeInTheDocument();
  });

  it('routes to a drill-down and moves focus to the new content', async () => {
    const api = mockApi({
      '/api/meta': meta(),
      '/api/summary': summary(),
      '/api/drill': drillResponse(2, 'Customers who gave up mid-conversation'),
    });
    render(<App />);
    await screen.findByRole('heading', { name: 'Net Resolution Score' });
    await go(drillHref({ ...QUERY, metric: 'abandoned' }));
    expect(
      await screen.findByRole('heading', { name: 'Customers who gave up mid-conversation' }),
    ).toBeInTheDocument();
    expect(requested(api)).toContain('/api/drill?from=2026-10-16&to=2026-11-14&metric=abandoned');
    await waitFor(() => expect(screen.getByRole('main')).toHaveFocus());
  });

  it('follows the business-line filter from the URL', async () => {
    const api = mockApi({
      '/api/meta': meta(),
      '/api/summary': summary({ query: { ...QUERY, line: 'billing' } }),
    });
    window.location.hash = '#/?from=2026-10-16&to=2026-11-14&line=billing';
    render(<App />);
    await screen.findByRole('heading', { name: 'Net Resolution Score' });
    expect(requested(api)).toContain('/api/summary?from=2026-10-16&to=2026-11-14&line=billing');
    expect(screen.getByLabelText('Business line')).toHaveValue('billing');
  });

  it('has no WCAG structure issues on the full page', async () => {
    mockApi({ '/api/meta': meta({ demo: true }), '/api/summary': summary() });
    const { container } = render(<App />);
    await screen.findByRole('heading', { name: 'Net Resolution Score' });
    expect(await axeViolations(container)).toEqual([]);
  });
});
