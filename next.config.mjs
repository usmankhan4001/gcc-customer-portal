/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: 'standalone',
  outputFileTracingIncludes: {
    '/**': ['./node_modules/pdfkit/**'],
  },
};

export default nextConfig;
