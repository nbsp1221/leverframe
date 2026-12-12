'use client';
import type { AnalyticsRun } from '@repo/contracts';
import { Button } from '@repo/ui/components/button';
import { Input } from '@repo/ui/components/input';
import {
  ArrowRightIcon,
  ChevronRightIcon,
  GitPullRequestIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { PageSurface } from '../../../components/page-surface';
import { Link } from '../../../i18n/navigation';
import { Choice, Heading, linkStyle } from './controls';
import {
  type Pull,
  type Summary,
  dayAt,
  displayedModel,
  isActive,
  isFailed,
  isIncomplete,
  number,
  prKey,
  usage,
} from './metrics';
import { resetList, useDashboard } from './query';

export function Status({ run, important = 0 }: { run: AnalyticsRun; important?: number }) {
  const t = useTranslations('analytics');
  const status = isIncomplete(run)
    ? 'incomplete'
    : important > 0 && !isFailed(run) && !isActive(run)
      ? 'important'
      : run.status;
  const warning = status === 'important' || status === 'incomplete';
  const tone = isFailed(run)
    ? 'bg-danger-soft text-danger'
    : warning
      ? 'bg-warning-soft text-warning'
      : status === 'completed'
        ? 'bg-success-soft text-success'
        : 'bg-surface-subtle text-muted-foreground';
  return (
    <span
      className={`inline-flex w-fit items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold ${tone}`}
    >
      {warning && <TriangleAlertIcon className="size-3.5" />}
      {t(status, { n: important })}
    </span>
  );
}

function Records({
  items,
  runs = false,
  zone,
}: {
  items: { latest: AnalyticsRun; runs: AnalyticsRun[]; important: number }[];
  runs?: boolean;
  zone: string;
}) {
  const t = useTranslations('analytics');
  const [, set] = useDashboard();
  const grid =
    'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-4 sm:px-6 md:grid-cols-[minmax(0,1fr)_9rem_6rem_5rem_1rem]';
  return (
    <div className="divide-y border-t">
      <div
        className={
          grid +
          ' hidden bg-surface-subtle py-2.5 text-xs font-medium text-muted-foreground md:grid'
        }
      >
        <span>Pull request</span>
        <span>{t('status')}</span>
        <span>{t(runs ? 'tokens' : 'reviews')}</span>
        <span>{t('recent')}</span>
      </div>
      {items.map(({ latest: run, runs: jobs, important }) => {
        const tokens = usage(run.attempts);
        const date = dayAt(run.started_at, zone).slice(5).replace('-', '.');
        const meta = runs
          ? run.head_sha.slice(0, 7) + ' · ' + displayedModel(run, t('unknownModel'))
          : '';
        const amount = runs ? number(tokens.total) : t('timesN', { n: jobs.length });
        return (
          <button
            type="button"
            key={run.id}
            onClick={() => void set({ panel: prKey(run), run: runs ? String(run.id) : null })}
            className={
              grid +
              ' w-full cursor-pointer py-3.5 text-left text-sm hover:bg-surface-subtle focus-visible:outline-offset-[-3px]'
            }
          >
            <span className="flex min-w-0 items-center gap-3">
              <GitPullRequestIcon className="hidden size-4 shrink-0 text-muted-foreground sm:block" />
              <span className="min-w-0">
                <span className="line-clamp-2 font-semibold wrap-anywhere md:truncate">
                  {run.pull_request_title || prKey(run)}
                </span>
                <span className="mt-1 block truncate text-xs text-muted-foreground">
                  {run.repository} #{run.pull_request_number} {meta}
                </span>
                <span className="mt-1 block text-xs text-muted-foreground md:hidden">
                  {date} · {amount} {runs ? t('tokens') : ''}
                </span>
              </span>
            </span>
            <Status run={run} important={important} />
            <span className="hidden text-xs tabular-nums md:block">{amount}</span>
            <span className="hidden text-xs text-muted-foreground md:block">{date}</span>
            <ChevronRightIcon className="hidden size-4 text-muted-foreground md:block" />
          </button>
        );
      })}
    </div>
  );
}

export function Attention({ summary, zone }: { summary: Summary; zone: string }) {
  const t = useTranslations('analytics');
  const [, set] = useDashboard();
  return (
    <PageSurface className="min-w-0">
      <div className="px-4 py-4 sm:px-6">
        <Heading title={t('attention') + ' · ' + summary.attention.length}>
          <button
            type="button"
            className={linkStyle}
            onClick={() => void set({ ...resetList, view: 'prs', filter: 'attention' })}
          >
            {t('all')}
            <ArrowRightIcon className="size-4" />
          </button>
        </Heading>
      </div>
      {summary.attention.length ? (
        <Records zone={zone} items={summary.attention.slice(0, 5)} />
      ) : (
        <p className="border-t p-10 text-center text-sm text-muted-foreground">{t('clear')}</p>
      )}
    </PageSurface>
  );
}

function matchPr(pr: Pull, filter: string) {
  switch (filter) {
    case 'attention':
      return pr.attention;
    case 'important':
      return pr.important > 0;
    case 'reviewed':
      return pr.runs.some((run) => run.status === 'completed');
    case 'discoveries':
      return pr.discoveries.length > 0;
    case 'fixed':
    case 'still_present':
    case 'pending':
      return pr.discoveries.some((f) => f.state === filter);
    default:
      return true;
  }
}

function matchRun(run: AnalyticsRun, filter: string) {
  if (filter === 'duration') {
    return run.status === 'completed' && run.duration_ms !== null;
  }
  if (filter === 'active') {
    return isActive(run);
  }
  if (filter === 'incomplete') {
    return isIncomplete(run);
  }
  return !filter || run.status === filter;
}

export function History({ summary, zone }: { summary: Summary; zone: string }) {
  const t = useTranslations('analytics');
  const [query, set] = useDashboard();
  const { filter, day, sort, q } = query;
  const runs = query.view === 'runs';
  const filters = runs
    ? [
        'active',
        'completed',
        'failed',
        'timed_out',
        'superseded',
        'cancelled',
        'incomplete',
        'duration',
      ]
    : ['attention', 'important', 'reviewed', 'discoveries', 'fixed', 'still_present', 'pending'];

  const matches = (run: AnalyticsRun) =>
    [prKey(run), run.pull_request_title, run.head_sha]
      .join(' ')
      .toLowerCase()
      .includes(q.trim().toLowerCase());

  const prs = summary.prs.filter((item) => matchPr(item, filter) && item.runs.some(matches));
  const jobs = summary.runs.filter(
    (run) => matches(run) && matchRun(run, filter) && (!day || dayAt(run.started_at, zone) === day),
  );
  if (sort === 'tokens') {
    jobs.sort((a, b) => (usage(b.attempts).total ?? -1) - (usage(a.attempts).total ?? -1));
  }
  const items = runs ? jobs.map((latest) => ({ latest, runs: [latest], important: 0 })) : prs;
  const pages = Math.max(1, Math.ceil(items.length / 20));
  const page = Math.min(Math.max(query.page, 1), pages);
  const n = prs
    .flatMap((pr) => pr.discoveries)
    .filter((f) => filter === 'discoveries' || f.state === filter).length;
  return (
    <PageSurface className="min-w-0">
      <div className="flex flex-wrap items-center gap-3 p-4 sm:p-6">
        <Input
          type="search"
          className="h-10 min-w-0 sm:max-w-xs"
          aria-label={t('search')}
          value={q}
          placeholder={t('search')}
          onChange={(e) => void set({ q: e.target.value, page: null }, { history: 'replace' })}
        />
        <Choice
          label={t('filter')}
          value={filter}
          options={[
            ['', t('all')],
            ...filters.map((key): [string, string] => [
              key,
              t(key === 'important' ? 'importantFilter' : key),
            ]),
          ]}
          onChange={(value) => void set({ filter: value, page: null })}
        />
        {runs && (
          <Choice
            label={t('sort')}
            value={sort}
            options={[
              ['', t('newest')],
              ['tokens', t('highest')],
            ]}
            onChange={(value) => void set({ sort: value, page: null })}
          />
        )}
        {day && (
          <Button variant="outline" onClick={() => void set({ day: null, page: null })}>
            {day} ×
          </Button>
        )}
        <span className="ml-auto text-sm font-medium">
          {runs
            ? t('timesN', { n: jobs.length }) +
              ' · ' +
              number(jobs.length ? summaryUsage(jobs) : null) +
              ' ' +
              t('tokens')
            : t('prCount', { n: prs.length }) + (n ? ' · ' + t('findingCount', { n }) : '')}
        </span>
      </div>
      <Records items={items.slice((page - 1) * 20, page * 20)} runs={runs} zone={zone} />
      {!items.length && <p className="p-8 text-center text-muted-foreground">{t('noResults')}</p>}
      <div className="flex flex-wrap items-center gap-3 border-t p-4 text-sm">
        <Link href="/reviews?view=archive" className={linkStyle + ' mr-auto'}>
          {t('archive')}
        </Link>
        {pages > 1 && (
          <>
            <Button
              variant="outline"
              disabled={page === 1}
              onClick={() => void set({ page: page - 1 }, { scroll: true })}
            >
              {t('prev')}
            </Button>
            {page} / {pages}
            <Button
              variant="outline"
              disabled={page === pages}
              onClick={() => void set({ page: page + 1 }, { scroll: true })}
            >
              {t('next')}
            </Button>
          </>
        )}
      </div>
    </PageSurface>
  );
}

function summaryUsage(jobs: AnalyticsRun[]) {
  return usage(jobs.flatMap((job) => job.attempts)).total;
}
