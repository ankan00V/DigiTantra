// Copyright (c) 2026 Ankan Ghosh
// All rights reserved.

import type { Metadata } from 'next';
import Script from 'next/script';
import './globals.css';
import { GoogleAnalytics } from '@/components/google-analytics';
import { LayoutContent } from '@/components/layout/layout-content';
import { TidioWidget } from '@/components/tidio-widget';
import AuthSessionProvider from '@/components/auth-session-provider';

export const metadata: Metadata = {
  title: 'DigiTantra — The Future of Tech Education',
  description: 'A modern, data-driven, and visually stunning website for learning tech skills.',
  keywords: ['digital marketing', 'SEO', 'analytics', 'AI tools', 'modern marketing'],
  metadataBase: new URL('https://digitantra.vercel.app'),
  openGraph: {
    title: 'Digitantra',
    description: 'Digital solutions for startups',
    url: 'https://digitantra.vercel.app',
    type: 'website',
  },
  verification: {
    google: 'ZkGGYJIeoDcie1mBEBJch4ilq7pPtuVBDYa4apwYdRU',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const gaId = process.env.NEXT_PUBLIC_GA_ID || 'G-G8EFXCN3EK';

  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <meta name="google-adsense-account" content="ca-pub-1502152143517021" />
        <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-1502152143517021" crossOrigin="anonymous" />
        <Script async src="https://fundingchoicesmessages.google.com/i/pub-1502152143517021?ers=1" strategy="beforeInteractive" />
        <Script id="googlefc-present" strategy="beforeInteractive">
          {`(function() {
            function signalGooglefcPresent() {
              if (!window.frames['googlefcPresent']) {
                if (document.body) {
                  const iframe = document.createElement('iframe');
                  iframe.style = 'width: 0; height: 0; border: none; z-index: -1000; left: -1000px; top: -1000px;';
                  iframe.style.display = 'none';
                  iframe.name = 'googlefcPresent';
                  document.body.appendChild(iframe);
                } else {
                  setTimeout(signalGooglefcPresent, 0);
                }
              }
            }
            signalGooglefcPresent();
          })();`}
        </Script>
        <GoogleAnalytics ga_id={gaId} />
      </head>
      <body className="font-body antialiased">
        <AuthSessionProvider>
          <LayoutContent>{children}</LayoutContent>
        </AuthSessionProvider>
        <TidioWidget />
      </body>
    </html>
  );
}
