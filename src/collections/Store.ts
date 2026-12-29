import { Forbidden, ValidationError, type Access, type CollectionAfterChangeHook, type CollectionConfig, type Field } from 'payload'
import { buildAuditEntry } from '../lib/audit'
import { checkItemArchiveAllowed } from '../lib/counter-service'
import { can, inputs, modules, roles, type Input, type Module } from '../lib/store-model'

const deny = () => false
const cms = (user: { collection?: string } | null | undefined) => user?.collection === 'admins'
const staff = (user: unknown) => {
  const candidate = user as { collection?: string; active?: boolean; role?: unknown } | null | undefined
  return candidate?.collection === 'users' && candidate.active === true ? candidate.role : null
}
const access = (key: Module, rule: 'read' | 'write'): Access => ({ req }) => cms(req.user) || can(staff(req.user), key, rule)
const activity: CollectionAfterChangeHook = async ({ collection, doc, previousDoc, operation, req }) => {
  if (!req.user) return doc
  const passwordChanged =
    collection.slug === 'users' &&
    typeof (req.data as Record<string, unknown> | undefined)?.password === 'string' &&
    ((req.data as Record<string, unknown>).password as string).length > 0
  const allowedFields =
    collection.slug === 'users'
      ? ['name', 'email', 'role', 'active']
      : inputs[collection.slug as Module]
        ? [...inputs[collection.slug as Module].map((f) => f.key), 'active']
        : undefined
  const entry = buildAuditEntry({
    action: operation,
    resource: collection.slug,
    recordId: String(doc.id),
    actorId: String(req.user.id),
    actorCollection: req.user.collection,
    previousDoc: previousDoc as Record<string, unknown> | undefined,
    doc: doc as Record<string, unknown>,
    passwordChanged,
    allowedFields,
  })
  await req.payload.create({
    collection: 'store-audit',
    overrideAccess: true, // Internal append only; never initiated with client-provided audit fields.
    req,
    data: entry as never,
  })
  return doc
}

function storeField({ key, label, kind, required, relation }: Input): Field {
  const unique = ['sku', 'admissionNumber', 'code', 'barcode'].includes(key)
  const base = { name: key, label, required }
  if (kind === 'relation' && relation) return { ...base, type: 'relationship', relationTo: relation, index: true, maxDepth: 1 }
  if (kind === 'number' || kind === 'money') {
    return { ...base, type: 'number', min: 0, max: kind === 'money' ? 9_999_999_999 : 1_000_000, validate: (value: number | null | undefined) => value == null ? (required ? 'Enter a value.' : true) : (Number.isSafeInteger(value) && value >= 0 && value <= (kind === 'money' ? 9_999_999_999 : 1_000_000)) || 'Enter a valid whole number.' }
  }
  if (key === 'gstRate') return { ...base, type: 'select', options: ['0','3','5','12','18','28'] }
  if (kind === 'date') return { ...base, type: 'date' }
  if (kind === 'email') return { ...base, type: 'email' }
  if (kind === 'textarea') return { ...base, type: 'textarea', maxLength: 2000 }
  return { ...base, type: 'text', maxLength: 160, unique, index: unique || key === 'name', hooks: { beforeValidate: [({ value }) => typeof value === 'string' ? (unique && key !== 'barcode' ? value.trim().toUpperCase() : value.trim()) || null : value] }, ...(required ? { validate: (value: unknown) => typeof value === 'string' && value.trim().length > 0 || `Enter ${label.toLowerCase()}.` } : {}) }
}

