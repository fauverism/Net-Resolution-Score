// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { summary } from '../test/fixtures.ts';
import { AiSuggested, CalibrationBadge, Delta, LowConfidence, Status } from './common.tsx';

describe('Delta', () => {
  it('shows direction with an arrow AND a word, not color alone', () => {
    const { container } = render(<Delta value={4.1} higherIsBetter />);
    const visible = container.querySelector('[aria-hidden="true"]')!;
    expect(visible).toHaveTextContent('▲ 4.1 pts · better');
    expect(container.firstChild).toHaveClass('delta--better');
  });

  it('gives screen readers a full sentence', () => {
    render(<Delta value={-2} higherIsBetter />);
    expect(screen.getByText('Down 2.0 pts from the previous period, which is worse.')).toHaveClass(
      'visually-hidden',
    );
  });

  it('knows a rising rate is worse', () => {
    const { container } = render(<Delta value={1.3} higherIsBetter={false} />);
    expect(container.firstChild).toHaveClass('delta--worse');
    expect(container).toHaveTextContent('▲ 1.3 pts · worse');
  });

  it('names what changed when it is not the number above it', () => {
    const { container } = render(<Delta value={8} higherIsBetter label="Gap" />);
    expect(container.querySelector('[aria-hidden="true"]')).toHaveTextContent(
      'Gap: ▲ 8.0 pts · better',
    );
    expect(screen.getByText(/Gap: Up 8.0 pts/)).toBeInTheDocument();
  });

  it('says so when there is nothing to compare with, or no change', () => {
    const { rerender, container } = render(<Delta value={null} higherIsBetter />);
    expect(container).toHaveTextContent('No earlier period to compare');
    rerender(<Delta value={0} higherIsBetter />);
    expect(container).toHaveTextContent('■ 0.0 pts · no change');
  });
});

describe('tags', () => {
  it('flags low confidence with the sample size, singular and plural', () => {
    const { rerender } = render(<LowConfidence n={12} />);
    expect(screen.getByText(/Low confidence: only 12 conversations/)).toBeInTheDocument();
    rerender(<LowConfidence n={1} />);
    expect(screen.getByText(/only 1 conversation$/)).toBeInTheDocument();
  });

  it('labels AI suggestions', () => {
    render(<AiSuggested />);
    expect(screen.getByText('AI-suggested')).toHaveClass('tag--ai');
  });
});

describe('CalibrationBadge', () => {
  it('shows "Calibrating" with the reasons behind a disclosure', () => {
    render(<CalibrationBadge calibration={summary().calibration} />);
    expect(screen.getByText('Calibrating')).toHaveClass('badge--calibrating');
    expect(screen.getByText('Why not decision-ready yet?').tagName).toBe('SUMMARY');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText(/0 real conversations so far/)).toBeInTheDocument();
  });

  it('shows "Decision-ready" with a check mark and no reasons', () => {
    const c = { ...summary().calibration!, status: 'decision_ready' as const, reasons: [] };
    render(<CalibrationBadge calibration={c} />);
    const badge = screen.getByText('Decision-ready');
    expect(badge).toHaveClass('badge--ready');
    expect(badge).toHaveTextContent('✓ Decision-ready');
    expect(screen.queryByText('Why not decision-ready yet?')).not.toBeInTheDocument();
  });

  it('is "Calibrating" when no calibration has run', () => {
    render(<CalibrationBadge calibration={null} />);
    expect(screen.getByText('Calibrating')).toBeInTheDocument();
    expect(screen.getByText(/hasn't been checked yet/)).toBeInTheDocument();
  });
});

describe('Status', () => {
  it('announces politely by default and assertively for errors', () => {
    const { rerender } = render(<Status>Loading…</Status>);
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    rerender(<Status role="alert">Broken</Status>);
    expect(screen.getByRole('alert')).toHaveTextContent('Broken');
  });
});
