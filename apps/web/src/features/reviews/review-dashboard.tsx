import type { ReviewAnalytics, StatusResponse } from '@repo/contracts';
import { Button } from '@repo/ui/components/button';
import { getTranslations } from 'next-intl/server';
import { PageSurface } from '../../components/page-surface';
import type { Period } from './analytics/metrics';
import { Dashboard } from './analytics/dashboard';
import { ReviewPageFrame } from './review-page-frame';

export async function ReviewDashboard({
  range,
  data,
  status,
}: {
  range: Period;
  data: ReviewAnalytics | null;
  status: StatusResponse | null;
}) {
  const t = await getTranslations('analytics');
  const registration = status?.workspace.github_registration;
  const setup = registration && (registration !== 'registered' || data?.has_history === false);
  const issues = (['api', 'database', 'github', 'worker', 'sandbox'] as const).filter((key) =>
    ['degraded', 'unavailable'].includes(status?.[key].status ?? ''),
  );
  return (
    <ReviewPageFrame>
      <Dashboard data={data} range={range}>
        {setup && (
          <PageSurface className="p-6">
            <GitHubSetup registration={registration} />
          </PageSurface>
        )}
        {(!status || issues.length > 0) && (
          <div
            role="alert"
            className="rounded-xl border border-warning/30 bg-warning-soft p-4 text-sm text-warning"
          >
            {t('outage', { names: issues.join(', ') || 'API' })}
          </div>
        )}
      </Dashboard>
    </ReviewPageFrame>
  );
}

async function GitHubSetup({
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
