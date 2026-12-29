import type { Where } from 'payload'
import { appAuth } from './app-auth'
import { getPayloadClient } from './payload'
import { inputs, modules, parsePaise, type Module } from './store-model'

type Actor = NonNullable<Awaited<ReturnType<typeof appAuth.current>>>
export class StoreInputError extends Error {}

export function parseRecord(module: Module, body: unknown, update: boolean) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new StoreInputError('Enter valid record details.')
  const submitted = body as Record<string, unknown>
  const data: Record<string, string | number | boolean | null> = {}
  for (const field of inputs[module]) {
    if (update && field.kind === 'password') continue
    const raw = submitted[field.key]
    if (raw === undefined && update) continue
    const text = typeof raw === 'string' ? (field.kind === 'password' ? raw : raw.trim()) : ''
    if (!text) {
      if (field.required) throw new StoreInputError(`${field.label} is required.`)
      data[field.key] = null
      continue
    }
    const max = field.kind === 'textarea' ? 2000 : field.kind === 'password' ? 128 : 160
    if (text.length > max || (field.kind === 'password' && text.length < 12)) throw new StoreInputError(`Check the length of ${field.label.toLowerCase()}.`)
    if (field.kind === 'select' && !field.options?.includes(text)) throw new StoreInputError(`Choose a valid ${field.label.toLowerCase()}.`)
    if (field.kind === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(Date.parse(text)) || new Date(text).toISOString().slice(0, 10) !== text)) throw new StoreInputError(`Enter a valid ${field.label.toLowerCase()}.`)
    if (field.kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) throw new StoreInputError('Enter a valid email address.')
    if (field.kind === 'money') {
      const paise = parsePaise(text)
      if (paise === null) throw new StoreInputError(`${field.label} must be a nonnegative amount with up to two decimal places.`)
      data[field.key] = paise
    } else if (field.kind === 'number') {
      if (!/^\d{1,7}$/.test(text) || Number(text) > 1_000_000) throw new StoreInputError(`${field.label} must be a whole number from 0 to 1,000,000.`)
      data[field.key] = Number(text)
    } else data[field.key] = text
  }
  if (typeof submitted.active === 'boolean') data.active = submitted.active
  return data
}

export async function listRecords(module: Module, user: Actor, query: URLSearchParams) {
  const payload = await getPayloadClient()
  const lookupId = (query.get('id') ?? '').trim().slice(0, 128)
  const pickFields = (doc: unknown) => {
    const record = doc as Record<string, unknown>
    return Object.fromEntries(
      ['id', 'active', ...inputs[module].filter((field) => field.kind !== 'password').map((field) => field.key)].map((key) => [key, record[key] ?? null]),
    )
  }
  if (lookupId) {
    const doc = await payload.findByID({
      collection: module,
      id: lookupId,
      user,
      overrideAccess: false,
      depth: 0,
      disableErrors: true,
    })
    return {
      total: doc ? 1 : 0,
      pages: 1,
      rows: doc ? [pickFields(doc)] : [],
    }
  }
  const q = (query.get('q') ?? '').trim().slice(0, 100)
  const state = query.get('status')
  const year = query.get('year')
  const where: Where = { and: [
    ...(q ? [{ or: modules[module].search.map((key) => ({ [key]: { contains: q } })) }] : []),
    ...(state === 'active' || state === 'archived' ? [{ active: { equals: state === 'active' } }] : []),
    ...(year && year.length <= 128 && ['students', 'products', 'product-variants'].includes(module) ? [{ academicYear: { equals: year } }] : []),
  ] }
  const page = Math.max(1, Math.min(10000, Number.parseInt(query.get('page') ?? '1', 10) || 1))
  const limit = query.get('options') === '1' ? 50 : 15
  const result = await payload.find({ collection: module, user, overrideAccess: false, where, page, limit, depth: 0, sort: 'name' })
  return {
    total: result.totalDocs,
    pages: result.totalPages,
    rows: result.docs.map(pickFields),
  }
}

export async function writeRecord(module: Module, user: Actor, body: unknown, id?: string) {
  const data = parseRecord(module, body, !!id)
  const payload = await getPayloadClient()
  const options = { collection: module, user, overrideAccess: false as const, depth: 0, data: data as never }
  if (id) await payload.update({ ...options, id })
  else await payload.create(options)
}
