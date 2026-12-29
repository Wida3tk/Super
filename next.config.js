/* eslint-disable @typescript-eslint/no-require-imports */
const createNextIntlPlugin = require('next-intl/plugin');

const withNextIntl = createNextIntlPlugin();

/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'firebasestorage.googleapis.com' },
      { protocol: 'https', hostname: 'lh3.googleusercontent.com' },
    ],
  },
  // PDF rendering for quotes/agreements: the serverless Chromium build and the fonts, logo and stamp.
  outputFileTracingIncludes: {
    '/api/admin/agreements': ['./node_modules/@sparticuz/chromium/bin/**', './src/lib/agreements/assets/**'],
    '/api/admin/agreements/**': ['./node_modules/@sparticuz/chromium/bin/**', './src/lib/agreements/assets/**'],
    '/api/agreements': ['./node_modules/@sparticuz/chromium/bin/**', './src/lib/agreements/assets/**'],
    '/api/agreements/**': ['./node_modules/@sparticuz/chromium/bin/**', './src/lib/agreements/assets/**'],
    '/api/admin/meetings': ['./node_modules/@sparticuz/chromium/bin/**', './src/lib/meetings/assets/**'],
    '/api/meetings/certificate': ['./node_modules/@sparticuz/chromium/bin/**', './src/lib/meetings/assets/**'],
    '/api/competency/form': ['./src/lib/competency/assets/**'],
    '/api/admin/competency': ['./src/lib/competency/assets/**'],
  },
  poweredByHeader: false,
  compress: true,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), browsing-topics=()',
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload',
          },
        ],
      },
    ];
  },
};

module.exports = withNextIntl(nextConfig);
