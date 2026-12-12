'use client';

import type { StatusResponse } from '@repo/contracts';
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@repo/ui/components/sidebar';
import {
  ActivityIcon,
  BotIcon,
  ChartNoAxesColumnIcon,
  GitPullRequestIcon,
  InboxIcon,
  type LucideIcon,
  SettingsIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import Image from 'next/image';
import { useSearchParams } from 'next/navigation';
import { type ReactNode, createContext, use } from 'react';
import { views } from '../features/reviews/analytics/query';
import { Link, usePathname } from '../i18n/navigation';
import { useSettingsHref } from './connection-settings-link';

export const WorkspaceContext = createContext<StatusResponse['workspace'] | null>(null);

const destinations = [
  { href: '/decisions', label: 'decisions', icon: InboxIcon, section: 'primary' },
  { href: '/reviews', label: 'codeReviewBot', icon: GitPullRequestIcon, section: 'primary' },
  { href: '/development', label: 'development', icon: BotIcon, section: 'primary' },
  { href: '/settings', label: 'settings', icon: SettingsIcon, section: 'utility' },
] as const;

export function getWorkspaceDestination(pathname: string) {
  return destinations.find(({ href }) => pathname === href || pathname.startsWith(`${href}/`));
}

export function WorkspaceNavigation({ section }: { section: 'primary' | 'utility' }) {
  const workspace = use(WorkspaceContext);
  const active = getWorkspaceDestination(usePathname());
  const settingsHref = useSettingsHref();

  return (
    <NavigationMenu
      items={destinations
        .filter((item) => {
          if (item.section !== section) {
            return false;
          }
          if (item.href === '/decisions') {
            return workspace?.decisions;
          }
          if (item.href === '/development') {
            return workspace?.development;
          }
          return true;
        })
        .map((item) => ({
          ...item,
          href: item.href === '/settings' ? settingsHref : item.href,
          active: active?.href === item.href,
        }))}
    />
  );
}

export function NavigationMenu({
  items,
}: {
  items: { href: string; label: string; icon: LucideIcon; active?: boolean }[];
}) {
  const t = useTranslations('common');
  const { setOpenMobile } = useSidebar();

  return (
    <SidebarMenu className="gap-1">
      {items.map(({ href, label, icon: Icon, active }) => (
        <SidebarMenuItem key={href}>
          <SidebarMenuButton
            isActive={active ?? false}
            aria-current={active ? 'page' : undefined}
            tooltip={t(label)}
            onClick={() => setOpenMobile(false)}
            className="h-10 rounded-xl px-3 text-sm font-medium data-active:bg-sidebar-primary data-active:text-sidebar-primary-foreground group-data-[collapsible=icon]:size-10! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0!"
            render={<Link href={href} />}
          >
            <Icon aria-hidden="true" />
            <span className="group-data-[collapsible=icon]:sr-only">{t(label)}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  );
}

const viewIcons = { overview: ChartNoAxesColumnIcon, prs: GitPullRequestIcon, runs: ActivityIcon };

export function ReviewNavigation({ children }: { children: ReactNode }) {
  const t = useTranslations('analytics');
  const common = useTranslations('common');
  const settings = useSettingsHref('reviews');
  const workspace = use(WorkspaceContext);
  const search = useSearchParams();
  const active = search.get('view') === 'archive' ? 'runs' : (search.get('view') ?? 'overview');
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
          {workspace?.decisions && (
            <Link
              className="p-1.5 hover:text-foreground"
              href="/decisions"
              aria-label={common('decisions')}
            >
              <InboxIcon className="size-4" />
            </Link>
          )}
          {workspace?.development && (
            <Link
              className="p-1.5 hover:text-foreground"
              href="/development"
              aria-label={common('development')}
            >
              <BotIcon className="size-4" />
            </Link>
          )}
          {children}
          <Link
            href={settings}
            aria-label={t('settings')}
            className="rounded-full bg-indigo-50 p-2 text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950 dark:text-indigo-200"
          >
            <SettingsIcon className="size-4" />
          </Link>
        </div>
      </div>
    </header>
  );
}
