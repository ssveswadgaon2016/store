import { Forbidden, type Access, type CollectionConfig } from 'payload'

const isPayloadAdmin: Access = ({ req }) => req.user?.collection === 'admins'

export const Admins: CollectionConfig = {
  slug: 'admins',
  access: {
    create: isPayloadAdmin,
    delete: isPayloadAdmin,
    read: isPayloadAdmin,
    update: isPayloadAdmin,
  },
  admin: {
    useAsTitle: 'email',
  },
  auth: {
    tokenExpiration: 28_800,
    maxLoginAttempts: 5,
    lockTime: 900_000,
    useSessions: true,
  },
  hooks: {
    beforeOperation: [
      ({ operation, req }) => {
        // No email adapter is configured; prevent fallback mailer from logging reset tokens.
        if (operation === 'forgotPassword') throw new Forbidden(req.t)
      },
    ],
  },
  fields: [
    // Email added by default
  ],
  versions: false,
}
