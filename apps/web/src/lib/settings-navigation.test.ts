import { describe, expect, it } from 'vitest';
import { settingsHref, settingsReturnPath } from './settings-navigation';

describe('settings return navigation', () => {
  it('preserves review filters while changing model settings', () => {
    const origin = '/reviews/12?view=runs&repo=example%2Fshop';
    const destination = new URL(settingsHref(origin), 'https://leverframe.invalid');
    expect(destination.pathname).toBe('/settings/reviews');
    expect(settingsReturnPath(destination.searchParams.get('returnTo'))).toBe(origin);
  });
  it.each([
    'https://example.com',
    '//example.com',
    '/\\example.com',
    '/settings/reviews',
    '/reviews/../../settings',
    '/reviews-extra',
    undefined,
  ])('rejects external or unrelated destinations: %s', (value) => {
    expect(settingsReturnPath(value)).toBe('/reviews');
  });
});
