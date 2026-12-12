'use client';

import {
  ArrowRightIcon,
  BoxIcon,
  ChartColumnIcon,
  GitPullRequestIcon,
  LayersIcon,
  TableIcon,
  TimerIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { PageSurface } from '../../../components/page-surface';
import { Heading, Switch, linkStyle } from './controls';
import { type Summary, breakdown, compact, isFailed, isIncomplete, number } from './metrics';
import { resetList, useDashboard } from './query';

const palette = ['#3f5df5', '#009d90', '#e48a27', '#8061e7'];
const segments = { cached: '#a9bfff', fresh: '#3858ec', unknown: '#9773ec', output: '#109887' };
const outcomes = { fixed: '#109887', still_present: '#df871f', pending: '#c6d2e5' };

type Props = { summary: Summary };

function Spark({ data, color }: { data: (number | null)[]; color: string }) {
  const id = useId();
  if (data.filter((item) => item !== null).length < 2) {
    return null;
  }
  return (
    <div
      inert
      className="absolute top-1/2 right-5 hidden -translate-y-1/2 xl:block"
      aria-hidden="true"
    >
      <AreaChart
        accessibilityLayer={false}
        width={76}
        height={42}
        data={data.map((value) => ({ value }))}
        margin={{ top: 3, bottom: 2, left: 1, right: 1 }}
      >
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.22} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <Area
          dataKey="value"
          stroke={color}
          strokeWidth={2}
          fill={`url(#${id})`}
          isAnimationActive={false}
        />
      </AreaChart>
    </div>
  );
}

export function Metrics({ summary: s }: Props) {
  const [, set] = useDashboard();
  const t = useTranslations('analytics');
  const { tokens: u } = s;
  const seconds = s.median === null ? null : Math.round(s.median / 1000);
  const cache =
    u.total !== null && !u.unknown && u.cached + u.fresh > 0
      ? Math.round((100 * u.cached) / (u.cached + u.fresh))
      : null;
  const items = [
    {
      label: t('executions'),
      icon: LayersIcon,
      value: s.runs.length,
      unit: t('times'),
      note: t('exceptions', {
        failed: s.runs.filter(isFailed).length,
        incomplete: s.runs.filter(isIncomplete).length,
      }),
      key: 'reviews',
      view: 'runs',
    },
    {
      label: t('reviewed'),
      icon: GitPullRequestIcon,
      value: s.reviewed.length,
      unit: t('count'),
      note: t('repeat', {
        n: s.reviewed.filter((pr) => pr.runs.filter((r) => r.status === 'completed').length > 1)
          .length,
      }),
      key: 'prs',
      view: 'prs',
    },
    {
      label: t('processed'),
      icon: BoxIcon,
      value: compact(u.total),
      unit: '',
      note: [
        cache === null ? '' : t('cache', { n: cache }),
        u.attempts ? t('coverage', { n: u.recorded, total: u.attempts }) : t('missing'),
      ]
        .filter(Boolean)
        .join(' · '),
      key: 'total',
      view: 'runs',
    },
    {
      label: t('duration'),
      icon: TimerIcon,
      value:
        seconds === null ? (
          '—'
        ) : (
          <>
            {Math.floor(seconds / 60)}
            <small className="px-1 text-base">{t('min')}</small>
            {seconds % 60}
          </>
        ),
      unit: seconds === null ? '' : t('sec'),
      note: t('samples', { n: s.samples }),
      key: 'median',
      view: 'runs',
    },
  ] as const;
  return (
    <PageSurface className="grid grid-cols-2 py-2 lg:grid-cols-4 lg:py-5">
      {items.map(({ label, icon: Icon, value, unit, note, key, view }, i) => (
        <button
          type="button"
          key={key}
          onClick={() =>
            void set({
              ...resetList,
              view,
              filter: key === 'prs' ? 'reviewed' : key === 'median' ? 'duration' : null,
              sort: key === 'total' ? 'tokens' : null,
            })
          }
          className="relative flex min-w-0 cursor-pointer flex-col items-start gap-2 px-4 py-3 text-left even:border-l hover:bg-surface-subtle focus-visible:outline-offset-[-3px] sm:px-6 lg:border-l lg:py-1 lg:first:border-l-0"
        >
          <span className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground sm:text-sm">
            <Icon className="size-4" />
            {label}
          </span>
          <span
            className="text-2xl font-bold tracking-tight tabular-nums sm:text-3xl"
            title={key === 'total' ? number(u.total) : undefined}
          >
            {value}
            <small className="pl-1 text-base">{unit}</small>
          </span>
          <span className="text-xs text-muted-foreground">{note}</span>
          <Spark color={palette[i]!} data={s.daily.map((day) => day[key])} />
        </button>
      ))}
    </PageSurface>
  );
}

