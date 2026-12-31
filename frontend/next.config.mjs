/** @type {import('next').NextConfig} */
const nextConfig = {
  // Stop `next dev` from writing its own AGENTS.md into this folder
  agentRules: false,
  experimental: { agentUpgrade: false },
  allowedDevOrigins: process.env.ALLOWED_DEV_ORIGINS ? process.env.ALLOWED_DEV_ORIGINS.split(',') : [],
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
}

export default nextConfig
