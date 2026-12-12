import { expect, it, vi } from 'vitest';
import type { CredentialStore } from '../../../src/github/credentials.js';
import type { SandboxReviewer } from '../../../src/sandbox/reviewer.js';
import { JobDatabase } from '../../../src/jobs/database.js';
import { ReviewWorker } from '../../../src/jobs/worker.js';

const github = vi.hoisted(() => ({
  startCheckRun: vi.fn(),
  findPublishedReviewId: vi.fn(),
  getPullRequest: vi.fn(),
  findStatusComment: vi.fn(),
  createStatusComment: vi.fn(),
  updateStatusComment: vi.fn(),
  publishReview: vi.fn(),
  completeCheckRun: vi.fn(),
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
    database.enqueuePullRequest(input);
    const { id } = database.claimNextJob()!;
    database.recordReviewArtifact(id, original);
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
    let restored = false;
    const credentials = {
      exists: () => restored || persisted,
      read() {
        if (!restored) {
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
    try {
      worker.start();
      expect(database.getReviewJob(id)).toMatchObject({ state: 'QUEUED', attempt });
      restored = true;
      await vi.waitFor(() => expect(database.getReviewJob(id)?.state).toBe('DONE'), {
        timeout: 3500,
      });
      expect(review).not.toHaveBeenCalled();
      expect(github.findPublishedReviewId).toHaveBeenCalledTimes(persisted ? 0 : 1);
      expect(github.publishReview).toHaveBeenCalledWith(
        expect.objectContaining({ knownReviewId: 34, result: original }),
      );
      expect(database.getReviewJob(id)?.publishedReviewId).toBe(34);
      expect(database.getReviewArtifact(id)?.result).toEqual(original);
    } finally {
      await worker.stop();
      database.close();
    }
  },
);
