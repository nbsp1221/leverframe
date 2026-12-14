'use client';

import { parseAsInteger, parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs';

export const views = ['overview', 'prs', 'runs'] as const;
const field = parseAsString.withDefault('');
const reload = field.withOptions({ shallow: false });
const parsers = {
  view: parseAsStringLiteral(views).withDefault('overview'),
  repo: field,
  model: field,
  days: reload,
  end: reload,
  tz: reload,
  day: field,
  filter: field,
  sort: field,
  panel: field,
  run: field,
  q: field,
  page: parseAsInteger.withDefault(1),
};
export const resetList = {
  page: null,
  q: null,
  panel: null,
  run: null,
  sort: null,
  day: null,
  filter: null,
};

export function useDashboard() {
  return useQueryStates(parsers, { history: 'push', scroll: false });
}
