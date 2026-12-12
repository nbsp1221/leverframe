import type { DatabaseSync } from 'node:sqlite';
import type { AnalyticsRun, AttemptUsage, ReviewAnalytics } from '@repo/contracts';
import { usageSchema } from '@repo/contracts';
import { FindingHistory } from '../review/history.js';
import { reviewCoverage } from '../review/result.js';
import type { ReviewRepository } from './review-repository.js';

type Job = Pick<
  AnalyticsRun,
  | 'id'
  | 'repository'
  | 'pull_request_number'
  | 'pull_request_title'
  | 'head_sha'
  | 'started_at'
  | 'model'
  | 'published_review_id'
  | 'error'
> & {
  state: string;
  review_started_at: string | null;
  review_completed_at: string | null;
  selected: number;
};

function duration(job: Job) {
  if (!job.review_started_at || !job.review_completed_at) {
    return null;
  }
  const ms = Date.parse(job.review_completed_at) - Date.parse(job.review_started_at);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

export class ReviewAnalyticsRepository {
  constructor(
    readonly database: DatabaseSync,
    readonly reviews: ReviewRepository,
  ) {}

  saveAttempt(jobId: number, snapshot: AttemptUsage) {
    this.database
      .prepare(`
      INSERT INTO review_attempt_usage (job_id,attempt,model,complete,usage_json)
      VALUES (?,?,?,?,?)
      ON CONFLICT(job_id,attempt) DO UPDATE SET complete=excluded.complete,usage_json=excluded.usage_json
    `)
      .run(
        jobId,
        snapshot.attempt,
        snapshot.model,
        Number(snapshot.complete),
        snapshot.usage === null ? null : JSON.stringify(snapshot.usage),
      );
  }

  attempts(jobId: number): AttemptUsage[] {
    return this.database
      .prepare('SELECT * FROM review_attempt_usage WHERE job_id=? ORDER BY attempt')
      .all(jobId)
      .map((row) => ({
        attempt: Number(row.attempt),
        model: String(row.model),
        complete: row.complete === 1,
        usage:
          row.usage_json === null ? null : usageSchema.parse(JSON.parse(String(row.usage_json))),
      }));
  }

  observationsForPR(repository: string, number: number) {
    return this.reviews.historyForPR(repository, number).history.observations();
  }

  read(
    window: ReviewAnalytics['window'],
    status: (state: string) => AnalyticsRun['status'],
  ): ReviewAnalytics {
    const until = new Date(window.until).toISOString();
    const jobs = this.database
      .prepare(`
      WITH jobs AS (
        SELECT id,repository,pull_request_number,pull_request_title,head_sha,state,model,
          COALESCE(review_started_at,created_at) started_at,review_started_at,review_completed_at,
          COALESCE(error_excerpt,error_code) error,published_review_id,
          COALESCE(review_started_at,created_at)>=? AND COALESCE(review_started_at,created_at)<? selected
        FROM review_jobs
      )
      SELECT * FROM jobs WHERE selected OR ((state='DONE' OR published_review_id IS NOT NULL) AND (repository,pull_request_number) IN
        (SELECT repository,pull_request_number FROM jobs WHERE selected))
      ORDER BY started_at,id
    `)
      .all(new Date(window.from).toISOString(), until) as Job[];
    const runs: AnalyticsRun[] = [];
    const findings = new FindingHistory();
    for (const job of jobs) {
      const result =
        job.state === 'DONE' || job.published_review_id !== null
          ? this.reviews.getReviewArtifact(job.id)?.result
          : undefined;
      if (result) {
        findings.observe(job, result, until);
      }
      if (!job.selected) {
        continue;
      }
      const {
        id,
        repository,
        pull_request_number,
        pull_request_title,
        head_sha,
        started_at,
        model,
        error,
        published_review_id,
      } = job;
      runs.push({
        id,
        repository,
        pull_request_number,
        pull_request_title,
        head_sha,
        started_at,
        model,
        error,
        published_review_id,
        status: job.state === 'TIMED_OUT' ? 'timed_out' : status(job.state),
        duration_ms: duration(job),
        complete: result ? (reviewCoverage(result)?.complete ?? null) : null,
        attempts: this.attempts(id),
      });
    }
    const selected = new Set(runs.map((run) => run.id));
    return {
      window,
      has_history:
        jobs.length > 0 ||
        Boolean(this.database.prepare('SELECT 1 FROM review_jobs LIMIT 1').get()),
      runs: runs.reverse(),
      findings: findings
        .observations()
        .filter((item) => selected.has(item.first.id) || item.state !== 'fixed'),
    };
  }
}
