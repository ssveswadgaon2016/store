import { withPayload } from '@payloadcms/next/withPayload'
import type { NextConfig } from 'next'
import path from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(__filename)

const siteURLString =
  process.env.NEXT_PUBLIC_SITE_URL ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined) ||
  process.env.RENDER_EXTERNAL_URL ||
  'http://localhost:3000'

const publicURL = (() => {
  try {
    return new URL(siteURLString)
  } catch {
    return undefined
  }
})()

const nextConfig: NextConfig = {
  webpack: (webpackConfig) => {
    webpackConfig.resolve.extensionAlias = {
      '.cjs': ['.cts', '.cjs'],
      '.js': ['.ts', '.tsx', '.js', '.jsx'],
      '.mjs': ['.mts', '.mjs'],
    }

    return webpackConfig
  },
  turbopack: {
    root: path.resolve(dirname),
  },
  images: {
    unoptimized: true,
  },
  enablePrerenderSourceMaps: false,
  experimental: {
    cpus: 2,
    ...(publicURL
      ? {
          serverActions: {
            allowedOrigins: [publicURL.host],
          },
        }
      : {}),
  },
  env: {
    NEXT_PUBLIC_SITE_URL: siteURLString,
  },
}

export default withPayload(nextConfig, { devBundleServerPackages: false })
