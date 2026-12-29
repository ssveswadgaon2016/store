import path from 'path'
import { mongooseAdapter } from '@payloadcms/db-mongodb'
import { mcpPlugin } from '@payloadcms/plugin-mcp'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { en as adminLanguage } from '@payloadcms/translations/languages/en'
import { buildConfig } from 'payload'
import { fileURLToPath } from 'url'
import { Admins } from './collections/Admins'
import { Media } from './collections/Media'
import { Folders } from './collections/Folders'
import { Tags } from './collections/Tags'
import { storeCollections } from './collections/Store'
import { Counter } from './collections/Counter'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

const disabledCollectionTools = {
  count: false as const,
  create: false as const,
  delete: false as const,
  duplicate: false as const,
  find: false as const,
  findDistinct: false as const,
  getCollectionSchema: false as const,
  update: false as const,
}

const publicOrigin =
  process.env.NEXT_PUBLIC_SITE_URL ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined) ||
  process.env.RENDER_EXTERNAL_URL ||
  undefined

const allowedOrigins = publicOrigin ? [publicOrigin] : []

export default buildConfig({
  admin: {
    user: Admins.slug,
    importMap: {
      baseDir: path.resolve(dirname),
    },
  },
  db: mongooseAdapter({
    url: process.env.DATABASE_URI || '',
  }),
  editor: lexicalEditor(),
  secret: process.env.PAYLOAD_SECRET || '',
  ...(publicOrigin ? { serverURL: publicOrigin, cors: allowedOrigins, csrf: allowedOrigins } : {}),
  i18n: {
    fallbackLanguage: 'en',
    supportedLanguages: { en: adminLanguage },
  },
  collections: [Admins, Media, Folders, Tags, ...storeCollections, Counter],
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
  localization: {
    locales: [{ code: 'en', label: 'English' }],
    fallback: true,
    defaultLocale: 'en',
  },
  plugins: [
    // Disabled by default because Store ERP enforces its own role-scoped workflows
    // and immutable ledger invariants outside generic Payload CRUD tools.
    mcpPlugin({
      disabled: true,
      oauth: false,
      access: ({ req }) => req.user?.collection === 'admins',
      collections: {
        admins: { tools: disabledCollectionTools },
        users: { tools: disabledCollectionTools },
        'counter-entries': { tools: disabledCollectionTools },
        'store-audit': { tools: disabledCollectionTools },
        products: { tools: disabledCollectionTools },
        'product-variants': { tools: disabledCollectionTools },
        categories: { tools: disabledCollectionTools },
        students: { tools: disabledCollectionTools },
        suppliers: { tools: disabledCollectionTools },
        'academic-years': { tools: disabledCollectionTools },
      },
    }),
  ],
})