export function Trend({ summary: s }: Props) {
  const t = useTranslations('analytics');
  const [, set] = useDashboard();
  const [reviews, setReviews] = useState(s.tokens.total === null);
  const [table, setTable] = useState(false);
  const keys = (Object.keys(segments) as (keyof typeof segments)[]).filter(
    (key) => key !== 'unknown' || s.tokens.unknown,
  );

  const drill = (day: string) =>
    void set({ ...resetList, view: 'runs', day, sort: reviews ? null : 'tokens' });

  const days = s.daily.map((item) =>
    item.total === null
      ? { ...item, cached: null, fresh: null, output: null, unknown: null }
      : item,
  );
  const muted = 'var(--muted-foreground)';
  return (
    <PageSurface className="min-w-0 p-4 sm:px-6 sm:py-5">
      <Heading title={t(reviews ? 'reviewTrend' : 'trend')} hint={t('usageHint')}>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label={t(table ? 'chart' : 'table')}
            className="cursor-pointer p-1 text-muted-foreground"
            onClick={() => setTable(!table)}
          >
            {table ? <ChartColumnIcon className="size-4" /> : <TableIcon className="size-4" />}
          </button>
          <Switch
            choices={[t('tokens'), t('reviews')]}
            selected={t(reviews ? 'reviews' : 'tokens')}
            onChange={(choice) => setReviews(choice === t('reviews'))}
          />
        </div>
      </Heading>
      <div className="my-4 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted-foreground">
        {reviews ? (
          <span>
            {t('executions')} <b className="text-foreground">{s.runs.length}</b>
          </span>
        ) : (
          keys.map((key) => (
            <span key={key} className="flex items-center gap-1.5">
              <i className="size-2.5 rounded-[3px]" style={{ backgroundColor: segments[key] }} />
              {t(key)}{' '}
              <b
                className="text-foreground"
                title={number(s.tokens.total === null ? null : s.tokens[key])}
              >
                {compact(s.tokens.total === null ? null : s.tokens[key])}
              </b>
            </span>
          ))
        )}
      </div>
      {table ? (
        <div className="max-h-56 overflow-auto">
          <table className="w-full text-right text-xs tabular-nums">
            <caption className="sr-only">{t('table')}</caption>
            <thead className="sticky top-0 bg-surface">
              <tr>
                {['date', 'reviews', ...keys, 'tokens'].map((key) => (
                  <th className="px-1 py-2" key={key}>
                    {t(key)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {days.map((day) => (
                <tr className="border-t" key={day.date}>
                  <td>
                    <button type="button" className={linkStyle} onClick={() => drill(day.date)}>
                      {day.label}
                    </button>
                  </td>
                  <td>{day.reviews}</td>
                  {[...keys, 'total' as const].map((key) => (
                    <td key={key} className="p-1">
                      {number(day[key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : !reviews && s.tokens.total === null ? (
        <div className="flex h-56 flex-col items-center justify-center gap-3 text-center text-sm text-muted-foreground">
          <BoxIcon className="size-7" />
          {t('noTokens')}
          <button type="button" className={linkStyle} onClick={() => setReviews(true)}>
            {t('reviewTrend')} →
          </button>
        </div>
      ) : (
        <div className="h-56 w-full min-w-0 text-xs">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <BarChart
              data={days}
              margin={{ top: 10, left: 0, right: 1, bottom: 0 }}
              barCategoryGap="20%"
              onClick={(event) => {
                const item = days[Number(event.activeTooltipIndex)];
                if (item) {
                  drill(item.date);
                }
              }}
              className="cursor-pointer"
            >
              <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 2" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                stroke={muted}
                minTickGap={10}
              />
              <YAxis
                width={50}
                tickLine={false}
                axisLine={false}
                stroke={muted}
                tickFormatter={compact}
                allowDecimals={false}
              />
              <Tooltip
                cursor={{ fill: 'var(--surface-subtle)' }}
                contentStyle={{
                  borderRadius: 12,
                  background: 'var(--surface)',
                  borderColor: 'var(--border)',
                }}
                formatter={(value) => number(Number(value))}
                itemStyle={{ color: 'var(--foreground)' }}
              />
              {reviews ? (
                <Bar
                  dataKey="reviews"
                  name={t('executions')}
                  radius={[4, 4, 0, 0]}
                  fill={palette[0]!}
                  isAnimationActive={false}
                />
              ) : (
                keys.map((key) => (
                  <Bar
                    key={key}
                    dataKey={key}
                    name={t(key)}
                    fill={segments[key]}
                    stackId="tokens"
                    radius={key === 'output' ? [4, 4, 0, 0] : 0}
                    isAnimationActive={false}
                  />
                ))
              )}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      {(s.tokens.partial > 0 ||
        s.tokens.untracked > 0 ||
        s.tokens.attempts > s.tokens.recorded) && (
        <p className="mt-2 text-xs text-muted-foreground">
          {t('missingNote', {
            n: s.tokens.partial,
            untracked: s.tokens.untracked,
            missing: s.tokens.attempts - s.tokens.recorded,
          })}
        </p>
      )}
    </PageSurface>
  );
}

export function FollowUps({ summary: s }: Props) {
  const t = useTranslations('analytics');
  const [, set] = useDashboard();

  const go = (filter: string) => void set({ ...resetList, view: 'prs', filter });

  const rows = (Object.keys(outcomes) as (keyof typeof outcomes)[]).map((key) => ({
    key,
    value: s.findings.filter((item) => item.state === key).length,
    fill: outcomes[key],
  }));
  const count = s.findings.length;
  return (
    <PageSurface className="flex flex-col justify-between gap-4 p-4 sm:px-6 sm:py-5">
      <Heading title={t('outcomes')} hint={t('outcomeHint')}>
        <button type="button" className={linkStyle} onClick={() => go('discoveries')}>
          {t('seePRs')}
          <ArrowRightIcon className="size-4" />
        </button>
      </Heading>
      <div className="flex flex-wrap items-center justify-center gap-4">
        <div className="relative grid size-36 shrink-0 place-items-center min-[1420px]:size-40">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={count ? rows : [{ value: 1, fill: 'var(--border)' }]}
                dataKey="value"
                innerRadius="73%"
                outerRadius="100%"
                stroke="var(--surface)"
                isAnimationActive={false}
              />
            </PieChart>
          </ResponsiveContainer>
          <div className="absolute text-center">
            <b className="block text-3xl">{count}</b>
            <span className="text-xs text-muted-foreground">{t('unique')}</span>
          </div>
        </div>
        <div className="min-w-40 flex-1 divide-y">
          {rows.map((row) => (
            <button
              type="button"
              key={row.key}
              className="flex w-full cursor-pointer items-center gap-2 py-3.5 text-left text-xs hover:underline"
              onClick={() => go(row.key)}
            >
              <i className="size-2.5 rounded-[3px]" style={{ backgroundColor: row.fill }} />
              {t(row.key)}
              <b className="ml-auto text-sm">{row.value}</b>
              <span className="w-9 text-right text-muted-foreground">
                {count ? Math.round((row.value * 100) / count) + '%' : '—'}
              </span>
            </button>
          ))}
        </div>
      </div>
      <button
        type="button"
        className="flex cursor-pointer items-center gap-2 rounded-xl bg-surface-subtle p-3.5 text-left text-xs font-medium hover:underline"
        onClick={() => go('important')}
      >
        <TriangleAlertIcon className="size-4 text-warning" />
        {t('importantPRs')}
        <strong className="ml-auto">{s.prs.filter((pr) => pr.important).length}</strong>
        <ArrowRightIcon className="size-4" />
      </button>
    </PageSurface>
  );
}

export function Distribution({ summary: s }: Props) {
  const t = useTranslations('analytics');
  const [, set] = useDashboard();
  const [model, setModel] = useState(false);
  const list = breakdown(s.runs, model);
  return (
    <PageSurface className="p-4 sm:px-6 sm:py-5">
      <Heading title={t('distribution')}>
        <Switch
          choices={[t('repository'), t('model')]}
          selected={t(model ? 'model' : 'repository')}
          onChange={(key) => setModel(key === t('model'))}
        />
      </Heading>
      <div className="mt-5 max-h-80 space-y-6 overflow-auto">
        {list.length === 0 && (
          <p className="py-8 text-center text-sm text-muted-foreground">{t('missing')}</p>
        )}
        {list.map(([name, total], i) => {
          const pct = s.tokens.total ? (total * 100) / s.tokens.total : 0;
          return (
            <button
              type="button"
              key={name}
              className="w-full cursor-pointer text-sm hover:underline"
              onClick={() =>
                void set({
                  ...resetList,
                  view: 'runs',
                  sort: 'tokens',
                  [model ? 'model' : 'repo']: name,
                })
              }
            >
              <span className="flex gap-3">
                <b className="mr-auto truncate font-medium">{name}</b>
                <b title={number(total)}>{compact(total)}</b>
                <span className="w-10 text-right text-muted-foreground">
                  {pct > 0 && pct < 1 ? '<1' : Math.round(pct)}%
                </span>
              </span>
              <span className="mt-2.5 block h-2 rounded-full bg-surface-subtle">
                <span
                  className="block h-full rounded-full"
                  style={{ width: pct + '%', backgroundColor: palette[i % palette.length] }}
                />
              </span>
            </button>
          );
        })}
      </div>
    </PageSurface>
  );
}
