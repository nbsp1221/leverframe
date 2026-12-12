'use client';
import type { ReviewAnalytics } from '@repo/contracts';
import { BookOpenIcon, BoxIcon, CalendarDaysIcon, RefreshCwIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useMemo } from 'react';
import { PageHeader } from '../../../components/page-header';
import { PageSurface } from '../../../components/page-surface';
import { Link } from '../../../i18n/navigation';
import { Distribution, FollowUps, Metrics, Trend } from './charts';
import { Choice, linkStyle } from './controls';
import { type Period, modelName, summarize } from './metrics';
import { Panel } from './panel';
import { resetList, useDashboard } from './query';
import { Attention, History } from './records';

function options(values: string[], selected: string, all: string): [string, string][] {
  return [
    ['', all],
    ...[...new Set([...values, selected])]
      .filter(Boolean)
      .sort()
      .map((item): [string, string] => [item, item]),
  ];
}

export function Dashboard({
  range,
  data,
  children,
}: {
  range: Period;
  data: ReviewAnalytics | null;
  children: ReactNode;
}) {
  const [query, set] = useDashboard();
  const { view, repo, model } = query;
  const t = useTranslations('analytics');
  const router = useRouter();
  const summary = useMemo(
    () => (data ? summarize(data, range, repo, model) : null),
    [data, range, repo, model],
  );
  const active = summary?.active.length ?? 0;
  useEffect(() => {
    if (!active) {
      return;
    }
    const timer = setInterval(() => {
      if (!document.hidden) {
        router.refresh();
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [active, router]);

  const filter = (values: Record<string, string>) => void set({ ...resetList, ...values });

  const models = options(
    data?.runs.flatMap((r) => [modelName(r), ...r.attempts.map((a) => a.model)]) ?? [],
    model,
    t('allModels'),
  );
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t(view)}
        description={range.dates[0] + ' – ' + range.last + ' · ' + range.zone}
        actions={
          <div className="flex max-w-full flex-wrap items-center gap-2">
            <Choice
              label={t('repository')}
              value={repo}
              options={options(data?.runs.map((r) => r.repository) ?? [], repo, t('allRepos'))}
              icon={<BookOpenIcon />}
              onChange={(repo) => filter({ repo })}
            />
            <Choice
              label={t('model')}
              value={model}
              options={models.map(([key, value]) => [
                key,
                key === 'unknown' ? t('unknownModel') : value,
              ])}
              icon={<BoxIcon />}
              onChange={(model) => filter({ model })}
            />
            <Choice
              label={t('range')}
              value={String(range.dates.length)}
              options={[7, 14, 30].map((n) => [String(n), t('days', { n })])}
              icon={<CalendarDaysIcon />}
              onChange={(days) => filter({ days })}
            />
            <button
              type="button"
              aria-label={t('refresh')}
              className="cursor-pointer rounded-lg p-2 text-muted-foreground hover:bg-surface"
              onClick={() => router.refresh()}
            >
              <RefreshCwIcon className="size-4" />
            </button>
          </div>
        }
      />
      {children}
      {active > 0 && (
        <button
          type="button"
          className={linkStyle}
          onClick={() => void set({ ...resetList, view: 'runs', filter: 'active' })}
        >
          {t('runningN', { n: active })} →
        </button>
      )}
      {!summary ? (
        <PageSurface role="alert" className="p-8 text-center">
          {t('loadError')}{' '}
          <button type="button" className={linkStyle} onClick={() => router.refresh()}>
            {t('refresh')}
          </button>
        </PageSurface>
      ) : (
        <>
          {!summary.runs.length ? (
            <PageSurface className="space-y-4 p-10 text-center">
              <p>{t(data?.has_history ? 'empty' : 'waiting')}</p>
              <Link href="/reviews?view=archive" className={linkStyle + ' mr-4'}>
                {t('archive')}
              </Link>
              <Link href="/reviews" className={linkStyle}>
                {t('reset')}
              </Link>
            </PageSurface>
          ) : view === 'overview' ? (
            <>
              <Metrics summary={summary} />
              <div className="grid gap-5 lg:grid-cols-[minmax(0,1.85fr)_minmax(22rem,1fr)]">
                <Trend
                  key={summary.tokens.total === null ? 'no-usage' : 'usage'}
                  summary={summary}
                />
                <FollowUps summary={summary} />
                <Attention summary={summary} zone={range.zone} />
                <Distribution summary={summary} />
              </div>
            </>
          ) : (
            <History summary={summary} zone={range.zone} />
          )}
          <Panel pr={summary.prs.find((pr) => pr.key === query.panel)} zone={range.zone} />
        </>
      )}
      <footer className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <label className="flex items-center gap-2">
          {t('end')}
          <input
            type="date"
            className="rounded-lg border bg-surface p-2"
            max={range.today}
            value={range.last}
            onChange={(e) => filter({ end: e.target.value })}
          />
        </label>
        <Choice
          label={t('timezone')}
          value={range.zone}
          options={['KST', 'UTC'].map((zone) => [zone, zone])}
          onChange={(tz) => filter({ tz })}
        />
        <Link className="hover:underline" href="/reviews">
          {t('reset')}
        </Link>
        <details className="ml-auto max-w-xl">
          <summary className="cursor-pointer text-right">{t('definitions')}</summary>
          <p className="mt-2 leading-relaxed">
            {t('usageHint')} {t('outcomeHint')} {t('method')}
          </p>
        </details>
      </footer>
    </div>
  );
}
