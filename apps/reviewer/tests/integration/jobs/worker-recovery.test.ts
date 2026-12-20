import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { CredentialStore } from '../../../src/github/credentials.js';
import type { SandboxReviewer } from '../../../src/sandbox/reviewer.js';
import { JobDatabase } from '../../../src/jobs/database.js';
import { ReviewWorker } from '../../../src/jobs/worker.js';
import { CodexFailure } from '../../../src/review/failure.js';

const github = vi.hoisted(() => ({
  createQueuedCheckRun: vi.fn(),
  getRepositoryTextFile: vi.fn(),
  createRepositoryReadToken: vi.fn(),
  startCheckRun: vi.fn(),
  findPublishedReviewId: vi.fn(),
  getPullRequest: vi.fn(),
  findStatusComment: vi.fn(),
  createStatusComment: vi.fn(),
  updateStatusComment: vi.fn<(input: { body: string }) => void>(),
  publishReview: vi.fn(),
  completeCheckRun: vi.fn<(input: { output: { title: string; summary: string } }) => void>(),
}));
vi.mock('../../../src/github/client.js', () => ({
  GitHubAppClient: vi.fn(function () {
    return github;
  }),
}));

it.each([true, false])(
  'waits for credentials before resuming publication (ID persisted: %s)',
  async (persisted) => {
    vi.clearAllMocks();
    const database = new JobDatabase(':memory:');
    const headSha = 'a'.repeat(40);
    const baseSha = 'b'.repeat(40);
    const original = { summary: 'Original review', findings: [], tests_run: [], limitations: [] };
    const input = {
      repository: 'example/project',
      pullRequestNumber: 1,
      headSha,
      baseSha,
      action: 'opened',
      deliveryId: 'first',
      installationId: 1,
      policyVersion: 'v1',
    };
    database.enqueuePullRequest({ ...input, headSha: 'c'.repeat(40), deliveryId: 'prior' });
    const prior = database.claimNextJob()!;
    database.recordReviewArtifact(prior.id, original);
    database.updateJob({ id: prior.id, state: 'DONE' });
    database.enqueuePullRequest(input);
    const { id } = database.claimNextJob()!;
    // The previous head was not an ancestor, so the sandbox reviewed the full PR.
    database.recordReviewArtifact(id, {
      ...original,
      reviewBoundary: { reviewMode: 'full', reviewBaseSha: baseSha },
    });
    database.updateJob({
      id,
      state: 'PUBLISHING',
      checkRunId: 12,
      ...(persisted ? { publishedReviewId: 34 } : {}),
    });
    database.requeueActiveJobs();
    const attempt = database.getReviewJob(id)?.attempt;
    github.findPublishedReviewId.mockResolvedValue(34);
    github.getPullRequest.mockResolvedValue({ draft: false, headSha, baseSha, state: 'open' });
    github.createStatusComment.mockResolvedValue(51);
    github.publishReview.mockResolvedValue({ reviewId: 34, publishedInlineFingerprints: [] });
    const review = vi.fn();
    let reads = 0;
    const credentials = {
      read() {
        if (++reads <= 2) {
          throw new Error('incomplete registration');
        }
        return {};
      },
    } as unknown as CredentialStore;
    const worker = new ReviewWorker({
      allowedOwnerId: 1,
      credentials,
      database,
      jobsDirectory: 'unused',
      reviewer: { review } as unknown as SandboxReviewer,
    });
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      worker.start();
      expect(database.getReviewJob(id)).toMatchObject({ state: 'QUEUED', attempt });
      await vi.waitFor(() => expect(database.getReviewJob(id)?.state).toBe('DONE'), {
        timeout: 3500,
      });
      expect(review).not.toHaveBeenCalled();
      expect(github.findPublishedReviewId).toHaveBeenCalledTimes(persisted ? 0 : 1);
      expect(github.publishReview).toHaveBeenCalledWith(
        expect.objectContaining({ knownReviewId: 34, result: original }),
      );
      expect(github.completeCheckRun.mock.lastCall?.[0].output.title).toMatch(
        /^Code review completed/,
      );
      expect(github.updateStatusComment.mock.lastCall?.[0].body).toContain(
        `/compare/${baseSha}...${headSha}`,
      );
      expect(warning).toHaveBeenCalledExactlyOnceWith(
        'Review queue paused: GitHub App credentials are missing or unreadable.',
      );
      expect(database.getReviewJob(id)?.publishedReviewId).toBe(34);
      expect(database.getReviewArtifact(id)?.result).toEqual(original);
    } finally {
      warning.mockRestore();
      await worker.stop();
      database.close();
    }
  },
);

