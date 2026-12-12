import { describe, expect, it } from 'vitest';
import type { ReviewResult } from '../../../src/review/result.js';
import { FindingHistory, selectReviewContext } from '../../../src/review/history.js';

function resultAt(file: string, line: number, title = 'Incorrect behavior'): ReviewResult {
  return {
    findings: [
      {
        confidence: 'high',
        evidence: 'observable behavior',
        explanation: 'the behavior is incorrect',
        file,
        line,
        severity: 'high',
        suggested_action: 'correct the behavior',
        title,
      },
    ],
    limitations: [],
    summary: 'Review result',
    tests_run: [],
  };
}

describe('previous review history', () => {
  it('keeps the latest observation and distinct titles on the same line', () => {
    const latest = resultAt('src/a.ts', 4);
    const other = resultAt('src/a.ts', 4, 'Second issue');
    const history = new FindingHistory();
    const job = {
      repository: 'o/r',
      pull_request_number: 1,
      published_review_id: 10,
      id: 1,
      head_sha: 'abc',
      started_at: '2026-01-01',
      state: 'DONE',
    };
    history.observe(job, resultAt('src/a.ts', 2));
    history.observe({ ...job, id: 2 }, latest);
    history.observe({ ...job, id: 3 }, other);
    expect(history.previousFindings().findings).toEqual([...latest.findings, ...other.findings]);
  });
  it('tracks escalation and downgrade without losing the original discovery', () => {
    const history = new FindingHistory();
    const job = {
      repository: 'o/r',
      pull_request_number: 1,
      published_review_id: 10,
      id: 1,
      head_sha: 'abc',
      started_at: '2026-01-01',
      state: 'DONE',
    };
    history.observe(job, resultAt('src/a.ts', 2));
    for (const [id, severity] of [
      [2, 'critical'],
      [3, 'low'],
    ] as const) {
      const result = resultAt('src/a.ts', 4);
      result.findings[0]!.severity = severity;
      history.observe({ ...job, id, published_review_id: id + 10 }, result);
      expect(history.observations()).toMatchObject([
        { severity, state: 'still_present', first: { id: 1 }, latest: { id } },
      ]);
    }
  });

  it('uses the latest completed boundary even for an empty review, unless a full run was requested', () => {
    const context = {
      baseSha: 'base',
      previousReview: { headSha: 'head', result: { findings: [] } },
    };
    expect(selectReviewContext({ baseSha: 'base' }).reviewMode).toBe('full');
    expect(selectReviewContext(context)).toMatchObject({
      reviewMode: 'incremental',
      reviewBaseSha: 'head',
    });
    expect(selectReviewContext({ ...context, forceFull: true }).reviewMode).toBe('full');
  });
});
