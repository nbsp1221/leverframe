import { getTranslations } from 'next-intl/server';
import { PageHeader } from '../../../src/components/page-header';
import { period } from '../../../src/features/reviews/analytics/metrics';
import { ReviewDashboard } from '../../../src/features/reviews/review-dashboard';
import { getAnalytics, getArchive } from '../../../src/features/reviews/review-data';
import { ReviewList } from '../../../src/features/reviews/review-list';
import { ReviewPageFrame } from '../../../src/features/reviews/review-page-frame';

export default async function ReviewsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const requestedScenario = typeof params.fixture === 'string' ? params.fixture : undefined;

  const useFixture = process.env.NODE_ENV === 'development' && requestedScenario !== undefined;
  if (useFixture) {
    const [{ FixturePreview }, { isFixtureControlEnabled }] = await Promise.all([
      import('../../../src/components/fixture-preview'),
      import('../../../src/fixtures'),
    ]);
    if (!FixturePreview || !isFixtureControlEnabled) {
      throw new Error('Development fixture harness unavailable');
    }
    return (
      <FixturePreview
        requestedScenario={requestedScenario}
        searchParams={params}
        allowControls={isFixtureControlEnabled(process.env.NODE_ENV)}
      />
    );
  }

  const search = new URLSearchParams(
    Object.entries(params).flatMap(([key, value]) =>
      typeof value === 'string' ? [[key, value]] : [],
    ),
  );
  if (search.get('view') === 'archive') {
    const result = await getArchive(search);
    const t = await getTranslations('analytics');
    return (
      <ReviewPageFrame className="space-y-5">
        <PageHeader title={t('archive')} description={t('search')} />
        <ReviewList
          response={
            result.kind === 'ok'
              ? result.data
              : { items: [], page: 1, page_size: 20, total_items: 0, total_pages: 0 }
          }
          error={result.kind !== 'ok'}
        />
      </ReviewPageFrame>
    );
  }
  const range = period(search);
  const { data, status } = await getAnalytics(range.window);
  return <ReviewDashboard range={range} data={data} status={status} />;
}