const active: Field = { name: 'active', type: 'checkbox', defaultValue: true, required: true, index: true }
const audit: CollectionConfig = {
  slug: 'store-audit',
  admin: { group: 'School store', useAsTitle: 'summary', defaultColumns: ['action', 'resource', 'summary', 'actorId', 'timestamp'] },
  access: { read: ({ req }) => cms(req.user) || staff(req.user) === 'Super Admin', create: deny, update: deny, delete: deny },
  fields: [
    ...['action', 'resource', 'recordId', 'actorId', 'actorCollection'].map((name) => ({ name, type: 'text' as const, required: true, index: name === 'resource' })),
    { name: 'timestamp', type: 'date' as const, index: true },
    { name: 'summary', type: 'text' as const, maxLength: 500 },
    { name: 'changes', type: 'json' as const },
  ],
}
const users: CollectionConfig = {
  slug: 'users',
  admin: { group: 'School store', useAsTitle: 'name', defaultColumns: ['name', 'email', 'role', 'active'] },
  auth: { tokenExpiration: 28_800, maxLoginAttempts: 5, lockTime: 900_000, useSessions: true },
  access: {
    admin: deny,
    create: access('users', 'write'),
    read: ({ req }) => cms(req.user) || staff(req.user) === 'Super Admin' ? true : req.user && staff(req.user) ? { id: { equals: req.user.id } } : false,
    update: ({ req }) => cms(req.user) ? true : staff(req.user) === 'Super Admin' ? { role: { not_equals: 'Super Admin' } } : false,
    delete: deny,
  },
  hooks: {
    beforeOperation: [({ operation, req }) => {
      // There is no configured reset mailer; never let the fallback mailer log tokens.
      if (operation === 'forgotPassword' || (operation === 'login' && req.context.storeLogin !== true)) throw new Forbidden(req.t)
    }],
    beforeLogin: [({ user }) => {
      if (!user.active) throw new ValidationError({ errors: [{ path: 'email', message: 'This account cannot sign in.' }] })
      return user
    }],
    beforeValidate: [({ data, req, operation }) => {
      if (operation === 'create' && !cms(req.user) && staff(req.user) !== 'Super Admin') throw new Forbidden(req.t)
      if (data?.role === 'Super Admin' && !cms(req.user)) throw new ValidationError({ errors: [{ path: 'role', message: 'Only a CMS editor can provision a Super Admin.' }] })
      if (data?.password !== undefined && (typeof data.password !== 'string' || data.password.length < 12 || data.password.length > 128)) throw new ValidationError({ errors: [{ path: 'password', message: 'Use 12–128 characters.' }] })
      return data
    }],
    afterChange: [activity],
  },
  fields: [storeField(inputs.users[0]), { name: 'role', type: 'select', options: [...roles], required: true }, active],
}

const records = (Object.keys(modules) as Module[]).filter((key) => key !== 'users').map((key): CollectionConfig => ({
  slug: key,
  labels: { singular: modules[key].singular, plural: modules[key].label },
  admin: { group: 'School store', useAsTitle: 'name', defaultColumns: ['name', modules[key].code, 'active', 'updatedAt'] },
  access: { read: access(key, 'read'), create: access(key, 'write'), update: access(key, 'write'), delete: deny },
  fields: [...inputs[key].map(storeField), active],
  hooks: {
    beforeChange: [async ({ data, originalDoc, req }) => {
      if (key === 'academic-years' && new Date(data.startDate ?? originalDoc?.startDate) >= new Date(data.endDate ?? originalDoc?.endDate)) {
        throw new ValidationError({ errors: [{ path: 'endDate', message: 'End date must be after the start date.' }] })
      }
      for (const field of inputs[key]) {
        const value = data[field.key]
        const prevRaw = originalDoc?.[field.key]
        const prevId = prevRaw && typeof prevRaw === 'object' && 'id' in prevRaw ? (prevRaw as { id: unknown }).id : prevRaw
        if (!field.relation || !value || String(value) === String(prevId ?? '')) continue
        const result = await req.payload.findByID({ collection: field.relation, id: value, req, overrideAccess: false, depth: 0, disableErrors: true })
        if (!result?.active) throw new ValidationError({ errors: [{ path: field.key, message: `Select an active ${field.label.toLowerCase()}.` }] })
      }
      if ((key === 'products' || key === 'product-variants') && originalDoc?.active === true && data.active === false) {
        const itemIds = [key === 'products' ? `p:${originalDoc.id}` : `v:${originalDoc.id}`]
        if (key === 'products') {
          const children = await req.payload.find({
            collection: 'product-variants',
            where: { product: { equals: originalDoc.id } },
            pagination: false,
            depth: 0,
            overrideAccess: true,
            req,
          })
          if (children.docs.some((child) => child.active)) {
            throw new ValidationError({ errors: [{ path: 'active', message: 'Archive active product variants before archiving this product.' }] })
          }
          for (const child of children.docs) itemIds.push(`v:${child.id}`)
        }
        const blocked = await checkItemArchiveAllowed(req, itemIds)
        if (blocked) throw new ValidationError({ errors: [{ path: 'active', message: blocked }] })
      }
      return data
    }],
    afterChange: [activity],
  },
}))

export const storeCollections = [users, ...records, audit]
