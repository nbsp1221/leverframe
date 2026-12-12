import type { ReviewExecutionEvent } from '@repo/contracts';
import { describe, expect, it } from 'vitest';
import { linkReviewChecks } from '../../../src/review/evidence.js';
import { prepareReviewPublication } from '../../../src/review/publication.js';
import {
  type ReviewResult,
  findingFingerprint,
  removePreviouslyReportedFindings,
  renderReview,
  reviewConclusion,
} from '../../../src/review/result.js';

const finding: ReviewResult['findings'][number] = {
  file: 'shipping.py',
  line: 2,
  title: 'Order at threshold incurs shipping',
  confidence: 'high',
  severity: 'medium',
  explanation: 'The new comparison excludes the exact threshold.',
  suggested_action: 'Use an inclusive threshold.',
  evidence: 'The same order now costs more.',
  check_ids: ['C1', 'C2'],
  code_path: null,
};

const result: ReviewResult = {
  findings: [finding],
  summary: 'One regression reproduced.',
  coverage: {
    complete: true,
    changed_files: ['shipping.py'],
    reviewed_files: ['shipping.py'],
    omitted_files: [],
  },
  tests_run: [
    { id: 'C1', revision: 'before', command: 'probe', status: 'passed', evidence: 'Fee was zero.' },
    { id: 'C2', revision: 'after', command: 'probe', status: 'failed', evidence: 'Fee was eight.' },
    {
      id: 'C3',
      revision: 'other',
      command: 'lint',
      status: 'failed',
      evidence: 'Unrelated lint error.',
    },
  ],
  limitations: [],
};

function run(id: string, exit: number, sequence: number, attempt = 2): ReviewExecutionEvent[] {
  const event = {
    schema_version: 1 as const,
    sequence,
    attempt,
    observed_at: '2026-01-01T00:00:00Z',
    item_id: `cmd_${sequence}`,
    command: `/bin/bash -lc "probe # lf-check:${id}"`,
    duration_ms: null,
    output_truncated: false,
    message: null,
    notice_code: null,
  };
  return [
    { ...event, type: 'command_started', status: 'in_progress', exit_code: null, output: null },
    {
      ...event,
      type: 'command_completed',
      sequence: sequence + 1,
      command: null,
      status: exit === 0 ? 'completed' : 'failed',
      exit_code: exit,
      output: 'private trace',
    },
  ];
}

const events = [...run('C1', 0, 1), ...run('C2', 1, 3), ...run('C3', 1, 5)];

describe('finding evidence', () => {
  it('uses host observations and shows only the cited checks inline and in the fallback', () => {
    const linked = linkReviewChecks(result, events, 2);
    expect(linked.tests_run[1]?.execution).toEqual({ attempt: 2, sequence: 4, exit_code: 1 });
    const inline = prepareReviewPublication(linked, new Map([['shipping.py', new Set([2])]]), 1);
    for (const body of [
      inline.inlineComments[0]!.body,
      renderReview(linked).split('### Checks')[0]!,
    ]) {
      expect(body).toContain('Before · passed');
      expect(body).toContain('Fee was eight.');
      expect(body).toContain('After · failed');
      expect(body).not.toContain('Unrelated lint');
      expect(body).not.toContain('private trace');
    }
    const updated = { ...finding, check_ids: ['C2'], evidence: 'A different probe.' };
    expect(findingFingerprint(updated)).toBe(findingFingerprint(finding));
    expect(
      removePreviouslyReportedFindings(
        { ...result, findings: [updated] },
        linked,
        new Set(['shipping.py']),
      ).findings,
    ).toEqual([]);
  });

  it.each([
    { name: 'wrong attempt', trace: run('C2', 1, 7, 1) },
    { name: 'exit mismatch', trace: run('C2', 0, 7) },
    { name: 'truncated run', trace: run('C2', 1, 7).slice(0, 1) },
    { name: 'ambiguous retry', trace: [...run('C2', 1, 7), ...run('C2', 1, 9)] },
    {
      name: 'marker only in output',
      trace: run('C2', 1, 7).map((event) => ({
        ...event,
        command: 'probe',
        output: '# lf-check:C2',
      })),
    },
  ])('does not claim an execution-only finding for $name', ({ trace }) => {
    const linked = linkReviewChecks(result, [...run('C1', 0, 1), ...run('C3', 1, 5), ...trace], 2);
    expect(linked.findings).toEqual([]);
    expect(linked.tests_run.map((test) => test.id)).toEqual(['C1', 'C3']);
    expect(linked.coverage?.complete).toBe(false);
    expect(reviewConclusion(linked)).toBe('neutral');
    expect(renderReview(linked)).not.toContain(result.summary);
  });

  it('keeps an independent code path and an unaffected finding when the comparison is incomplete', () => {
    const path = 'The comparison is false for 100.';
    const linked = linkReviewChecks(
      {
        ...result,
        findings: [
          { ...finding, code_path: path },
          { ...finding, title: 'Separate issue', check_ids: ['C3'] },
        ],
      },
      [...run('C1', 0, 1), ...run('C3', 1, 3)],
      2,
    );
    expect(linked.findings[0]).toMatchObject({ check_ids: ['C1'], evidence: path });
    expect(linked.findings[1]?.check_ids).toEqual(['C3']);
    expect(renderReview(linked)).not.toContain('After · failed');
  });

  it('rejects duplicate IDs and never trusts model-supplied execution metadata', () => {
    const fake = { ...result.tests_run[0]!, execution: { attempt: 2, sequence: 9, exit_code: 0 } };
    const linked = linkReviewChecks(
      { ...result, tests_run: [...result.tests_run, fake] },
      events,
      2,
    );
    expect(linked.tests_run.map((check) => check.id)).toEqual(['C2', 'C3']);
    const blocked = linkReviewChecks(
      { ...result, tests_run: [{ ...fake, status: 'not_run' }] },
      [],
      2,
    );
    expect(blocked.tests_run[0]?.execution).toBeUndefined();
    expect(blocked.findings).toEqual([]);
  });

  it('distinguishes a conclusive code path from a reproduction', () => {
    const linked = linkReviewChecks(
      {
        ...result,
        findings: [{ ...finding, check_ids: [], code_path: 'Unconditional fee.' }],
        tests_run: [],
      },
      [],
      2,
    );
    expect(linked.coverage?.complete).toBe(true);
    expect(renderReview(linked)).toContain('**Code path:** Unconditional fee.');
  });
});
