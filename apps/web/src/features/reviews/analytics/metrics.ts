import type { AnalyticsRun, AttemptUsage, ObservedFinding, ReviewAnalytics } from '@repo/contracts';

const dayMs = 86400000;

export function dayAt(iso: string, zone: string) {
  return new Date(Date.parse(iso) + (zone === 'KST' ? 9 * 3600000 : 0)).toISOString().slice(0, 10);
}

export function period(params: URLSearchParams, now = new Date()) {
  const zone = params.get('tz') === 'UTC' ? 'UTC' : 'KST';
  const today = dayAt(now.toISOString(), zone);
  const days = Number(params.get('days'));
  const count = days === 30 || days === 7 ? days : 14;
  const end = params.get('end') ?? '';
  const valid =
    /^[1-9]\d{3}-\d{2}-\d{2}$/.test(end) &&
    end <= today &&
    Number.isFinite(Date.parse(end)) &&
    dayAt(end, 'UTC') === end;
  const last = valid ? end : today;
  const until = Date.parse(last) + dayMs - (zone === 'KST' ? 9 * 3600000 : 0);
  const dates = Array.from({ length: count }, (_, i) =>
    dayAt(new Date(until - (count - i) * dayMs).toISOString(), zone),
  );
  return {
    zone,
    today,
    last,
    dates,
    window: {
      from: new Date(until - count * dayMs).toISOString(),
      until: new Date(until).toISOString(),
    },
  };
}

export type Period = ReturnType<typeof period>;

export const prKey = (run: Pick<AnalyticsRun, 'repository' | 'pull_request_number'>) =>
  run.repository + '#' + run.pull_request_number;

export const modelName = (run: AnalyticsRun, fallback = 'unknown') =>
  run.model ?? run.attempts.at(-1)?.model ?? fallback;

export function displayedModel(run: AnalyticsRun, unknown: string) {
  const models = new Set(run.attempts.map((attempt) => attempt.model));
  return models.size ? [...models].join(' / ') : modelName(run, unknown);
}

export const isFailed = (run: AnalyticsRun) =>
  run.status === 'failed' || run.status === 'timed_out';

export const isActive = (run: AnalyticsRun) => run.status === 'queued' || run.status === 'running';

export const isIncomplete = (run: AnalyticsRun) =>
  run.status === 'completed' && run.complete !== true;

export function usage(attempts: AttemptUsage[]) {
  let cached = 0,
    fresh = 0,
    output = 0,
    unknown = 0,
    partial = 0,
    recorded = 0;
  for (const item of attempts) {
    if (!item.usage) {
      continue;
    }
    recorded++;
    if (!item.complete) {
      partial++;
    }
    const { input_tokens, cached_input_tokens, output_tokens } = item.usage;
    if (cached_input_tokens === null) {
      unknown += input_tokens;
    } else {
      cached += cached_input_tokens;
      fresh += input_tokens - cached_input_tokens;
    }
    output += output_tokens;
  }
  return {
    cached,
    fresh,
    output,
    unknown,
    partial,
    recorded,
    attempts: attempts.length,
    total: recorded ? cached + fresh + output + unknown : null,
  };
}

export function consumption(runs: AnalyticsRun[]) {
  return {
    ...usage(runs.flatMap((item) => item.attempts)),
    untracked: runs.filter((item) => !item.attempts.length).length,
  };
}

function median(runs: AnalyticsRun[]) {
  const times = runs
    .flatMap((run) =>
      run.status === 'completed' && run.duration_ms !== null ? [run.duration_ms] : [],
    )
    .sort((a, b) => a - b);
  const middle = Math.floor(times.length / 2);
  return {
    samples: times.length,
    median: times.length ? (times[middle]! + times[Math.floor((times.length - 1) / 2)]!) / 2 : null,
  };
}

export type Pull = {
  key: string;
  latest: AnalyticsRun;
  runs: AnalyticsRun[];
  findings: ObservedFinding[];
  discoveries: ObservedFinding[];
  important: number;
  attention: boolean;
};

export function summarize(data: ReviewAnalytics, range: Period, repo: string, model: string) {
  const runs = data.runs
    .filter((run) => !repo || repo === run.repository)
    .flatMap((run) => {
      if (!model) {
        return [run];
      }
      const attempts = run.attempts.filter((item) => item.model === model);
      if (!attempts.length && modelName(run) !== model) {
        return [];
      }
      return [{ ...run, attempts }];
    });
  const ids = new Set(
    runs.filter((run) => !model || modelName(run) === model).map((run) => run.id),
  );
  const byPR = Map.groupBy(runs, prKey);
  const observations = Map.groupBy(data.findings, prKey);
  const prs: Pull[] = [];
  for (const [key, items] of byPR) {
    const latest = items[0]!;
    const findings = observations.get(key) ?? [];
    const discoveries = findings.filter((item) => ids.has(item.first.id));
    const important = findings.filter(
      (item) => item.state !== 'fixed' && ['high', 'critical'].includes(item.severity),
    ).length;
    const attention = important > 0 || isFailed(latest) || isIncomplete(latest);
    prs.push({ key, latest, runs: items, findings, discoveries, important, attention });
  }
  const byDay = Map.groupBy(runs, (run) => dayAt(run.started_at, range.zone));
  const daily = range.dates.map((date) => {
    const items = byDay.get(date) ?? [];
    return {
      date,
      label: date.slice(5).replace('-', '.'),
      reviews: items.length,
      prs: new Set(items.filter((run) => run.status === 'completed').map(prKey)).size,
      ...consumption(items),
      ...median(items),
    };
  });
  return {
    runs,
    prs,
    daily,
    findings: prs.flatMap((pr) => pr.discoveries),
    reviewed: prs.filter((pr) => pr.runs.some((item) => item.status === 'completed')),
    attention: prs.filter((pr) => pr.attention),
    active: runs.filter(isActive),
    tokens: consumption(runs),
    ...median(runs),
  };
}

export type Summary = ReturnType<typeof summarize>;

export function breakdown(runs: AnalyticsRun[], byModel: boolean) {
  const totals = new Map<string, number>();
  for (const run of runs) {
    for (const attempt of run.attempts) {
      if (!attempt.usage) {
        continue;
      }
      const key = byModel ? attempt.model : run.repository;
      totals.set(
        key,
        (totals.get(key) ?? 0) + attempt.usage.input_tokens + attempt.usage.output_tokens,
      );
    }
  }
  return [...totals.entries()].sort((a, b) => b[1] - a[1]);
}

export const number = (value: number | null) =>
  value === null ? '—' : value.toLocaleString('en-US');

const compactFormat = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 2,
});

export const compact = (value: number | null) =>
  value === null ? '—' : compactFormat.format(value);
