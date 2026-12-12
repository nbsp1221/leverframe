'use client';

import { Button } from '@repo/ui/components/button';
import { ToggleGroup, ToggleGroupItem } from '@repo/ui/components/toggle-group';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@repo/ui/components/tooltip';
import { MoonIcon, SunIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useTheme } from 'next-themes';
import { NuqsAdapter } from 'nuqs/adapters/next/app';
import { useEffect, useState } from 'react';
import { ReviewSettingsDraftProvider } from '../features/review-settings/review-settings-draft';
import { usePathname, useRouter } from '../i18n/navigation';
import { confirmDirtyNavigation } from '../lib/dirty-navigation';
import { ReviewNavigation } from './workspace-navigation';

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <ReviewSettingsDraftProvider>
      <TooltipProvider delay={250}>
        <NuqsAdapter>
          <div className="flex min-h-svh min-w-0 flex-col bg-background">
            <ReviewNavigation>
              <Preferences />
            </ReviewNavigation>
            <main className="px-[4%] py-6 sm:py-9">{children}</main>
          </div>
        </NuqsAdapter>
      </TooltipProvider>
    </ReviewSettingsDraftProvider>
  );
}

function Preferences() {
  const t = useTranslations('common');
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  // Theme controls must wait for the client preference to avoid hydration mismatch.
  // eslint-disable-next-line @eslint-react/set-state-in-effect
  useEffect(() => setMounted(true), []);

  function changeLocale(nextLocale: string) {
    if (nextLocale !== 'en' && nextLocale !== 'ko') {
      return;
    }
    if (!confirmDirtyNavigation()) {
      return;
    }
    document.cookie = `NEXT_LOCALE=${nextLocale}; Path=/; Max-Age=31536000; SameSite=Lax`;
    router.replace(
      {
        pathname,
        query: Object.fromEntries(new URLSearchParams(window.location.search).entries()),
      },
      { locale: nextLocale },
    );
  }

  const isDark = mounted && resolvedTheme === 'dark';
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <ToggleGroup
        aria-label={t('language')}
        value={[locale]}
        onValueChange={(value) => changeLocale(value[0] ?? locale)}
        variant="default"
        size="sm"
        spacing={0}
        className="rounded-xl bg-surface-subtle p-0.5"
      >
        <ToggleGroupItem
          value="en"
          aria-label={t('english')}
          className="h-7 min-w-9 rounded-lg border-0 px-2 text-xs font-medium text-muted-foreground shadow-none data-[state=on]:bg-surface data-[state=on]:text-foreground data-[state=on]:shadow-sm"
        >
          EN
        </ToggleGroupItem>
        <ToggleGroupItem
          value="ko"
          aria-label={t('korean')}
          className="h-7 min-w-9 rounded-lg border-0 px-2 text-xs font-medium text-muted-foreground shadow-none data-[state=on]:bg-surface data-[state=on]:text-foreground data-[state=on]:shadow-sm"
        >
          KO
        </ToggleGroupItem>
      </ToggleGroup>

      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              className="size-9 rounded-xl text-muted-foreground hover:bg-surface hover:text-foreground"
              aria-label={isDark ? t('lightTheme') : t('darkTheme')}
              onClick={() => setTheme(isDark ? 'light' : 'dark')}
            />
          }
        >
          {isDark ? (
            <SunIcon aria-hidden="true" className="size-4" />
          ) : (
            <MoonIcon aria-hidden="true" className="size-4" />
          )}
        </TooltipTrigger>
        <TooltipContent>{isDark ? t('lightTheme') : t('darkTheme')}</TooltipContent>
      </Tooltip>
    </div>
  );
}
