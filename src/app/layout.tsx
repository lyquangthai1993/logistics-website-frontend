import { EnvironmentBadge } from '@/components/layout/environment-badge';
import Providers from '@/components/layout/providers';
import { Toaster } from '@/components/ui/sonner';
import { fontVariables } from '@/components/themes/font.config';
import { DEFAULT_THEME, THEMES } from '@/components/themes/theme.config';
import ThemeProvider from '@/components/themes/theme-provider';
import { cn } from '@/lib/utils';
import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import NextTopLoader from 'nextjs-toploader';
import { NuqsAdapter } from 'nuqs/adapters/next/app';
import '../styles/globals.css';

const META_THEME_COLORS = {
  light: '#ffffff',
  dark: '#09090b'
};

const APP_TITLE = 'Spider Express TMS - Hệ Thống Quản Lý Vận Tải';
const APP_ENV_LABEL = (process.env.NEXT_PUBLIC_LABEL_APP || '').trim().toUpperCase();
const APP_TITLE_PREFIX = APP_ENV_LABEL ? `[${APP_ENV_LABEL}] ` : '';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'),
  title: {
    default: `${APP_TITLE_PREFIX}${APP_TITLE}`,
    template: `${APP_TITLE_PREFIX}%s | Spider Express TMS`
  },
  description:
    'Hệ thống Quản lý Vận tải (TMS) chuyên nghiệp Spider Express - Quản lý đơn hàng, điều phối vận tải, quản lý đội xe và kho bãi.',
  icons: {
    icon: [
      { url: '/icon.svg?v=2', type: 'image/svg+xml' },
      { url: '/favicon.ico?v=2', sizes: 'any' }
    ],
    apple: [{ url: '/apple-icon.png?v=2', sizes: '180x180', type: 'image/png' }]
  },
  openGraph: {
    title: `${APP_TITLE_PREFIX}${APP_TITLE}`,
    description:
      'Hệ thống Quản lý Vận tải (TMS) chuyên nghiệp Spider Express - Quản lý đơn hàng, điều phối vận tải, quản lý đội xe và kho bãi.',
    siteName: 'Spider Express TMS',
    type: 'website',
    images: [
      {
        url: '/shadcn-dashboard.png',
        width: 3200,
        height: 1600,
        alt: 'Spider Express TMS Dashboard'
      }
    ]
  },
  twitter: {
    card: 'summary_large_image',
    title: `${APP_TITLE_PREFIX}${APP_TITLE}`,
    description:
      'Hệ thống Quản lý Vận tải (TMS) chuyên nghiệp Spider Express - Quản lý đơn hàng, điều phối vận tải, quản lý đội xe và kho bãi.',
    images: ['/shadcn-dashboard.png']
  }
};

export const viewport: Viewport = {
  themeColor: META_THEME_COLORS.light
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const activeThemeValue = cookieStore.get('active_theme')?.value;
  const isValidTheme = THEMES.some((t) => t.value === activeThemeValue);
  const themeToApply = isValidTheme ? activeThemeValue! : DEFAULT_THEME;
  const appEnvLabel = (process.env.NEXT_PUBLIC_LABEL_APP || '').trim();

  return (
    <html lang='vi' suppressHydrationWarning data-theme={themeToApply} className={fontVariables}>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                // Set meta theme color
                if (localStorage.theme === 'dark' || ((!('theme' in localStorage) || localStorage.theme === 'system') && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
                  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '${META_THEME_COLORS.dark}')
                }
              } catch (_) {}
            `
          }}
        />
      </head>
      <body
        className={cn(
          'bg-background overflow-x-hidden overscroll-none font-sans antialiased',
          fontVariables
        )}
        suppressHydrationWarning
      >
        <NextTopLoader color='var(--primary)' showSpinner={false} />
        <NuqsAdapter>
          <ThemeProvider
            attribute='class'
            defaultTheme='system'
            enableSystem
            disableTransitionOnChange
            enableColorScheme
          >
            <Providers activeThemeValue={themeToApply}>
              <Toaster />
              {children}
              <EnvironmentBadge label={appEnvLabel} />
            </Providers>
          </ThemeProvider>
        </NuqsAdapter>
      </body>
    </html>
  );
}
