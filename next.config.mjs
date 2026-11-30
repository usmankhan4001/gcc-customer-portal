/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: 'standalone',
  // Android app links (src/app/api/well-known/assetlinks).
  rewrites: async () => [{ source: '/.well-known/assetlinks.json', destination: '/api/well-known/assetlinks' }],
  outputFileTracingIncludes: {
    '/**': ['./node_modules/pdfkit/**'],
  },
};

export default nextConfig;
