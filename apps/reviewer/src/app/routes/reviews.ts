import type { ZodType } from 'zod';
import { type OpenAPIHono, createRoute } from '@hono/zod-openapi';
import {
  type StatusResponse,
  analyticsQuerySchema,
  contextResponseSchema,
  errorResponseSchema,
  findingParamsSchema,
  reviewAnalyticsSchema,
  reviewDetailSchema,
  reviewIdParamsSchema,
  reviewListQuerySchema,
  reviewListResponseSchema,
  statusResponseSchema,
} from '@repo/contracts';
import type { JobDatabase } from '../../jobs/database.js';
import { findingFingerprint } from '../../review/result.js';
import {
  type Dependency,
  type Observation,
  type ServerHooks,
  apiError,
  detailResponse,
  mapStatus,
  pageSize,
} from '../server-common.js';

const reviewStatusMap: Record<string, string[]> = {
  running: ['CHECKING_OUT', 'SANDBOX_CREATING', 'REVIEWING', 'VALIDATING', 'PUBLISHING'],
  completed: ['DONE'],
  failed: ['FAILED', 'TIMED_OUT'],
  superseded: ['SUPERSEDED'],
  queued: ['QUEUED'],
  cancelled: ['CANCELLED'],
};

function jsonResponse(schema: ZodType, description: string) {
  return {
    description,
    content: { 'application/json': { schema } },
  } as const;
}

const notFoundResponse = jsonResponse(
  errorResponseSchema,
  'The requested review was not found. The response code is NOT_FOUND.',
);
const invalidRequestResponse = jsonResponse(
  errorResponseSchema,
  'The review identifier, fingerprint or query is invalid.',
);
const statusRoute = createRoute({
  method: 'get',
  path: '/api/v1/status',
  operationId: 'getLeverframeStatus',
  tags: ['Service'],
  summary: 'Get Leverframe dependency status',
  description:
    'Returns the last observed API, database, worker, sandbox, and GitHub status without probing external dependencies for every request.',
  responses: {
    200: jsonResponse(statusResponseSchema, 'The current observed service status.'),
  },
});

const listReviewsRoute = createRoute({
  method: 'get',
  path: '/api/v1/reviews',
  operationId: 'listReviews',
  tags: ['Reviews'],
  summary: 'List review runs',
  description: 'Lists durable review runs with status and search filters.',
  request: { query: reviewListQuerySchema },
  responses: {
    200: jsonResponse(reviewListResponseSchema, 'A page of review runs.'),
    422: invalidRequestResponse,
  },
});

const analyticsRoute = createRoute({
  method: 'get',
  path: '/api/v1/reviews/analytics',
  operationId: 'getReviewAnalytics',
  tags: ['Reviews'],
  summary: 'Get review runs, Codex attempts and finding observations',
  description:
    'Select runs by start time in a half-open UTC interval of up to 31 days. Earlier unresolved findings for selected PRs are included. Count discoveries by first job ID. Follow-up evidence can be newer than the window.',
  request: { query: analyticsQuerySchema },
  responses: {
    200: jsonResponse(reviewAnalyticsSchema, 'All runs in the window and related findings.'),
    422: invalidRequestResponse,
  },
});

const getReviewRoute = createRoute({
  method: 'get',
  path: '/api/v1/reviews/{reviewId}',
  operationId: 'getReview',
  tags: ['Reviews'],
  summary: 'Get a review and its artifact',
  description:
    'Returns review metadata, findings, coverage, limitations and verification evidence. It does not expose a full Codex transcript, full command output, or a full diff.',
  request: { params: reviewIdParamsSchema },
  responses: {
    200: jsonResponse(reviewDetailSchema, 'The review and its bounded artifact.'),
    404: notFoundResponse,
    422: invalidRequestResponse,
  },
});

const getFindingContextRoute = createRoute({
  method: 'get',
  path: '/api/v1/reviews/{reviewId}/findings/{fingerprint}/context',
  operationId: 'getFindingContext',
  tags: ['Reviews'],
  summary: 'Get bounded context for a finding',
  description:
    'Returns stored evidence first, or a bounded GitHub comparison snippet when available. The response never contains credentials or an entire diff.',
  request: { params: findingParamsSchema },
  responses: {
    200: jsonResponse(contextResponseSchema, 'Bounded context or an explicit unavailable result.'),
    404: notFoundResponse,
    422: invalidRequestResponse,
  },
});

