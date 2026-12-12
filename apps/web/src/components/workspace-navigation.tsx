'use client';

import type { ReactNode } from 'react';
import {
  ActivityIcon,
  ChartNoAxesColumnIcon,
  GitPullRequestIcon,
  SettingsIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import Image from 'next/image';
import { useSearchParams } from 'next/navigation';
import { views } from '../features/reviews/analytics/query';
import { Link, usePathname } from '../i18n/navigation';
import { settingsHref } from '../lib/settings-navigation';

const viewIcons = { overview: ChartNoAxesColumnIcon, prs: GitPullRequestIcon, runs: ActivityIcon };

export function ReviewNavigation({ children }: { children: ReactNode }) {
  const t = useTranslations('analytics');
  const common = useTranslations('common');
  const pathname = usePathname();
  const inSettings = pathname === '/settings/reviews';
  const search = useSearchParams();
  const active = inSettings
    ? null
    : search.get('view') === 'archive'
      ? 'runs'
      : (search.get('view') ?? 'overview');
  return (
    <header className="border-b bg-surface px-[4%]">
      <div className="mx-auto flex max-w-[2160px] flex-wrap items-center gap-x-4 lg:gap-x-14">
        <Link
          href="/reviews"
          className="flex h-16 items-center gap-2 text-lg font-bold tracking-tight sm:text-xl"
        >
          <Image
            className="rounded-md dark:brightness-150"
            src="/brand/leverframe-mark-on-white.svg"
            width={30}
            height={30}
            alt=""
            loading="eager"
          />
          <span className="hidden min-[420px]:inline">{common('brand')}</span>
          <span className="sr-only min-[420px]:hidden">{common('brand')}</span>
        </Link>
        <nav
          aria-label={common('reviews')}
          className="order-last flex w-full justify-between gap-1 md:order-none md:w-auto md:gap-4"
        >
          {views.map((view) => {
            const params = new URLSearchParams();
            for (const key of ['repo', 'model', 'days', 'end', 'tz']) {
              const value = search.get(key);
              if (value) {
                params.set(key, value);
              }
            }
            if (view !== 'overview') {
              params.set('view', view);
            }
            const Icon = viewIcons[view];
            return (
              <Link
                key={view}
                href={`/reviews${params.size ? '?' + params.toString() : ''}`}
                prefetch={false}
                aria-current={active === view ? 'page' : undefined}
                className="flex h-12 items-center gap-1.5 border-b-[3px] border-transparent px-1 text-sm font-semibold text-muted-foreground hover:text-foreground aria-[current=page]:border-[#405eff] aria-[current=page]:text-[#3454df] md:h-[70px] md:px-3 dark:aria-[current=page]:text-[#98afff]"
              >
                <Icon className="size-4" />
                {t(view)}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-1 text-muted-foreground">
          {children}
          {!inSettings && (
            <Link
              href={settingsHref(`${pathname}${search.size ? '?' + search.toString() : ''}`)}
              aria-label={t('settings')}
              className="rounded-full bg-indigo-50 p-2 text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950 dark:text-indigo-200"
            >
              <SettingsIcon className="size-4" />
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
