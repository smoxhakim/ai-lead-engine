/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    serverActions: { allowedOrigins: ['localhost:3000'] },
  },
  // TODO: add image domains for evidence snapshots served from R2
  images: {
    remotePatterns: [],
  },
};

export default nextConfig;
