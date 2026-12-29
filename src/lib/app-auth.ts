import { cookies } from 'next/headers'
import { createPayloadRequest, logoutOperation } from 'payload'
import { getPayloadClient } from './payload'
import type { Role } from './store-model'

const cookieName = 'app-session'
export function createAppAuth(collection: 'users') {
  async function resolve() {
    const token = (await cookies()).get(cookieName)?.value
    if (!token) return null
    const payload = await getPayloadClient()
    const { user } = await payload.auth({ headers: new Headers({ Authorization: `JWT ${token}` }) })
    return user?.collection === collection ? user : null
  }
  return {
    async current() {
      const user = await resolve()
      return user?.active ? user : null
    },
    async login(email: string, password: string) {
      const payload = await getPayloadClient()
      const result = await payload.login({ collection, data: { email, password }, context: { storeLogin: true }, overrideAccess: false })
      if (!result.token || !result.user?.active) return null
      ;(await cookies()).set(cookieName, result.token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax', path: '/', maxAge: 28_800,
      })
      return profile(result.user)
    },
    async logout() {
      try {
        const user = await resolve()
        if (user) {
          const payload = await getPayloadClient()
          const req = await createPayloadRequest({ payload, user })
          await logoutOperation({ collection: payload.collections[collection], req })
        }
      } finally {
        ;(await cookies()).delete(cookieName)
      }
    },
  }
}
export const appAuth = createAppAuth('users')
export const profile = (user: { id?: string; name: string; role: Role }) => ({
  id: user.id ?? '',
  name: user.name,
  role: user.role,
})
