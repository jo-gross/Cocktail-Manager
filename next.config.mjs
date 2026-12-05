import withSerwistInit from '@serwist/next';
import withBundleAnalyzer from '@next/bundle-analyzer';

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: 'standalone',
  // Never ship the optional Skia canvas binary (needs AVX, see Dockerfile).
  outputFileTracingExcludes: { '/*': ['./node_modules/**/@napi-rs/canvas*/**', './node_modules/**/@napi-rs+canvas*/**'] },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'lh3.googleusercontent.com',
      },
    ],
  },
  poweredByHeader: false,
  async headers() {
    const base = [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    ];
    // No other site may frame the app (clickjacking): the default for every route. Only what is meant to be embedded
    // elsewhere stays framable: public guest menus (/m/*, bars put them on their website; the page sends
    // `frame-ancestors *` itself) and the monitor view (/signage, shown by signage players, often in a frame).
    // Responses that set their own Content-Security-Policy (images, the menu print preview) replace this one and keep
    // X-Frame-Options.
    const noForeignFraming = [
      { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
      { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
    ];
    return [
      { source: '/:path*', headers: base },
      { source: '/', headers: noForeignFraming },
      { source: '/:path((?!m/|signage(?:/|$)).+)', headers: noForeignFraming },
      // Device pairing: older QR codes carry the code in the query; keep it out of `Referer` headers and caches.
      {
        source: '/geraet',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Cache-Control', value: 'no-store' },
        ],
      },
    ];
  },
  env: {
    GIT_SHA: process.env.GIT_SHA,
    DEPLOYMENT: process.env.DEPLOYMENT,
    // DEMO_MODE is read at runtime (lib/demo/config.ts, /api/config/demo), never inlined.
  },
  webpack: (config, { isServer }) => {
    if (isServer) {
      config.externals = config.externals || [];
      config.externals.push({
        'node:crypto': 'commonjs crypto',
        crypto: 'commonjs crypto',
        fs: 'commonjs fs',
        path: 'commonjs path',
      });
    }
    return config;
  },
};

const withSerwist = withSerwistInit({
  swSrc: 'service-worker/index.ts',
  swDest: 'public/sw.js',
  disable: process.env.NODE_ENV === 'development',
});

const withAnalyzer = withBundleAnalyzer({
  enabled: process.env.ANALYZE === 'true',
});

export default withAnalyzer(withSerwist(nextConfig));
