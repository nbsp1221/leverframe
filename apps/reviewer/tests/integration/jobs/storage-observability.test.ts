import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { JobDatabase } from '../../../src/jobs/database.js';
import { selectReviewContext } from '../../../src/review/history.js';
import { previousFindings } from '../../../src/review/prompt.js';
import { type ReviewResult, findingFingerprint } from '../../../src/review/result.js';
import { FAILURE_EXCERPT_MAX_BYTES, redactFailureExcerpt } from '../../../src/storage/failure.js';
import { initializeSchema } from '../../../src/storage/migrations/index.js';

const input = {
  action: 'opened',
  deliveryId: 'd1',
  headSha: 'a'.repeat(40),
  installationId: 1,
  policyVersion: 'v1',
  pullRequestNumber: 1,
  repository: 'o/r',
};
const result: ReviewResult = {
  findings: [
    {
      confidence: 'high',
      evidence: 'e',
      explanation: 'x',
      file: 'src/a.ts',
      line: 2,
      severity: 'high',
      suggested_action: 'fix',
      title: 'Bug',
    },
  ],
  limitations: [],
  summary: 's',
  tests_run: [],
};

describe('review observability storage', () => {
  it('refuses to initialize an existing database without a review-only schema', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE review_jobs(id INTEGER); INSERT INTO review_jobs VALUES (7)');
    expect(() => initializeSchema(db)).toThrow(/offline migration/);
    expect(db.prepare('SELECT id FROM review_jobs').all()).toEqual([{ id: 7 }]);
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(0);
    db.close();
  });

  it('keeps the same publication and recurrence history for analytics and incremental reviews', () => {
    const db = new JobDatabase(':memory:');
    const [finding] = result.findings;
    if (!finding) {
      throw new Error('missing fixture');
    }
    const fingerprint = findingFingerprint(finding);
    const clean = { ...result, findings: [] };
    const fixed = { fingerprint, status: 'fixed' as const, evidence: 'boundary restored' };
    const recurred = { fingerprint, status: 'still_present' as const, evidence: 'caller changed' };
    let sequence = 0;

    function claim() {
      const ref = String(++sequence);
      db.enqueuePullRequest({ ...input, deliveryId: ref, headSha: ref.padStart(40, '0') });
      const job = db.claimNextJob();
      if (!job) {
        throw new Error('expected a claimed job');
      }
      return job;
    }

    function finish(artifact: ReviewResult, state: 'DONE' | 'FAILED' = 'DONE', published = false) {
      const { id } = claim();
      db.recordReviewArtifact(id, artifact);
      db.updateJob({ id, state, ...(published ? { publishedReviewId: 87 } : {}) });
      return id;
    }

    finish(result, 'FAILED');
    const first = finish(result, 'DONE', true);
    const resolved = finish({ ...clean, finding_updates: [fixed] });
    for (let index = 0; index < 21; index++) {
      finish(clean);
    }
    finish({ ...clean, finding_updates: [recurred] }, 'FAILED');
    const current = claim();
    const previous = db.findPreviousCompletedReview(current);
    const history = previousFindings(previous?.result);
    expect(history.fixed).toEqual([{ ...finding, fingerprint }]);
    expect(history.context).toEqual([
      {
        fingerprint,
        status: 'fixed',
        file: finding.file,
        line: finding.line,
        title: finding.title,
      },
    ]);
    expect(db.analytics.observationsForPR('o/r', 1)).toMatchObject([
      { first: { id: first }, latest: { id: resolved }, state: 'fixed' },
    ]);
    db.recordReviewArtifact(current.id, { ...clean, finding_updates: [recurred] });
    db.updateJob({ id: current.id, state: 'DONE' });
    expect(db.analytics.observationsForPR('o/r', 1)).toMatchObject([
      { first: { id: first }, latest: { id: current.id }, state: 'still_present' },
    ]);
    expect(db.findPreviousCompletedReview(claim())?.result.finding_updates).toEqual([recurred]);
    db.close();
  });

  it('preserves cancelled execution facts when creating a replacement execution', () => {
    const database = new JobDatabase(':memory:');
    database.enqueuePullRequest(input);
    const job = database.claimNextJob();
    if (job === undefined) {
      throw new Error('expected a claimed job');
    }
    database.recordReviewMetadata({
      baseSha: 'b'.repeat(40),
      jobId: job.id,
      model: 'old-model',
      prompt: 'old prompt',
      pullRequestTitle: 'Old title',
      reasoning: 'low',
      schema: '{}',
    });
    database.updateJob({
      attempt: job.attempt ?? 0,
      checkRunId: 10,
      expectedStates: ['CHECKING_OUT'],
      id: job.id,
      state: 'REVIEWING',
    });
    database.updateJob({
      attempt: job.attempt ?? 0,
      expectedStates: ['REVIEWING'],
      id: job.id,
      state: 'VALIDATING',
    });
    database.recordReviewArtifact(job.id, result);
    database.updateJob({
      attempt: job.attempt ?? 0,
      expectedStates: ['VALIDATING'],
      id: job.id,
      state: 'PUBLISHING',
    });
    expect(
      database.cancelPullRequest({
        action: 'converted_to_draft',
        deliveryId: 'cancelled',
        headSha: input.headSha,
        installationId: input.installationId,
        pullRequestNumber: input.pullRequestNumber,
        repository: input.repository,
      }),
    ).toMatchObject({ jobsCancelled: 1 });
    expect(database.getReviewArtifact(job.id)?.available).toBe(true);

    expect(
      database.enqueuePullRequest({
        ...input,
        action: 'ready_for_review',
        deliveryId: 'revived',
      }),
    ).toMatchObject({ jobCreated: true });
    expect(database.getReviewArtifact(job.id)?.available).toBe(true);
    const cancelled = database.getReviewJob(job.id);
    expect(cancelled).toMatchObject({
      action: 'opened',
      state: 'CANCELLED',
    });
    expect(cancelled?.artifactHash).toBeDefined();
    expect(cancelled?.checkRunId).toBe(10);
    expect(cancelled?.model).toBe('old-model');
    expect(cancelled?.pullRequestTitle).toBe('Old title');

    const replacement = database.claimNextJob();
    if (replacement === undefined) {
      throw new Error('expected a replacement execution');
    }
    expect(replacement.id).toBeGreaterThan(job.id);
    expect(database.getReviewArtifact(replacement.id)).toBeUndefined();
    expect(replacement).toMatchObject({ action: 'ready_for_review', state: 'CHECKING_OUT' });
    expect(replacement.artifactHash).toBeUndefined();
    expect(replacement.checkRunId).toBeUndefined();
    expect(replacement.model).toBeUndefined();
    expect(replacement.pullRequestTitle).toBeUndefined();
    database.close();
  });

  it('detects tampered artifact JSON and validates runtime input before storing', () => {
    const root = mkdtempSync('/tmp/leverframe-artifact-hash-');
    try {
      const path = join(root, 'state.sqlite');
      const database = new JobDatabase(path);
      database.enqueuePullRequest(input);
      const job = database.claimNextJob();
      if (!job) {
        throw new Error('missing job');
      }
      database.updateJob({ id: job.id, state: 'DONE' });
      database.recordReviewArtifact(job.id, result);
      expect(() => database.recordReviewArtifact(job.id, { findings: [] } as never)).toThrow();
      database.close();
      const tamper = new DatabaseSync(path);
      tamper
        .prepare('UPDATE review_artifacts SET result_json=? WHERE job_id=?')
        .run(JSON.stringify({ ...result, summary: 'tampered' }), job.id);
      tamper.close();
      const reopened = new JobDatabase(path);
      expect(reopened.getReviewArtifact(job.id)).toMatchObject({
        available: false,
        unavailableReason: 'CORRUPT_HASH',
      });
      reopened.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('redacts secrets and truncates by UTF-8 bytes', () => {
    const value = `Authorization: Bearer ghp_${'x'.repeat(30)}\n${'가'.repeat(20_000)}`;
    const excerpt = redactFailureExcerpt(value, { TEST_TOKEN: 'not-present' });
    expect(excerpt).not.toContain('ghp_');
    expect(Buffer.byteLength(excerpt)).toBeLessThanOrEqual(FAILURE_EXCERPT_MAX_BYTES);
  });

  it('does not combine an unavailable newest head with older available history', () => {
    const root = mkdtempSync('/tmp/leverframe-history-transition-');
    try {
      const database = new JobDatabase(join(root, 'state.sqlite'));
      database.enqueuePullRequest({ ...input, deliveryId: 'old', headSha: '1'.repeat(40) });
      const old = database.claimNextJob();
      if (!old) {
        throw new Error('missing old job');
      }
      database.recordReviewArtifact(old.id, result);
      database.updateJob({ id: old.id, state: 'DONE' });
      database.enqueuePullRequest({ ...input, deliveryId: 'new', headSha: '2'.repeat(40) });
      const newest = database.claimNextJob();
      if (!newest) {
        throw new Error('missing newest job');
      }
      database.updateJob({ id: newest.id, state: 'DONE' });
      database.enqueuePullRequest({ ...input, deliveryId: 'current', headSha: '3'.repeat(40) });
      const current = database.claimNextJob();
      if (!current) {
        throw new Error('missing current job');
      }
      const previous = database.findPreviousCompletedReview(current);
      expect(previous).toBeUndefined();
      expect(
        selectReviewContext({
          baseSha: '0'.repeat(40),
          ...(previous === undefined ? {} : { previousReview: previous }),
        }).reviewMode,
      ).toBe('full');
      database.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
