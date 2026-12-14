import '@repo/ui/globals.css';
import type { Metadata } from 'next';
import { getLocale } from 'next-intl/server';
import { ThemeProvider } from '../src/components/theme-provider';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_UI_BASE_URL ?? 'http://127.0.0.1:6572'),
  title: {
    default: 'Leverframe',
    template: '%s · Leverframe',
  },
  description: 'Self-hosted GitHub PR reviews with Codex in disposable Docker Sandboxes',
  applicationName: 'Leverframe',
  alternates: { canonical: '/' },
  manifest: '/site.webmanifest',
  icons: {
    icon: [
      { url: '/brand/favicon.svg', type: 'image/svg+xml' },
      { url: '/favicon.ico', sizes: '16x16 32x32 48x48' },
    ],
    apple: [{ url: '/brand/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  openGraph: {
    type: 'website',
    url: '/',
    siteName: 'Leverframe',
    title: 'Leverframe — Self-hosted GitHub PR reviews',
    description: 'Self-hosted GitHub PR reviews with Codex in disposable Docker Sandboxes',
    images: [
      {
        url: '/brand/og-image.png',
        width: 1200,
        height: 630,
        alt: 'Leverframe — Self-hosted GitHub PR reviews',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Leverframe — Self-hosted GitHub PR reviews',
    description: 'Self-hosted GitHub PR reviews with Codex in disposable Docker Sandboxes',
    images: ['/brand/og-image.png'],
  },
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const locale = await getLocale();
  return (
    <html lang={locale} suppressHydrationWarning>
      <body className="antialiased">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
