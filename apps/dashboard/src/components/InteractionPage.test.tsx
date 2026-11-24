// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { interactionHref } from '../router.ts';
import { axeViolations, interaction, mockApi, requested } from '../test/fixtures.ts';
import { InteractionPage } from './InteractionPage.tsx';

const back = '#/drill?from=2026-10-16&to=2026-11-14&metric=false_resolution';

describe('InteractionPage', () => {
  it('loads one conversation and links back where the user came from', async () => {
    const api = mockApi({ '/api/interactions/int_02850': interaction() });
    render(<InteractionPage id="int_02850" back={back} />);
    expect(
      await screen.findByRole('heading', { name: 'Conversation int_02850' }),
    ).toBeInTheDocument();
    expect(requested(api)).toEqual(['/api/interactions/int_02850']);
    expect(screen.getByRole('link', { name: '← Back' })).toHaveAttribute('href', back);
  });

  it('shows the final result in plain words', async () => {
    mockApi({ '/api/interactions/int_02850': interaction() });
    render(<InteractionPage id="int_02850" back={back} />);
    await screen.findByRole('heading', { name: 'Conversation int_02850' });
    const facts = within(screen.getByRole('article'))
      .getAllByRole('definition')
      .map((d) => d.textContent);
    expect(facts).toEqual(['2026-11-11', 'AI agent', 'Tech support', 'Let down']);
  });

  it('explains a false resolution, with the return conversation and the reviewer note', async () => {
    mockApi({ '/api/interactions/int_02850': interaction() });
    render(<InteractionPage id="int_02850" back={back} />);
    const why = await screen.findByRole('region', { name: 'Why the result changed after review' });
    expect(why).toHaveTextContent(
      "Counted as “Let down”: the customer came back about the same problem 1.5 days later (int_02916), so it wasn't really fixed.",
    );
    expect(within(why).getByRole('link', { name: 'int_02916' })).toHaveAttribute(
      'href',
      interactionHref('int_02916', interactionHref('int_02850', back)),
    );
    expect(why).toHaveTextContent("Reviewer's note (AI, 95% sure): Same slow-internet problem.");
  });

  it('explains a repeat contact', async () => {
    const detail = interaction();
    detail.reclassifications = [
      {
        ...detail.reclassifications[0]!,
        reason: 'repeat_contact',
        fromCategory: 'promoter',
        toCategory: 'passive',
      },
    ];
    mockApi({ '/api/interactions/int_02850': detail });
    render(<InteractionPage id="int_02850" back={back} />);
    expect(
      await screen.findByRole('region', { name: 'Why the result changed after review' }),
    ).toHaveTextContent(
      /Counted as “Fixed, with effort” at best: this was a repeat contact about a problem first raised in int_02916/,
    );
  });

  it('describes how it was scored without jargon, including a lowered category', async () => {
    mockApi({ '/api/interactions/int_02850': interaction() });
    render(<InteractionPage id="int_02850" back={back} />);
    const scored = await screen.findByRole('region', { name: 'How it was scored' });
    expect(scored).toHaveTextContent('Goal: Internet is much slower than the plan.');
    expect(scored).toHaveTextContent(
      "Fixed: the agent said so, but the customer didn't confirm it.",
    );
    expect(scored).toHaveTextContent('Effort: 1 of 3. Asked for a person: no. Gave up: no.');
    expect(scored).toHaveTextContent(
      'Adjusted from “Fixed easily” to “Fixed, with effort” to match these facts.',
    );
  });

  it('shows the redacted transcript turn by turn, and the score JSON', async () => {
    mockApi({ '/api/interactions/int_02850': interaction() });
    const { container } = render(<InteractionPage id="int_02850" back={back} />);
    const transcript = await screen.findByRole('region', {
      name: 'Transcript (personal details removed)',
    });
    const turns = within(transcript).getAllByRole('listitem');
    expect(turns.map((t) => t.querySelector('.turn__who')!.textContent)).toEqual([
      'Customer',
      'Agent',
      'Customer',
    ]);
    expect(turns[0]).toHaveTextContent('Hi, my speeds are terrible. I am [NAME].');
    expect(screen.getByText('Score details (JSON)').tagName).toBe('SUMMARY');
    const json = container.querySelector('pre.json')!;
    expect(json).toHaveAttribute('tabindex', '0'); // scrollable region is keyboard-reachable
    expect(JSON.parse(json.textContent!)).toMatchObject({ output: { resolved: 'partial' } });
  });

  it('handles a conversation that has not been scored', async () => {
    mockApi({
      '/api/interactions/int_02850': interaction({
        score: null,
        finalCategory: null,
        reclassifications: [],
      }),
    });
    render(<InteractionPage id="int_02850" back={null} />);
    await screen.findByRole('heading', { name: 'Conversation int_02850' });
    expect(screen.getByText('Not scored yet')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'How it was scored' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Why the result changed after review' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '← Back' })).toHaveAttribute('href', '#/');
  });

  it('says so when the conversation is missing', async () => {
    mockApi({
      '/api/interactions/int_99999': {
        status: 404,
        body: { error: 'That conversation was not found.' },
      },
    });
    render(<InteractionPage id="int_99999" back={back} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't load this conversation: That conversation was not found.",
    );
  });

  it('has no WCAG structure issues', async () => {
    mockApi({ '/api/interactions/int_02850': interaction() });
    const { container } = render(<InteractionPage id="int_02850" back={back} />);
    await screen.findByRole('heading', { name: 'Conversation int_02850' });
    expect(await axeViolations(container)).toEqual([]);
  });
});
