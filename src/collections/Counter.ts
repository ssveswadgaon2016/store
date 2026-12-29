import type { CollectionConfig } from 'payload'
import { purchasing, sales, stock } from '../lib/billing'

// One immutable insert contains the whole posting. Only the counter service
// supplies this in-process capability, never REST or GraphQL request data.
export const counterAccess = Symbol('counter')
const deny = () => false
export const Counter: CollectionConfig = {
  slug: 'counter-entries',
  admin: { hidden: true, useAsTitle: 'reference' },
  access: {
    read: ({ req }) =>
      req.context.counter === counterAccess &&
      req.user?.collection === 'users' &&
      req.user.active &&
      (sales(req.user.role) || stock(req.user.role) || purchasing(req.user.role)),
    create: ({ req }) =>
      req.context.counter === counterAccess &&
      req.user?.collection === 'users' &&
      req.user.active &&
      (sales(req.user.role) || stock(req.user.role) || purchasing(req.user.role)),
    update: deny,
    delete: deny,
  },
  fields: [
    { name: 'position', type: 'number', unique: true, required: true, index: true },
    { name: 'reference', type: 'text', required: true, unique: true },
    { name: 'requestKey', type: 'text', required: true, unique: true },
    { name: 'requestHash', type: 'text', required: true },
    { name: 'operator', type: 'relationship', relationTo: 'users', required: true },
    { name: 'posting', type: 'json', required: true },
  ],
}
