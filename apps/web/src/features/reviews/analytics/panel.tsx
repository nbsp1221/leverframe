'use client';
import type { AttemptUsage, ObservedFinding } from '@repo/contracts';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@repo/ui/components/sheet';
import { ExternalLinkIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Link } from '../../../i18n/navigation';
import { FindingContext } from '../finding-context';
import { reviewReturnQuery } from '../review-detail-navigation';
import { linkStyle } from './controls';
import {
  type Pull,
  consumption,
  dayAt,
  displayedModel,
  isFailed,
  isIncomplete,
  number,
  usage,
} from './metrics';
import { useDashboard } from './query';
import { Status } from './records';

export function Attempts({ attempts }: { attempts: AttemptUsage[] }) {
  const t = useTranslations('analytics');
  return (
    <div className="space-y-3 text-sm">
      {attempts.length === 0 && <p className="text-muted-foreground">{t('missing')}</p>}
      {attempts.map((item) => {
        const tokens = usage([item]);
        const raw = item.usage;
        const values = {
          input: raw?.input_tokens,
          cached: raw?.cached_input_tokens,
          fresh: raw?.cached_input_tokens === null ? null : tokens.fresh,
          output: raw?.output_tokens,
          reasoning: raw?.reasoning_output_tokens,
          write: raw?.cache_write_input_tokens,
        };
        return (
          <div key={item.attempt} className="space-y-2">
            <p className="font-semibold wrap-anywhere">
              #{item.attempt} · {item.model} · {number(tokens.total)} {t('tokens')}
            </p>
            {!item.complete && (
              <p className="text-xs text-muted-foreground">{t(raw ? 'partial' : 'missing')}</p>
            )}
            {raw && (
              <dl className="grid grid-cols-2 gap-2 text-xs tabular-nums">
                {Object.entries(values).map(([key, value]) => (
                  <div key={key}>
                    <dt className="text-muted-foreground">{t(key)}</dt>
                    <dd className="mt-0.5 font-semibold">{number(value ?? null)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Evidence({ item, href }: { item: ObservedFinding; href: (id: number) => string }) {
  const t = useTranslations('analytics');
  const common = useTranslations('common');
  return (
    <details className="py-4">
      <summary className="cursor-pointer font-semibold">
        <span className="float-right ml-2 text-xs font-medium text-muted-foreground">
          {t(item.state)}
        </span>
        {item.title}
      </summary>
      <p className="mt-3 text-xs text-muted-foreground">
        {common(item.severity)} · {item.file}:{item.line}
      </p>
      {[item.first, item.latest].map(
        (obs, i) =>
          obs && (
            <div key={obs.id} className="my-4 space-y-1">
              <Link href={href(obs.id)} className={linkStyle}>
                {t(i ? 'lastSeen' : 'firstSeen')} · {obs.sha.slice(0, 7)}
              </Link>
              <p className="whitespace-pre-wrap">{obs.evidence}</p>
            </div>
          ),
      )}
      <FindingContext reviewId={item.first.id} fingerprint={item.fingerprint} embedded />
    </details>
  );
}

export function Panel({ pr, zone }: { pr: Pull | undefined; zone: string }) {
  const [query, set] = useDashboard();
  const t = useTranslations('analytics');
  const params = useSearchParams();

  const href = (id: number) => `/reviews/${id}?${reviewReturnQuery(params)}`;

  const run = pr?.runs.find((r) => String(r.id) === query.run);
  const current = run ?? pr?.latest;
  const tokens = consumption(run ? [run] : (pr?.runs ?? []));
  const github = current
    ? `https://github.com/${current.repository}/pull/${current.pull_request_number}`
    : '';
  const findings = pr?.findings.toSorted(
    (a, b) => Number(b.state === query.filter) - Number(a.state === query.filter),
  );
  return (
    <Sheet
      open={Boolean(pr)}
      onOpenChange={(open) => {
        if (!open) {
          void set({ panel: null, run: null }, { history: 'replace' });
        }
      }}
    >
      <SheetContent className="overflow-y-auto p-5 wrap-anywhere data-[side=right]:w-full sm:p-8 data-[side=right]:sm:max-w-xl">
        {pr && current && (
          <>
            <SheetTitle className="border-b pb-5 text-sm">{t(run ? 'runs' : 'prs')}</SheetTitle>
            <div className="flex flex-wrap items-center gap-3">
              <a
                className={linkStyle}
                target="_blank"
                rel="noreferrer"
                href={
                  github +
                  (run?.published_review_id ? '#pullrequestreview-' + run.published_review_id : '')
                }
              >
                {pr.key}
                <ExternalLinkIcon className="size-3.5" />
              </a>
              <Status run={current} important={run ? 0 : pr.important} />
            </div>
            <h2 className="text-xl font-bold">{current.pull_request_title || pr.key}</h2>
            <SheetDescription>
              {dayAt(current.started_at, zone)} · {displayedModel(current, t('unknownModel'))} ·{' '}
              {current.head_sha.slice(0, 7)}
            </SheetDescription>
            {(isFailed(current) || isIncomplete(current)) && (
              <div className="space-y-2 rounded-xl bg-warning-soft p-4 text-warning">
                <p className="whitespace-pre-wrap">
                  {current.error || t(isFailed(current) ? 'failedHelp' : 'incompleteHelp')}
                </p>
                <Link className="font-semibold underline" href={href(current.id)}>
                  {t('logs')} →
                </Link>
              </div>
            )}
            <div className="grid grid-cols-2 gap-4 rounded-xl bg-surface-subtle p-4">
              <div>
                <p className="text-xs text-muted-foreground">{t('processed')}</p>
                <strong className="text-lg">{number(tokens.total)}</strong>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{t('attempts')}</p>
                <strong className="text-lg">
                  {tokens.attempts ? tokens.recorded + ' / ' + tokens.attempts : '—'}
                </strong>
              </div>
              {(tokens.partial > 0 || tokens.untracked > 0) && (
                <p className="col-span-2 text-xs">
                  {t('missingNote', {
                    n: tokens.partial,
                    untracked: tokens.untracked,
                    missing: tokens.attempts - tokens.recorded,
                  })}
                </p>
              )}
            </div>
            {run ? (
              <>
                <Attempts attempts={run.attempts} />
                {!isFailed(run) && !isIncomplete(run) && (
                  <Link href={href(run.id)} className={linkStyle}>
                    {t('logs')} →
                  </Link>
                )}
                <button type="button" className={linkStyle} onClick={() => void set({ run: null })}>
                  ← {t('prs')}
                </button>
              </>
            ) : (
              <>
                <section className="mt-2">
                  <h3 className="border-b pb-3 font-bold">
                    {t('unique')} · {findings?.length}
                  </h3>
                  <div className="divide-y">
                    {findings?.map((item) => (
                      <Evidence key={item.fingerprint} item={item} href={href} />
                    ))}
                  </div>
                </section>
                <section>
                  <h3 className="border-b pb-3 font-bold">
                    {t('runs')} · {pr.runs.length}
                  </h3>
                  <div className="divide-y">
                    {pr.runs.map((job) => (
                      <button
                        key={job.id}
                        type="button"
                        className="flex w-full cursor-pointer flex-wrap items-center gap-3 py-4 text-left hover:underline"
                        onClick={() => void set({ run: String(job.id) })}
                      >
                        <span className="mr-auto">
                          {dayAt(job.started_at, zone)} · {job.head_sha.slice(0, 7)}
                        </span>
                        {number(usage(job.attempts).total)} <Status run={job} />
                      </button>
                    ))}
                  </div>
                </section>
              </>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
