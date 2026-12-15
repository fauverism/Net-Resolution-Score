// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { dashboardHref, drillHref, interactionHref } from '../router.ts';
import { axeViolations, drillResponse, mockApi, QUERY, requested } from '../test/fixtures.ts';
import { DrillPage } from './DrillPage.tsx';

const query = { ...QUERY, metric: 'escape' as const, channel: 'ai_agent' as const };

describe('DrillPage', () => {
  it('asks the API for exactly this drill-down and shows a loading state first', async () => {
    const api = mockApi({
      '/api/drill': drillResponse(3, 'AI conversations where the customer asked for a person'),
    });
    render(<DrillPage query={query} />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading conversations…');
    await screen.findByRole('heading', {
      name: 'AI conversations where the customer asked for a person',
    });
    expect(requested(api)).toEqual([
      '/api/drill?from=2026-10-16&to=2026-11-14&metric=escape&channel=ai_agent',
    ]);
  });

  it('lists conversations in plain words, each linking to its detail and back here', async () => {
    mockApi({ '/api/drill': drillResponse(4) });
    render(<DrillPage query={query} />);
    const table = await screen.findByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual([
      'Date',
      'Conversation',
      'Handled by',
      'Business line',
      'Result',
      'Changed after review',
    ]);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(4);
    expect(within(rows[0]!).getByText('Not scored yet')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('People')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Yes')).toBeInTheDocument(); // reclassified
    expect(within(rows[1]!).getByText('Tech support')).toBeInTheDocument();
    expect(within(rows[3]!).getByText('Let down')).toBeInTheDocument();
    expect(within(rows[2]!).getByRole('link', { name: 'int_00003' })).toHaveAttribute(
      'href',
      interactionHref('int_00003', drillHref(query)),
    );
    expect(screen.getByRole('link', { name: '← Back to the dashboard' })).toHaveAttribute(
      'href',
      dashboardHref(query),
    );
  });

  it('pages through long lists 50 at a time', async () => {
    const user = userEvent.setup();
    mockApi({ '/api/drill': drillResponse(120) });
    render(<DrillPage query={query} />);
    await screen.findByRole('table');
    const pager = screen.getByRole('navigation', { name: 'Pages' });
    expect(within(pager).getByText('Page 1 of 3')).toBeInTheDocument();
    expect(within(pager).getByRole('button', { name: 'Previous' })).toBeDisabled();
    expect(screen.getAllByRole('row')).toHaveLength(51);
    await user.click(within(pager).getByRole('button', { name: 'Next' }));
    await user.click(within(pager).getByRole('button', { name: 'Next' }));
    expect(within(pager).getByText('Page 3 of 3')).toBeInTheDocument();
    expect(within(pager).getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(screen.getAllByRole('row')).toHaveLength(21);
    expect(screen.getByRole('link', { name: 'int_00120' })).toBeInTheDocument();
  });

  it('hides the pager for a short list, and says so when nothing matches', async () => {
    mockApi({ '/api/drill': drillResponse(0) });
    render(<DrillPage query={query} />);
    expect(await screen.findByText('Nothing to show for this selection.')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Pages' })).not.toBeInTheDocument();
    expect(screen.getByText(/^0 conversations,/)).toBeInTheDocument();
  });

  it("shows the server's reason when it fails", async () => {
    mockApi({ '/api/drill': { status: 400, body: { error: 'to must be on or after from' } } });
    render(<DrillPage query={query} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't load these conversations: to must be on or after from",
    );
  });

  it('rejects a response in the wrong shape rather than rendering it', async () => {
    mockApi({ '/api/drill': { title: 'x', total: 'many', items: [] } });
    render(<DrillPage query={query} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('unexpected shape');
  });

  it('has no WCAG structure issues', async () => {
    mockApi({ '/api/drill': drillResponse(60) });
    const { container } = render(<DrillPage query={query} />);
    await screen.findByRole('table');
    expect(await axeViolations(container)).toEqual([]);
  });
});
