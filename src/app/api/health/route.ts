export const dynamic = 'force-dynamic'

export function GET() {
  return Response.json(
    { ok: true, service: 'campus-store-erp' },
    { status: 200, headers: { 'Cache-Control': 'no-store' } },
  )
}
