import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { FindingHistory, type ObservationJob, type PreviousReview } from '../review/history.js';
import { type ReviewResult, reviewResultSchema } from '../review/result.js';
import { transaction } from './connection.js';

export interface ReviewJobReference {
  id: number;
  pullRequestNumber: number;
  repository: string;
}

// The sandbox can fall back to a full review. Keep its effective scope with
// the artifact so a publication retry never has to infer it from later PR state.
const storedReviewSchema = reviewResultSchema.extend({
  reviewBoundary: z
    .object({
      reviewMode: z.enum(['full', 'incremental']),
      reviewBaseSha: z.string().min(1),
    })
    .optional(),
});

export type StoredReviewResult = z.infer<typeof storedReviewSchema>;

export interface ReviewArtifact {
  reviewBoundary?: StoredReviewResult['reviewBoundary'];
  contentHash?: string;
  result?: ReviewResult;
  available: boolean;
  unavailableReason?: string;
}

export interface ReviewListQuery {
  page: number;
  sort?: 'created' | 'completed';
  query?: string;
  statuses?: readonly string[];
}

export class ReviewRepository {
  constructor(private readonly database: DatabaseSync) {}

  historyForPR(repository: string, number: number, beforeId = Number.MAX_SAFE_INTEGER) {
    const jobs = this.database
      .prepare(`
      SELECT id, repository, pull_request_number, head_sha, state, published_review_id,
        COALESCE(review_started_at,created_at) started_at
      FROM review_jobs WHERE repository=? AND pull_request_number=? AND id<?
        AND (state='DONE' OR published_review_id IS NOT NULL)
      ORDER BY started_at,id
    `)
      .all(repository, number, beforeId) as ObservationJob[];
    const history = new FindingHistory();
    let headSha: string | undefined;
    for (const job of jobs) {
      const result = this.getReviewArtifact(job.id)?.result;
      if (job.state === 'DONE') {
        // Never pair a newer head with an older readable result.
        headSha = result ? job.head_sha : undefined;
      }
      if (result) {
        history.observe(job, result);
      }
    }
    return { headSha, history };
  }

  findPreviousCompletedReview(job: ReviewJobReference): PreviousReview | undefined {
    const { headSha, history } = this.historyForPR(job.repository, job.pullRequestNumber, job.id);
    return headSha ? { headSha, result: history.previousFindings() } : undefined;
  }

  listReviewJobs(input: ReviewListQuery): {
    items: Array<Record<string, unknown>>;
    totalItems: number;
  } {
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (input.query !== undefined && input.query.trim() !== '') {
      const query = `%${input.query.trim().toLowerCase()}%`;
      where.push(
        "(lower(repository) LIKE ? OR lower(COALESCE(pull_request_title, '')) LIKE ? OR CAST(pull_request_number AS TEXT) LIKE ?)",
      );
      params.push(query, query, query);
    }
    if (input.statuses !== undefined && input.statuses.length > 0) {
      where.push(`state IN (${input.statuses.map(() => '?').join(',')})`);
      params.push(...input.statuses);
    }
    const predicate = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const count = this.database
      .prepare(`SELECT COUNT(*) AS count FROM review_jobs j ${predicate}`)
      .get(...params) as { count: number };
    const orderBy =
      input.sort === 'completed'
        ? 'j.review_completed_at DESC, j.id DESC'
        : 'j.created_at DESC, j.id DESC';
    const rows = this.database
      .prepare(`
      SELECT j.*, a.availability, a.result_json, a.content_hash,
        (SELECT COUNT(*) FROM json_each(CASE WHEN a.availability='AVAILABLE' AND json_valid(a.result_json) AND sha256(a.result_json)=a.content_hash AND sha256(a.result_json)=j.artifact_hash THEN json_extract(a.result_json,'$.findings') ELSE '[]' END)) AS findings_count
      FROM review_jobs j LEFT JOIN review_artifacts a ON a.job_id=j.id ${predicate}
      ORDER BY ${orderBy} LIMIT 20 OFFSET ?
    `)
      .all(...params, (Math.max(1, input.page) - 1) * 20) as Array<Record<string, unknown>>;
    return { totalItems: Number(count.count), items: rows };
  }

  getReviewJobRow(id: number): Record<string, unknown> | undefined {
    return this.database.prepare('SELECT * FROM review_jobs WHERE id=?').get(id);
  }

