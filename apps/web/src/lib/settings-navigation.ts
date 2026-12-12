// Return paths are locale-neutral; the localized Link supplies the active locale.
export function settingsReturnPath(value: string | null | undefined): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
    return '/reviews';
  }
  for (const character of value) {
    if (character.charCodeAt(0) <= 32) {
      return '/reviews';
    }
  }
  const url = new URL(value, 'https://leverframe.invalid');
  if (!/^\/(decisions|reviews|development)(\/|$)/.test(url.pathname)) {
    return '/reviews';
  }
  return `${url.pathname}${url.search}`;
}

export function connectionSettingsHref(returnTo: string): string {
  return settingsHref('connections', returnTo);
}

export function settingsHref(
  section: 'reviews' | 'connections' | undefined,
  returnTo: string,
): string {
  return `/settings${section ? `/${section}` : ''}?${new URLSearchParams({ returnTo: settingsReturnPath(returnTo) })}`;
}
