import {
  buildPeriodReport,
  DrillResponseSchema,
  InteractionDetailSchema,
  MetaResponseSchema,
  nrsByChannel,
  periodFromDates,
  segment,
  SummaryResponseSchema,
  type Category,
  type Channel,
  type Driver,
  type DrillResponse,
  type InteractionDetail,
  type MetaResponse,
  type ReportItem,
  type SummaryResponse,
} from '@nrs/core';
import axe from 'axe-core';
import { vi } from 'vitest';

// ───────────── builders (validated against the real API schemas) ─────────────

let seq = 0;
export function items(n: number, category: Category, over: Partial<ReportItem> = {}): ReportItem[] {
  return Array.from({ length: n }, () => ({
    interactionId: `int_${String(++seq).padStart(5, '0')}`,
    channel: 'ai_agent' as Channel,
    businessLine: 'billing',
    category,
    scoreFailed: false,
    askedForHuman: false,
    abandoned: false,
    claimedResolved: category !== 'detractor',
    falseResolution: false,
    ...over,
  }));
}

export const QUERY = { from: '2026-10-16', to: '2026-11-14' };

export function meta(over: Partial<MetaResponse> = {}): MetaResponse {
  return MetaResponseSchema.parse({
    earliestDate: '2026-09-16',
    latestDate: '2026-11-14',
    businessLines: ['account_changes', 'billing', 'tech_support'],
    model: 'test-model',
    promptVersion: 'scorer.v1',
    demo: false,
    ...over,
  });
}

export function driver(rank: number, over: Partial<Driver> = {}): Driver {
  return {
    label: `Driver ${rank}`,
    volume: 40,
    score: 100,
    meanSeverity: 2.5,
    pctOfDetractors: 12.5,
    severityMix: { unresolvedOrAbandoned: 30, falseResolution: 10, highEffort: 0 },
    channelMix: {
      ai_agent: { n: 30, pct: 75 },
      human: { n: 10, pct: 25 },
      hybrid: { n: 0, pct: 0 },
    },
    businessLines: { billing: 40 },
    representative: { interactionId: 'int_00001', quote: 'I was charged twice for [NAME]' },
    warning: null,
    interactionIds: ['int_00001'],
    rank,
    driver: `Customers hit problem ${rank}.`,
    suggestedFix: { value: `Fix step for problem ${rank}.`, source: 'AI-suggested' },
    suggestedOwner: { value: `Team ${rank}`, source: 'AI-suggested' },
    ...over,
  };
}

/**
 * A realistic summary built with the same core functions the API uses:
 * AI agent 40 conversations (enough), people 12 (low confidence), hybrid none.
 */
export function summary(over: Partial<SummaryResponse> = {}): SummaryResponse {
  const current = [
    ...items(20, 'promoter'),
    ...items(10, 'passive'),
    ...items(4, 'detractor', { askedForHuman: true }),
    ...items(3, 'detractor', { abandoned: true }),
    ...items(3, 'detractor', { claimedResolved: true, falseResolution: true }),
    ...items(8, 'promoter', { channel: 'human' }),
    ...items(2, 'passive', { channel: 'human' }),
    ...items(2, 'detractor', { channel: 'human' }),
  ];
  const prior = [
    ...items(10, 'promoter'),
    ...items(20, 'detractor', { askedForHuman: true }),
    ...items(15, 'promoter', { channel: 'human' }),
    ...items(15, 'passive', { channel: 'human' }),
  ];
  const report = buildPeriodReport({
    period: periodFromDates(QUERY.from, QUERY.to),
    source: { model: 'test-model', promptVersion: 'scorer.v1' },
    current,
    prior,
    counts: { interactions: current.length, scored: current.length, scoreFailed: 0, unscored: 0 },
    surveys: { current: [], prior: [] },
  });
  const ai = report.byChannel.ai_agent;
  const human = report.byChannel.human;
  const week = (start: string, end: string, its: ReportItem[]) => ({
    start,
    end,
    overall: segment(its),
    byChannel: nrsByChannel(its),
  });
  return SummaryResponseSchema.parse({
    query: QUERY,
    report,
    aiVsHuman: {
      ai,
      human,
      gap: Math.round((ai.nrs! - human.nrs!) * 10) / 10,
      priorGap: Math.round((ai.prior! - human.prior!) * 10) / 10,
    },
    calibration: {
      status: 'calibrating',
      reasons: [
        'Checked against 0 real conversations so far; 50 are needed.',
        'Scoring was too generous on 8% of conversations; the limit is 5%.',
      ],
      model: 'test-model',
      promptVersion: 'scorer.v1',
      evalCreatedAt: null,
      categoryAccuracy: null,
      inflationRate: null,
      goldenCases: 0,
      seedCases: 0,
      createdAt: '2026-11-15T00:00:00.000Z',
    },
    drivers: {
      runId: 7,
      periodStart: '2026-10-16T00:00:00.000Z',
      periodEnd: '2026-11-15T00:00:00.000Z',
      matchesPeriod: true,
      top: [
        driver(1),
        driver(2, {
          suggestedOwner: null,
          suggestedFix: null,
          warning: 'low confidence',
          volume: 12,
        }),
      ],
    },
    trend: [
      week('2026-10-25T00:00:00.000Z', '2026-11-01T00:00:00.000Z', [
        ...items(35, 'promoter'),
        ...items(5, 'detractor', { channel: 'human' }),
      ]),
      week('2026-11-01T00:00:00.000Z', '2026-11-08T00:00:00.000Z', [
        ...items(30, 'passive'),
        ...items(31, 'promoter', { channel: 'human' }),
      ]),
      week('2026-11-08T00:00:00.000Z', '2026-11-15T00:00:00.000Z', [
        ...items(40, 'detractor'),
        ...items(32, 'passive', { channel: 'human' }),
      ]),
    ],
    ...over,
  });
}