const privateFailure = new Error(
  'sbx exec /private/workspace/schema.json\nAuthorization: Bearer fixture',
);
it.each([
  [privateFailure, 'REVIEW_FAILED', 'private Leverframe run'],
  [
    new CodexFailure('CODEX_POLICY_BLOCKED', privateFailure),
    'CODEX_POLICY_BLOCKED',
    'safety policy',
  ],
  [new CodexFailure('CODEX_USAGE_LIMIT', privateFailure), 'CODEX_USAGE_LIMIT', 'usage limit'],
  [
    new CodexFailure('CODEX_AUTHENTICATION', privateFailure),
    'CODEX_AUTHENTICATION',
    'authentication failed',
  ],
  [Object.assign(new Error(privateFailure.message), { timedOut: true }), 'TIMEOUT', 'timed out'],
] as const)(
  'publishes only a safe failure message and stops after one attempt (%s, %s)',
  async (error, code, notice) => {
    vi.clearAllMocks();
    const database = new JobDatabase(':memory:');
    const jobsDirectory = mkdtempSync(join(tmpdir(), 'leverframe-failure-'));
    const headSha = 'a'.repeat(40);
    database.enqueuePullRequest({
      repository: 'example/project',
      pullRequestNumber: 1,
      headSha,
      action: 'opened',
      deliveryId: 'delivery',
      installationId: 1,
      policyVersion: 'v1',
    });
    github.createQueuedCheckRun.mockResolvedValue(12);
    github.createStatusComment.mockResolvedValue(51);
    github.getPullRequest.mockResolvedValue({
      draft: false,
      headSha,
      baseSha: 'b'.repeat(40),
      state: 'open',
    });
    github.createRepositoryReadToken.mockResolvedValue('fixture');
    const review = vi.fn().mockRejectedValue(error);
    const worker = new ReviewWorker({
      allowedOwnerId: 1,
      credentials: { read: () => ({}) } as unknown as CredentialStore,
      database,
      jobsDirectory,
      reviewer: { review } as unknown as SandboxReviewer,
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      worker.start();
      await vi.waitFor(() => expect(github.updateStatusComment).toHaveBeenCalledOnce());
      const latest = database.getLatestJobStatus('example/project', 1)!;
      expect(database.getReviewJob(latest.id)).toMatchObject({
        state: code === 'TIMEOUT' ? 'TIMED_OUT' : 'FAILED',
        errorCode: code,
        attempt: 1,
      });
      if (code === 'REVIEW_FAILED') {
        expect(database.getReviewJob(latest.id)?.errorExcerpt).toContain('schema.json');
        expect(database.getReviewJob(latest.id)?.errorExcerpt).not.toContain('Bearer fixture');
      }
      for (const body of [
        github.completeCheckRun.mock.lastCall?.[0].output.summary,
        github.updateStatusComment.mock.lastCall?.[0].body,
      ]) {
        expect(body).toContain(notice);
        expect(body).not.toMatch(/sbx exec|schema\.json|private\/workspace|Bearer|fixture/);
      }
      expect(review).toHaveBeenCalledOnce();
      expect(github.publishReview).not.toHaveBeenCalled();
      expect(database.hasQueuedJobs()).toBe(false);
    } finally {
      await worker.stop();
      log.mockRestore();
      database.close();
      rmSync(jobsDirectory, { force: true, recursive: true });
    }
  },
);
