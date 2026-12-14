import { ReviewDetailPage } from '../../../../src/features/reviews/review-detail';
import { getReviewDetail } from '../../../../src/features/reviews/review-detail-data';
import { ReviewDetailErrorState } from '../../../../src/features/reviews/review-detail-error';
import { reviewReturnQuery } from '../../../../src/features/reviews/review-detail-navigation';
import { ReviewDetailNotFoundState } from '../../../../src/features/reviews/review-detail-not-found';

export default async function ReviewDetailRoute({
  params,
  searchParams,
}: {
  params: Promise<{ reviewId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ reviewId }, query] = await Promise.all([params, searchParams]);
  const returnQuery = reviewReturnQuery(query);
  const numericId = Number(reviewId);
  if (!Number.isSafeInteger(numericId) || numericId <= 0) {
    return <ReviewDetailNotFoundState returnQuery={returnQuery} />;
  }
  const result = await getReviewDetail(reviewId);
  if (result.kind === 'http-error' && result.status === 404) {
    return <ReviewDetailNotFoundState returnQuery={returnQuery} />;
  }
  if (result.kind !== 'ok') {
    return (
      <ReviewDetailErrorState kind={result.kind} reviewId={reviewId} returnQuery={returnQuery} />
    );
  }
  return <ReviewDetailPage detail={result.data} returnQuery={returnQuery} />;
}
