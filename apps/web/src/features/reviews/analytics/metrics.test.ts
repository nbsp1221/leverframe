import type { AnalyticsRun, AttemptUsage, ReviewAnalytics } from '@repo/contracts';
import { describe, expect, it } from 'vitest';
import { breakdown, dayAt, period, summarize } from './metrics';

const range = period(new URLSearchParams('days=7'), new Date('2026-12-13T01:00Z'));
const attempt: AttemptUsage = {
  attempt: 1,
  model: 'astra',
  complete: true,
  usage: {
    input_tokens: 90791,
    cached_input_tokens: 78720,
    output_tokens: 1389,
    cache_write_input_tokens: 0,
    reasoning_output_tokens: 9,
  },
};

function run(id: number, changes: Partial<AnalyticsRun> = {}): AnalyticsRun {
  return {
    id,
    repository: 'example/shop',
    pull_request_number: 1,
    pull_request_title: 'Example',
    head_sha: String(id),
    started_at: '2026-12-12T15:00:00.000Z',
    status: 'completed',
    error: null,
    model: 'astra',
    duration_ms: id * 1000,
    complete: true,
    attempts: [attempt],
    published_review_id: id,
    ...changes,
  };
}

function data(...runs: AnalyticsRun[]): ReviewAnalytics {
  return { window: range.window, has_history: true, runs, findings: [] };
}

describe('review dashboard', () => {
  it('uses local midnight and excludes the start of the following day', () => {
    expect(range.window).toEqual({
      from: '2026-12-06T15:00:00.000Z',
      until: '2026-12-13T15:00:00.000Z',
    });
    expect(dayAt(range.window.from, 'KST')).toBe('2026-12-07');
    expect(dayAt(range.window.until, 'KST')).toBe('2026-12-14');
    expect(
      period(new URLSearchParams('days=30&end=2026-12-12&tz=UTC'), new Date('2026-12-13')).window
        .until,
    ).toBe('2026-12-13T00:00:00.000Z');
  });
  it('counts one PR, three jobs and all four attempts, keeping a partial retry', () => {
    const s = summarize(
      data(
        run(3),
        run(2, {
          attempts: [
            { ...attempt, complete: false },
            { ...attempt, attempt: 3 },
          ],
        }),
        run(1),
      ),
      range,
      '',
      '',
    );
    expect(s.reviewed).toHaveLength(1);
    expect(s.runs).toHaveLength(3);
    expect(s.tokens).toMatchObject({
      total: 92180 * 4,
      recorded: 4,
      partial: 1,
      cached: 78720 * 4,
      fresh: 12071 * 4,
      output: 1389 * 4,
    });
    expect(s.median).toBe(2000);
    expect(s.daily.at(-1)?.total).toBe(s.tokens.total);
    expect(s.daily[0]?.total).toBeNull();
  });
  it('keeps missing usage distinct, filters retries by model and uses only the latest matching status', () => {
    const runs = data(
      run(3, { attempts: [{ ...attempt, model: 'old' }, attempt] }),
      run(2, { status: 'timed_out', model: null, attempts: [] }),
      run(1, { repository: 'example/other', status: 'cancelled' }),
    );
    const s = summarize(runs, range, 'example/shop', '');
    expect(s.attention).toEqual([]);
    expect(s.tokens.untracked).toBe(1);
    expect(breakdown(s.runs, true)).toEqual([
      ['old', 92180],
      ['astra', 92180],
    ]);
    expect(summarize(runs, range, '', 'old').tokens.total).toBe(92180);
    const unknown = summarize(runs, range, '', 'unknown');
    expect(unknown.attention).toHaveLength(1);
    expect(unknown.tokens.total).toBeNull();
    expect(unknown.median).toBeNull();
  });
  it('includes older open risks without inflating discoveries or truncating at one page', () => {
    const runs = data(...Array.from({ length: 25 }, (_, i) => run(25 - i)));
    const item = {
      repository: 'example/shop',
      pull_request_number: 1,
      fingerprint: 'old',
      file: 'a',
      line: 1,
      title: 'Issue',
      severity: 'high',
      first: { id: 0, sha: 'old', evidence: 'before' },
      latest: null,
      state: 'pending',
    } as const;
    runs.findings = [
      item,
      { ...item, fingerprint: 'new', first: { ...item.first, id: 1 }, state: 'fixed' },
    ];
    const s = summarize(runs, range, '', '');
    expect(s.tokens.total).toBe(25 * 92180);
    expect(s.findings.map((f) => f.fingerprint)).toEqual(['new']);
    expect(s.attention[0]?.important).toBe(1);
  });
});
