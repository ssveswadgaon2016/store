import { APIError, ValidationError } from 'payload'
import { appAuth, profile } from '@/lib/app-auth'
import { counter } from '@/lib/counter-service'
import { BillingError } from '@/lib/billing'
import { can, isModule } from '@/lib/store-model'
import { listRecords, StoreInputError, writeRecord } from '@/lib/store-service'

type Context = { params: Promise<{ resource: string }> }
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
const failure = (message: string, status: number) => reply({ message }, status)

function fault(error: unknown) {
  if (error instanceof BillingError) return failure(error.message, 409)
  if (error instanceof StoreInputError) return failure(error.message, 400)
  if (error instanceof ValidationError) return failure(error.data?.errors?.map((e) => e.message).join(' ') || 'Check the supplied values and unique identifiers.', 422)
  if (error instanceof APIError && (error.status === 403 || error.status === 404)) return failure('This record is unavailable or you lack permission.', error.status)
  console.error('Store request failed', { type: error instanceof Error ? error.name : 'unknown' })
  return failure('The store could not complete the request. Try again.', 500)
}

export async function GET(request: Request, { params }: Context) {
  try {
    const { resource } = await params
    const user = await appAuth.current()
    if (resource === 'session') return reply({ user: user ? profile(user) : null })
    if (resource === 'counter') {
      if (!user) return failure('Sign in to access the counter.', 401)
      const params = new URL(request.url).searchParams
      const result = await counter(user, undefined, params)
      if (params.get('export') === 'csv' && 'csv' in result) {
        return new Response(String(result.csv), {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="store-register.csv"',
            'Cache-Control': 'private, no-store',
          },
        })
      }
      return reply(result)
    }
    if (!isModule(resource)) return failure('Module not found.', 404)
    if (!user) return failure('Sign in to access store records.', 401)
    if (!can(user.role, resource, 'read')) return failure('Your role cannot access this module.', 403)
    return reply(await listRecords(resource, user, new URL(request.url).searchParams))
  } catch (error) { return fault(error) }
}

async function mutate(request: Request, { params }: Context, update: boolean) {
  if (request.headers.get('x-store-request') !== '1' || !request.headers.get('content-type')?.startsWith('application/json') || request.headers.get('sec-fetch-site') === 'cross-site') return failure('Unsupported request.', 403)
  try {
    const { resource } = await params
    const raw = await request.text()
    if (raw.length > 32_768) return failure('Request is too large.', 413)
    let body
    try { body = JSON.parse(raw) } catch { return failure('Invalid request.', 400) }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return failure('Invalid request.', 400)
    if (resource === 'session' && !update) {
      if (body.action === 'logout') { await appAuth.logout(); return reply({ user: null }) }
      if (body.action !== 'login' || typeof body.email !== 'string' || typeof body.password !== 'string' || body.email.length > 160 || body.password.length > 128) return failure('Enter your staff email and password.', 400)
      try {
        const user = await appAuth.login(body.email.trim().toLowerCase(), body.password)
        return user ? reply({ user }) : failure('Unable to sign in. Check your account details.', 401)
      } catch (error) {
        if (error instanceof APIError && error.status < 500) return failure('Unable to sign in. Check your account details or try again later.', 401)
        throw error
      }
    }
    const user = await appAuth.current()
    if (!user) return failure('Sign in to change store records.', 401)
    if (resource === 'counter' && !update) return reply(await counter(user,body))
    if (!isModule(resource)) return failure('Module not found.', 404)
    if (!can(user.role, resource, 'write')) return failure('Your role cannot change this module.', 403)
    const id = update ? new URL(request.url).searchParams.get('id') : undefined
    if (update && (!id || id.length > 128)) return failure('Record identifier is required.', 400)
    await writeRecord(resource, user, body, id ?? undefined)
    return reply({ ok: true }, update ? 200 : 201)
  } catch (error) { return fault(error) }
}
export function POST(request: Request, context: Context) { return mutate(request, context, false) }
export function PATCH(request: Request, context: Context) { return mutate(request, context, true) }
