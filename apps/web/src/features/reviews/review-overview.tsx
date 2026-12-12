import type { DependencyStatus, ReviewMetricsResponse, StatusResponse } from '@repo/contracts';
import type { ReactNode } from 'react';
import { Button } from '@repo/ui/components/button';
import { AlertCircleIcon, CheckCircle2Icon } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { ReviewSettingsLink } from '../../components/connection-settings-link';
import { PageHeader } from '../../components/page-header';
import { PageMetric } from '../../components/page-metric';
import { PageSurface } from '../../components/page-surface';
import { Link } from '../../i18n/navigation';
import { formatDuration } from './review-format';
import { ReviewPageFrame } from './review-page-frame';

type DependencyKey = 'api' | 'database' | 'worker' | 'sandbox' | 'github';

export type ReviewOverviewDependency = {
  key: DependencyKey;
  status: DependencyStatus | null;
};

type ReviewOverviewProps = {
  health: DependencyStatus | null;
  registration?: StatusResponse['workspace']['github_registration'] | undefined;
  dependencies: ReviewOverviewDependency[];
  activeJobs: number | null;
  activeSummary?: string | undefined;
  metrics: ReviewMetricsResponse | null;
  needsEvaluation: number | null;
  attentionHref: string;
  nextReviewHref?: string | undefined;
  controls?: ReactNode;
  children: ReactNode;
};

export async function ReviewOverview({
  registration,
  health,
  dependencies,
  activeJobs,
  activeSummary,
  metrics,
  needsEvaluation,
  attentionHref,
  nextReviewHref,
  controls,
  children,
}: ReviewOverviewProps) {
  const t = await getTranslations('reviews');
  const healthStatus = health ?? 'unavailable';
  const firstReview = registration && metrics?.terminal_sample_size === 0 && activeJobs === 0;
  const showSetup = registration === 'missing' || registration === 'incomplete' || firstReview;

  return (
    <ReviewPageFrame className="flex flex-col gap-6 lg:gap-7">
      {controls}

      <PageHeader
        title={t('title')}
        description={showSetup ? t('setupSubtitle') : t('subtitle')}
        actions={<ReviewSettingsLink>{t('settings')}</ReviewSettingsLink>}
      />

      <PageSurface>
        <div className="grid sm:grid-cols-3 xl:grid-cols-[minmax(28rem,1.75fr)_repeat(3,minmax(10rem,0.62fr))]">
          <div className="flex min-h-36 flex-col justify-center border-b border-border/75 px-6 py-6 sm:col-span-3 sm:px-7 xl:col-span-1 xl:border-r xl:border-b-0 xl:px-8">
            {showSetup && registration ? (
              <GitHubSetup registration={registration} />
            ) : (
              <>
                <p className="text-sm font-semibold text-muted-foreground">{t('mostImportant')}</p>
                <p className="mt-2 max-w-3xl text-2xl font-bold tracking-[-0.04em] sm:text-3xl">
                  <AttentionMessage count={needsEvaluation} />
                </p>
                {needsEvaluation !== null && needsEvaluation > 0 ? (
                  <div className="mt-4">
                    <Button
                      nativeButton={false}
                      className="h-10 rounded-xl px-4 text-sm font-semibold text-primary-foreground hover:text-primary-foreground"
                      render={<Link href={nextReviewHref ?? attentionHref} />}
                    >
                      {nextReviewHref ? t('nextReview') : t('showReviewsToCheck')}
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </div>
          <PageMetric
            label={t('active')}
            value={activeJobs === null ? '—' : t('reviewCount', { count: activeJobs })}
            description={activeSummary || t('activeSummary')}
            tone={activeJobs && activeJobs > 0 ? 'info' : 'default'}
          />
          <PageMetric
            label={t('typicalDuration')}
            value={formatDuration(metrics?.median_duration_ms ?? null)}
            description={
              metrics && metrics.duration_sample_size > 0
                ? t('durationMetricDescription', {
                    count: metrics.duration_sample_size,
                    average: formatDuration(metrics.average_duration_ms),
                  })
                : t('metricUnavailable')
            }
          />
          <PageMetric
            label={t('failureRate')}
            value={formatFailureRate(metrics?.failure_rate ?? null)}
            description={
              metrics && metrics.terminal_sample_size > 0
                ? t('failureMetricDescription', { count: metrics.terminal_sample_size })
                : t('metricUnavailable')
            }
            last
          />
        </div>
      </PageSurface>

      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0">{children}</div>
        <aside className="min-w-0" aria-label={t('reviewSidebar')}>
          <SystemStatus health={healthStatus} dependencies={dependencies} />
        </aside>
      </div>
    </ReviewPageFrame>
  );
}

export async function GitHubSetup({
  registration,
}: {
  registration: StatusResponse['workspace']['github_registration'];
}) {
  const t = await getTranslations('reviews');
  return (
    <>
      <h2 className="text-xl font-bold tracking-tight">{t(`setup_${registration}`)}</h2>
      <p className="mt-1.5 max-w-xl text-sm leading-6 text-muted-foreground">
        {t(`setupHelp_${registration}`)}
      </p>
      {registration === 'missing' && (
        <Button
          className="mt-4 self-start rounded-xl"
          nativeButton={false}
          render={<a href="/setup/github" />}
        >
          {t('registerGitHub')}
        </Button>
      )}
    </>
  );
}

function formatFailureRate(value: number | null): string {
  return value === null ? '—' : `${Math.round(value * 100)}%`;
}

async function AttentionMessage({ count }: { count: number | null }) {
  const t = await getTranslations('reviews');
  if (count === null) {
    return t('attentionHeroUnknown');
  }
  if (count === 0) {
    return t('attentionHeroZero');
  }
  return t('attentionHero', { count });
}

async function SystemStatus({
  health,
  dependencies,
}: {
  health: DependencyStatus;
  dependencies: ReviewOverviewDependency[];
}) {
  const t = await getTranslations('reviews');
  const common = await getTranslations('common');
  const healthy = health === 'healthy';
  const Icon = healthy ? CheckCircle2Icon : AlertCircleIcon;
  const tone = healthy
    ? 'bg-success-soft text-success'
    : health === 'degraded' || health === 'unknown'
      ? 'bg-warning-soft text-warning'
      : 'bg-danger-soft text-danger';

  return (
    <PageSurface>
      <div className="flex items-start gap-3 border-b border-border/70 p-5">
        <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${tone}`}>
          <Icon aria-hidden="true" className="size-4.5" />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-bold tracking-[-0.02em]">{t('systemStatus')}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {healthy ? t('systemHealthy') : t('systemNeedsAttention')}
          </p>
        </div>
      </div>
      <div className="divide-y divide-border/70 px-5">
        {dependencies.map((dependency) => (
          <div
            key={dependency.key}
            className="flex min-h-10 items-center justify-between gap-3 py-2.5"
          >
            <span className="text-sm text-muted-foreground">{common(dependency.key)}</span>
            <DependencySignal
              status={dependency.status}
              label={common(dependency.status ?? 'unavailable')}
            />
          </div>
        ))}
      </div>
    </PageSurface>
  );
}

function DependencySignal({ status, label }: { status: DependencyStatus | null; label: string }) {
  const tone =
    status === 'healthy'
      ? 'text-success'
      : status === 'degraded' || status === 'unknown'
        ? 'text-warning'
        : 'text-danger';
  return (
    <span className={`inline-flex items-center gap-2 text-xs font-semibold ${tone}`}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {label}
    </span>
  );
}
