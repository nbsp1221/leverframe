import type { AnalyticsRun, ObservedFinding } from '@repo/contracts';
import { type ReviewResult, findingFingerprint } from './result.js';

export type ObservationJob = Pick<
  AnalyticsRun,
  'repository' | 'pull_request_number' | 'published_review_id' | 'id' | 'head_sha' | 'started_at'
> & { state: string };

export type PreviousFindings = Pick<ReviewResult, 'findings' | 'finding_updates'>;

export interface PreviousReview {
  headSha: string;
  result: PreviousFindings;
}

// Replay confirmed publications and successful follow-ups in execution order.
// A follow-up with no new findings has no GitHub review ID.
export class FindingHistory {
  readonly #items = new Map<
    string,
    { observation: ObservedFinding; finding: ReviewResult['findings'][number] }
  >();

  observe(job: ObservationJob, result: ReviewResult, until?: string) {
    const { repository, pull_request_number, id, head_sha: sha } = job;

    const key = (fingerprint: string) => `${repository}#${pull_request_number}:${fingerprint}`;

    if (job.state === 'DONE') {
      for (const update of result.finding_updates ?? []) {
        const known = this.#items.get(key(update.fingerprint));
        if (known) {
          known.observation.state = update.status;
          known.observation.latest = { id, sha, evidence: update.evidence };
        }
      }
    }
    if (job.published_review_id === null) {
      return;
    }
    for (const finding of result.findings) {
      const fingerprint = findingFingerprint(finding);
      const known = this.#items.get(key(fingerprint));
      const point = { id, sha, evidence: finding.evidence };
      if (!known && (until === undefined || job.started_at < until)) {
        const { severity, title, file, line } = finding;
        this.#items.set(key(fingerprint), {
          finding,
          observation: {
            repository,
            pull_request_number,
            fingerprint,
            severity,
            title,
            file,
            line,
            first: point,
            latest: null,
            state: 'pending',
          },
        });
      } else if (known && known.observation.first.id !== id && job.state === 'DONE') {
        known.finding = finding;
        known.observation.severity = finding.severity;
        known.observation.state = 'still_present';
        known.observation.latest = point;
      }
    }
  }

  observations() {
    return [...this.#items.values()].map((item) => item.observation);
  }

  previousFindings(): PreviousFindings {
    const findings: ReviewResult['findings'] = [];
    const updates: NonNullable<ReviewResult['finding_updates']> = [];
    for (const { finding, observation } of this.#items.values()) {
      findings.push(finding);
      if (observation.latest && observation.state !== 'pending') {
        updates.push({
          fingerprint: observation.fingerprint,
          status: observation.state,
          evidence: observation.latest.evidence,
        });
      }
    }
    return { findings, finding_updates: updates };
  }
}

export function selectReviewContext(input: {
  baseSha: string;
  forceFull?: boolean;
  previousReview?: PreviousReview;
}) {
  if (!input.previousReview || input.forceFull) {
    return { previousResult: undefined, reviewBaseSha: input.baseSha, reviewMode: 'full' as const };
  }
  return {
    previousResult: input.previousReview.result,
    reviewBaseSha: input.previousReview.headSha,
    reviewMode: 'incremental' as const,
  };
}
