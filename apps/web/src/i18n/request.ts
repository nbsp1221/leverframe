import { getRequestConfig } from 'next-intl/server';
import en from '../../messages/en.json';
import ko from '../../messages/ko.json';
import { routing } from './routing';

export default getRequestConfig(async ({ requestLocale }) => {
  const requestedLocale = await requestLocale;
  const locale = routing.locales.find((item) => item === requestedLocale) ?? routing.defaultLocale;

  const messages = locale === 'ko' ? ko : en;
  return { locale, messages };
});