export function drillResponse(n: number, title = 'All conversations'): DrillResponse {
  return DrillResponseSchema.parse({
    title,
    total: n,
    items: Array.from({ length: n }, (_, i) => ({
      interactionId: `int_${String(i + 1).padStart(5, '0')}`,
      startedAt: '2026-11-10T09:00:00.000Z',
      channel: i % 2 ? 'human' : 'ai_agent',
      businessLine: 'tech_support',
      category: i === 0 ? null : i % 3 === 0 ? 'detractor' : 'promoter',
      reclassified: i === 1,
    })),
  });
}

export function interaction(over: Partial<InteractionDetail> = {}): InteractionDetail {
  return InteractionDetailSchema.parse({
    interactionId: 'int_02850',
    startedAt: '2026-11-11T10:00:00.000Z',
    channel: 'ai_agent',
    businessLine: 'tech_support',
    transcript:
      'Customer: Hi, my speeds are terrible. I am [NAME].\nAgent: I ran a line refresh. Your issue is resolved.\nCustomer: Okay, thank you.',
    score: {
      interactionId: 'int_02850',
      channel: 'ai_agent',
      businessLine: 'tech_support',
      model: 'test-model',
      promptVersion: 'scorer.v1',
      scoredAt: '2026-11-11T10:00:00.000Z',
      attempts: 1,
      status: 'scored',
      output: {
        channel: 'ai_agent',
        customer_goal: 'Internet is much slower than the plan',
        resolved: 'partial',
        effort: 1,
        sentiment_start: -1,
        sentiment_end: 0,
        asked_for_human: false,
        abandoned: false,
        category: 'promoter',
        evidence: 'Okay, thank you.',
      },
      category: 'passive',
      override: { from: 'promoter', to: 'passive', reasons: ['resolved=partial'] },
      flags: ['category_lowered'],
      cacheKey: 'k',
      cached: false,
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
    },
    finalCategory: 'detractor',
    reclassifications: [
      {
        id: 1,
        interactionId: 'int_02850',
        fromCategory: 'passive',
        toCategory: 'detractor',
        reason: 'false_resolution',
        source: 'link',
        createdAt: '2026-11-13T00:00:00.000Z',
        link: {
          otherInteractionId: 'int_02916',
          gapDays: 1.5,
          confidence: 0.95,
          why: 'Same slow-internet problem.',
        },
      },
    ],
    ...over,
  });
}

// ───────────── API and accessibility helpers ─────────────

type Route = unknown | { status: number; body: unknown } | (() => Promise<Response>);

/**
 * Replaces fetch with fixed responses keyed by path ("/api/summary"). Returns the mock so
 * tests can check which URLs were requested. Unknown paths answer 404.
 */
export function mockApi(routes: Record<string, Route>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost');
    const route = routes[url.pathname];
    if (route === undefined)
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    if (typeof route === 'function') return (route as () => Promise<Response>)();
    if (route && typeof route === 'object' && 'status' in route && 'body' in route) {
      const r = route as { status: number; body: unknown };
      return new Response(JSON.stringify(r.body), { status: r.status });
    }
    return new Response(JSON.stringify(route), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Requested URLs, as path + query, in order. */
export function requested(fetchMock: ReturnType<typeof mockApi>): string[] {
  return fetchMock.mock.calls.map(([u]) => {
    const url = new URL(String(u), 'http://localhost');
    return url.pathname + url.search;
  });
}

/**
 * WCAG 2.1 A/AA rules via axe-core. jsdom can't compute colors, so color contrast is
 * checked in the real-browser audit instead; every structural rule runs here.
 */
export async function axeViolations(node: Element): Promise<string[]> {
  const result = await axe.run(node, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    rules: { 'color-contrast': { enabled: false } },
  });
  return result.violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
}