  recordReviewMetadata(input: {
    jobId: number;
    baseSha?: string;
    pullRequestTitle?: string;
    model?: string;
    reasoning?: string;
    promptVersion?: string;
    prompt?: string;
    schemaVersion?: string;
    schema?: string;
  }): void {
    const now = new Date().toISOString();
    transaction(this.database, () => {
      this.database
        .prepare(
          `UPDATE review_jobs SET base_sha=COALESCE(?,base_sha), pull_request_title=COALESCE(?,pull_request_title), model=COALESCE(?,model), reasoning=COALESCE(?,reasoning), prompt_version=COALESCE(?,prompt_version), prompt_hash=COALESCE(?,prompt_hash), schema_version=COALESCE(?,schema_version), schema_hash=COALESCE(?,schema_hash) WHERE id=?`,
        )
        .run(
          input.baseSha ?? null,
          input.pullRequestTitle ?? null,
          input.model ?? null,
          input.reasoning ?? null,
          input.promptVersion ?? null,
          input.prompt === undefined ? null : hashContent(input.prompt),
          input.schemaVersion ?? null,
          input.schema === undefined ? null : hashContent(input.schema),
          input.jobId,
        );
      for (const snapshot of [
        { kind: 'prompt', content: input.prompt },
        { kind: 'review_schema', content: input.schema },
      ] as const) {
        if (snapshot.content !== undefined) {
          this.database
            .prepare(
              `INSERT OR IGNORE INTO artifact_snapshots(content_hash,kind,content,byte_size,created_at) VALUES (?,?,?,?,?)`,
            )
            .run(
              hashContent(snapshot.content),
              snapshot.kind,
              snapshot.content,
              Buffer.byteLength(snapshot.content),
              now,
            );
        }
      }
    });
  }

  recordReviewArtifact(jobId: number, result: StoredReviewResult, schemaVersion?: string): string {
    const parsedResult = storedReviewSchema.parse(result);
    const resultJson = JSON.stringify(parsedResult);
    const contentHash = hashContent(resultJson);
    const now = new Date().toISOString();
    transaction(this.database, () => {
      this.database
        .prepare(
          `INSERT INTO review_artifacts(job_id,schema_version,content_hash,result_json,created_at,availability,unavailable_reason) VALUES (?,?,?,?,?,'AVAILABLE',NULL) ON CONFLICT(job_id) DO UPDATE SET schema_version=excluded.schema_version,content_hash=excluded.content_hash,result_json=excluded.result_json,availability='AVAILABLE',unavailable_reason=NULL`,
        )
        .run(jobId, schemaVersion ?? null, contentHash, resultJson, now);
      this.database
        .prepare('UPDATE review_jobs SET artifact_hash=?, updated_at=? WHERE id=?')
        .run(contentHash, now, jobId);
    });
    return contentHash;
  }

  getReviewArtifact(jobId: number): ReviewArtifact | undefined {
    const row = this.database
      .prepare(
        'SELECT artifacts.content_hash,artifacts.result_json,artifacts.availability,artifacts.unavailable_reason,jobs.artifact_hash FROM review_artifacts AS artifacts JOIN review_jobs AS jobs ON jobs.id=artifacts.job_id WHERE artifacts.job_id=?',
      )
      .get(jobId) as Record<string, unknown> | undefined;
    if (row === undefined) {
      return undefined;
    }
    if (row.availability !== 'AVAILABLE' || typeof row.result_json !== 'string') {
      return {
        available: false,
        ...(typeof row.unavailable_reason === 'string'
          ? { unavailableReason: row.unavailable_reason }
          : {}),
      };
    }
    try {
      const actualHash = hashContent(row.result_json);
      if (
        typeof row.content_hash !== 'string' ||
        actualHash !== row.content_hash ||
        typeof row.artifact_hash !== 'string' ||
        actualHash !== row.artifact_hash
      ) {
        return { available: false, unavailableReason: 'CORRUPT_HASH' };
      }
      const { reviewBoundary, ...result } = storedReviewSchema.parse(JSON.parse(row.result_json));
      return {
        available: true,
        ...(reviewBoundary && { reviewBoundary }),
        ...(typeof row.content_hash === 'string' ? { contentHash: row.content_hash } : {}),
        result,
      };
    } catch {
      return { available: false, unavailableReason: 'CORRUPT_JSON' };
    }
  }
}

function hashContent(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}
