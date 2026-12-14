import type { ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@repo/ui/components/tooltip';
import { InfoIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';

export const linkStyle =
  'inline-flex items-center gap-1 text-sm font-semibold text-[#3454df] hover:underline dark:text-[#a1b5ff]';

export function Choice({
  label,
  value,
  onChange,
  options,
  icon,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: [string, string][];
  icon?: ReactNode;
}) {
  return (
    <label className="flex min-h-10 min-w-0 max-w-full items-center gap-1.5 rounded-xl border bg-surface px-3 text-sm font-medium shadow-xs focus-within:ring-2 focus-within:ring-ring [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
      {icon}
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="max-w-48 min-w-0 cursor-pointer truncate bg-surface outline-none"
      >
        {options.map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Switch({
  choices,
  selected,
  onChange,
}: {
  choices: string[];
  selected: string;
  onChange: (key: string) => void;
}) {
  return (
    <div className="flex rounded-lg bg-surface-subtle p-0.5">
      {choices.map((choice) => (
        <button
          type="button"
          key={choice}
          aria-pressed={selected === choice}
          onClick={() => onChange(choice)}
          className="cursor-pointer rounded-md px-3 py-1.5 text-xs font-semibold text-muted-foreground aria-pressed:bg-surface aria-pressed:text-foreground aria-pressed:shadow-sm"
        >
          {choice}
        </button>
      ))}
    </div>
  );
}

export function Heading({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children?: ReactNode;
}) {
  const t = useTranslations('analytics');
  return (
    <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-1.5 text-base font-bold tracking-tight lg:text-lg">
        {title}
        {hint && (
          <Tooltip>
            <TooltipTrigger
              aria-label={t('definition', { title })}
              className="text-muted-foreground"
            >
              <InfoIcon className="size-4" />
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">{hint}</TooltipContent>
          </Tooltip>
        )}
      </h2>
      {children}
    </div>
  );
}
