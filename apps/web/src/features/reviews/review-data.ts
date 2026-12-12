import {
  type ReviewAnalytics,
  type ReviewListResponse,
  type StatusResponse,
  reviewAnalyticsSchema,
  reviewListResponseSchema,
  statusResponseSchema,
} from '@repo/contracts';
import { reviewEvaluationValues, reviewStatusValues } from './review-query';

export type ReviewDataError =
  | { kind: 'missing-config' }
  | { kind: 'config-error' }
  | { kind: 'http-error'; status: number }
  | { kind: 'network-error' }
  | { kind: 'schema-error' };

export type ReviewDataResult<T> = { kind: 'ok'; data: T } | ReviewDataError;

export function toReviewerQuery(search: URLSearchParams): URLSearchParams {
  const query = new URLSearchParams();
  const searchQuery = search.get('query')?.trim();
  if (searchQuery) {
    query.set('query', searchQuery);
  }
  const status = search.get('status');
  if (
    status &&
    reviewStatusValues.includes(status as (typeof reviewStatusValues)[number]) &&
    status !== 'all'
  ) {
    query.set('status', status);
  }
  const evaluation = search.get('evaluation');
  if (
    evaluation &&
    reviewEvaluationValues.includes(evaluation as (typeof reviewEvaluationValues)[number]) &&
    evaluation !== 'all'
  ) {
    query.set('evaluation', evaluation);
  }
  const page = Number(search.get('page'));
  if (Number.isSafeInteger(page) && page > 0) {
    query.set('page', String(page));
  }
  query.set('page_size', '20');
  return query;
}

async function fetchReviews(
  base: URL,
  query: URLSearchParams,
): Promise<ReviewDataResult<ReviewListResponse>> {
  try {
    const url = new URL('api/v1/reviews', base);
    url.search = query.toString();
    const response = await fetch(url, {
      cache: 'no-store',
    });
    if (!response.ok) {
      return { kind: 'http-error', status: response.status };
    }
    const parsed = reviewListResponseSchema.safeParse(await response.json());
    return parsed.success ? { kind: 'ok', data: parsed.data } : { kind: 'schema-error' };
  } catch {
    return { kind: 'network-error' };
  }
}

function reviewerBase(): ReviewDataResult<URL> {
  const configuredBase = process.env.REVIEWER_INTERNAL_URL;
  if (!configuredBase) {
    return { kind: 'missing-config' };
  }
  const base = URL.parse(`${configuredBase.replace(/\/+$/, '')}/`);
  if (!base || !['http:', 'https:'].includes(base.protocol)) {
    return { kind: 'config-error' };
  }
  return { kind: 'ok', data: base };
}

export async function getWorkspace() {
  const reviewer = reviewerBase();
  if (reviewer.kind !== 'ok') {
    return null;
  }
  const status = await fetchStatus(reviewer.data);
  return status.kind === 'ok' ? status.data.workspace : null;
}

async function fetchStatus(base: URL): Promise<ReviewDataResult<StatusResponse>> {
  try {
    const response = await fetch(new URL('api/v1/status', base), { cache: 'no-store' });
    if (!response.ok) {
      return { kind: 'http-error', status: response.status };
    }
    const parsed = statusResponseSchema.safeParse(await response.json());
    return parsed.success ? { kind: 'ok', data: parsed.data } : { kind: 'schema-error' };
  } catch {
    return { kind: 'network-error' };
  }
}

export async function getAnalytics(window: ReviewAnalytics['window']) {
  const reviewer = reviewerBase();
  if (reviewer.kind !== 'ok') {
    return { data: null, status: null };
  }
  const base = reviewer.data;

  async function load() {
    try {
      const url = new URL('api/v1/reviews/analytics', base);
      url.search = new URLSearchParams(window).toString();
      const response = await fetch(url, { cache: 'no-store' });
      if (!response.ok) {
        return null;
      }
      return reviewAnalyticsSchema.parse(await response.json());
    } catch {
      return null;
    }
  }

  const [data, status] = await Promise.all([load(), fetchStatus(base)]);
  return { data, status: status.kind === 'ok' ? status.data : null };
}

export async function getArchive(params: URLSearchParams) {
  const base = reviewerBase();
  return base.kind === 'ok' ? fetchReviews(base.data, toReviewerQuery(params)) : base;
}