export function registerReviewRoutes(
  app: OpenAPIHono,
  database: JobDatabase,
  hooks: ServerHooks,
  observations: Record<Dependency, Observation>,
  recordRead: () => void,
  workspace: () => StatusResponse['workspace'],
): void {
  app.openapi(statusRoute, (c) => {
    recordRead();
    const values = Object.values(observations).map((item) => item.status);
    const overall = values.includes('unavailable')
      ? 'unavailable'
      : values.includes('degraded')
        ? 'degraded'
        : values.includes('unknown')
          ? 'unknown'
          : 'healthy';
    const activeStages = database.getActiveJobStages();
    const response = statusResponseSchema.parse({
      overall,
      observed_at: new Date().toISOString(),
      workspace: workspace(),
      ...observations,
      active_jobs: Object.values(activeStages).reduce((sum, count) => sum + count, 0),
      active_stages: activeStages,
    });
    return c.json(response, 200);
  });

  app.openapi(listReviewsRoute, (c) => {
    const query = c.req.valid('query');
    const statusValues =
      c.req.queries('status') ??
      (query.status === undefined
        ? []
        : Array.isArray(query.status)
          ? query.status
          : [query.status]);
    const statuses = statusValues
      .flatMap((entry) => entry.split(','))
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);
    if (statuses.some((value) => reviewStatusMap[value] === undefined)) {
      return apiError(c, 422, 'invalid status filter', 'INVALID_QUERY');
    }
    const result = database.listReviewJobs({
      page: query.page,
      sort: query.sort,
      ...(query.query === undefined ? {} : { query: query.query }),
      ...(statuses.length === 0
        ? {}
        : { statuses: statuses.flatMap((value) => reviewStatusMap[value] ?? []) }),
    });
    const response = reviewListResponseSchema.parse({
      page: query.page,
      page_size: pageSize,
      total_items: result.totalItems,
      total_pages: Math.ceil(result.totalItems / pageSize),
      items: result.items.map((item) => ({
        id: item.id,
        repository: item.repository,
        pull_request_number: item.pullRequestNumber,
        pull_request_title: item.pullRequestTitle ?? null,
        head_sha: item.headSha,
        base_sha: item.baseSha ?? null,
        status: mapStatus(item.state),
        model: item.model ?? null,
        reasoning: item.reasoning ?? null,
        findings_count: item.findingsCount,
        highest_severity: item.highestSeverity ?? null,
        created_at: item.createdAt,
        started_at: item.startedAt ?? null,
        completed_at: item.completedAt ?? null,
        duration_ms: item.durationMs ?? null,
      })),
    });
    recordRead();
    return c.json(response, 200);
  });

  app.openapi(analyticsRoute, (c) => {
    const window = c.req.valid('query');
    const span = Date.parse(window.until) - Date.parse(window.from);
    if (span <= 0 || span > 31 * 86400000) {
      return apiError(c, 422, 'invalid analytics interval', 'INVALID_QUERY');
    }
    const response = reviewAnalyticsSchema.parse(database.analytics.read(window, mapStatus));
    recordRead();
    return c.json(response, 200);
  });

  app.openapi(getReviewRoute, (c) => detailResponse(c, database, c.req.valid('param').reviewId));

  app.openapi(getFindingContextRoute, async (c) => {
    const { reviewId, fingerprint } = c.req.valid('param');
    const job = database.getReviewJob(reviewId);
    if (job === undefined) {
      return apiError(c, 404, 'review not found', 'NOT_FOUND');
    }
    const finding = database
      .getReviewArtifact(reviewId)
      ?.result?.findings.find((item) => findingFingerprint(item) === fingerprint);
    if (finding === undefined) {
      return apiError(c, 404, 'finding not found', 'NOT_FOUND');
    }
    if (finding.evidence.trim() !== '') {
      return c.json(
        contextResponseSchema.parse({
          available: true,
          source: 'stored_evidence',
          file: finding.file,
          line: finding.line,
          content: finding.evidence.slice(0, 16_384),
          start_line: finding.line,
          end_line: finding.line,
          unavailable_reason: null,
        }),
        200,
      );
    }
    if (hooks.getFindingContext !== undefined && job.baseSha !== undefined) {
      try {
        const context = await hooks.getFindingContext({
          repository: job.repository,
          installationId: job.installationId,
          baseSha: job.baseSha,
          headSha: job.headSha,
          file: finding.file,
          line: finding.line,
        });
        if (context !== undefined) {
          return c.json(
            contextResponseSchema.parse({
              available: true,
              source: 'github_comparison',
              file: finding.file,
              line: finding.line,
              content: context.content.slice(0, 16_384),
              start_line: context.startLine,
              end_line: context.endLine,
              unavailable_reason: null,
            }),
            200,
          );
        }
      } catch {
        /* context is best effort and must not hide the finding */
      }
    }
    return c.json(
      contextResponseSchema.parse({
        available: false,
        source: 'unavailable',
        file: finding.file,
        line: finding.line,
        content: null,
        start_line: null,
        end_line: null,
        unavailable_reason: 'GITHUB_CONTEXT_UNAVAILABLE',
      }),
      200,
    );
  });
}
