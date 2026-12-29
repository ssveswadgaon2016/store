import { appendOnce } from './append'
import { createHash } from 'node:crypto'
import type { PayloadRequest } from 'payload'
import { counterAccess } from '@/collections/Counter'
import type { appAuth } from './app-auth'
import { getPayloadClient } from './payload'
import {
  actions,
  applyLedgerEntry,
  buildLedgerState,
  check,
  cloneLedgerState,
  finalizeLedgerState,
  finance,
  itemArchiveBlockReason,
  operation,
  post,
  purchasing,
  referencedItemIds,
  sales,
  statements,
  stock,
  visibleEntry,
  type Action,
  type Entry,
  type FinanceReports,
  type Item,
  type LedgerState,
  type Movement,
  type PageMeta,
} from './billing'

type Actor = NonNullable<Awaited<ReturnType<typeof appAuth.current>>>

const BATCH_SIZE = 500
const istDayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })
const istTimeFmt = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  dateStyle: 'medium',
  timeStyle: 'short',
})
const areaActions: Record<string, readonly string[]> = {
  adjustments: ['count', 'damage', 'kit', 'transfer', 'dispatch', 'arrival'],
  purchases: ['order', 'approve', 'receive', 'invoice', 'pay', 'advance', 'apply', 'debit'],
  collections: ['collect', 'redeem', 'sale'],
  returns: ['refund', 'sale'],
  expenses: ['request', 'authorize', 'expense', 'reverse'],
  sales: ['sale'],
}
const kindNames: Record<string, string> = {
  ...actions,
  collect: 'Payment receipt',
  refund: 'Credit note',
  sale: 'Sales invoice',
  stock: 'Stock addition',
}

type CachedLedger = {
  position: number
  lastReference: string
  lastHash: string
  history: Entry[]
  balances: Map<string, Item>
  state: LedgerState
}

// Single-slot validated cache for read queries; head row and total count are verified on every hit.
let ledgerCache: CachedLedger | null = null

export function clearLedgerCache() {
  ledgerCache = null
}

function clampInt(raw: string | null, fallback: number, min: number, max: number) {
  const n = Number.parseInt(raw ?? '', 10)
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback
}

function paginate<T>(items: T[], page: number, limit: number): { rows: T[]; meta: PageMeta } {
  const total = items.length
  const pages = Math.max(1, Math.ceil(total / limit))
  const current = Math.min(page, pages)
  const start = (current - 1) * limit
  return {
    rows: items.slice(start, start + limit),
    meta: { page: current, limit, total, pages },
  }
}

function istDay(iso: string) {
  return istDayFmt.format(new Date(iso))
}

function isActionableDoc(e: Entry) {
  if (['transfer', 'dispatch', 'request', 'expense', 'authorize'].includes(e.kind)) {
    return !!e.remaining
  }
  if (e.kind === 'order') return !e.approved || !!e.remaining
  if (e.kind === 'receive') return !!e.remaining
  if (e.kind === 'invoice') return !!e.remaining || (e.units ?? 0) > (e.returned ?? 0)
  if (e.kind === 'sale') {
    return (
      !!e.remaining ||
      e.lines.some((l) => l.units > (e.returns?.find((r) => r.id === l.id)?.units ?? 0))
    )
  }
  if (e.kind === 'refund' || e.kind === 'advance' || e.kind === 'debit') {
    return (e.credit ?? 0) > 0
  }
  return false
}

function filterEntries(docs: Entry[], query?: URLSearchParams) {
  if (!query) return docs
  const area = query.get('area') ?? ''
  const q = (query.get('q') ?? '').trim().toLowerCase()
  const from = query.get('from') ?? ''
  const to = query.get('to') ?? ''
  const openOnly = query.get('openOnly') === '1'
  const allowedKinds = area && area !== 'finance' ? areaActions[area] : undefined
  return docs.filter((e) => {
    if (allowedKinds && !allowedKinds.includes(e.kind)) return false
    if (openOnly && !(e.kind === 'sale' && e.remaining)) return false
    if (from && istDay(e.date) < from) return false
    if (to && istDay(e.date) > to) return false
    if (!q) return true
    const haystack = [
      e.number,
      e.customer,
      e.source,
      e.reason,
      e.paymentRef,
      e.category,
      e.applied,
      e.lines.map((l) => l.sku).join(' '),
      e.cashier,
      e.orderItem?.sku,
      kindNames[e.kind] ?? e.kind,
    ]
      .join(' ')
      .toLowerCase()
    return haystack.includes(q)
  })
}

export function buildRegisterCsv(rows: Entry[]) {
  const cells = [
    [
      'Document',
      'Date (IST)',
      'Type',
      'Party',
      'Reference',
      'Operator',
      'Amount INR',
      'Account',
      'Debit INR',
      'Credit INR',
    ],
    ...rows.flatMap((e) => {
      const entries = Object.entries(e.journal)
      if (!entries.length) entries.push(['', 0])
      return entries.map(([account, n]) => [
        e.number,
        istTimeFmt.format(new Date(e.date)),
        kindNames[e.kind] ?? e.kind,
        e.customer,
        [e.source, e.reason, e.paymentRef, e.applied, e.category].filter(Boolean).join(' · '),
        e.cashier,
        (e.total / 100).toFixed(2),
        account,
        (Math.max(0, n) / 100).toFixed(2),
        (Math.max(0, -n) / 100).toFixed(2),
      ])
    }),
  ]
  return (
    '\ufeff' +
    cells
      .map((row) =>
        row
          .map((cell) => '"' + cell.replace(/^(?=\s*[=+@-])/g, "'").replaceAll('"', '""') + '"')
          .join(','),
      )
      .join('\r\n')
  )
}

function sliceMovements(history: Entry[], page: number, limit: number) {
  let total = 0
  for (const e of history) {
    for (const l of e.lines) if (l.movement) total += 1
  }
  const pages = Math.max(1, Math.ceil(total / limit))
  const current = Math.min(page, pages)
  const start = (current - 1) * limit
  const end = start + limit
  const rows: Movement[] = []
  let idx = 0
  for (let i = history.length - 1; i >= 0 && rows.length < limit; i--) {
    const e = history[i]
    for (const { sku, movement, qty, value } of e.lines) {
      if (!movement) continue
      if (idx >= start && idx < end) {
        rows.push({ number: e.number, date: e.date, sku, movement, qty, value })
      }
      idx += 1
      if (idx >= end) break
    }
  }
  return { rows, meta: { page: current, limit, total, pages } }
}

function computeSupplierSummary(filtered: Entry[]) {
  const supplierMap = new Map<string, { id: string; name: string; due: number; credit: number }>()
  for (const e of filtered) {
    if (!e.supplier) continue
    const b = supplierMap.get(e.supplier) ?? {
      id: e.supplier,
      name: e.customer,
      due: 0,
      credit: 0,
    }
    b.due -= e.journal.Payables ?? 0
    b.credit += e.journal['Supplier advances'] ?? 0
    supplierMap.set(e.supplier, b)
  }
  return [...supplierMap.values()]
}

function computeReports(
  history: Entry[],
  filtered: Entry[],
  query: URLSearchParams | undefined,
  closedThrough: string,
): FinanceReports {
  const from = query?.get('from') ?? ''
  const to = query?.get('to') ?? ''
  const { totals: trialTotals, profit } = statements(filtered)
  const through = history.filter((e) => !to || istDay(e.date) <= to)
  const { balance, totals: closing } = statements(through)
  const { totals: opening } = statements(through.filter((e) => from && istDay(e.date) < from))
  const { income } = statements(through.filter((e) => !from || istDay(e.date) >= from))
  const categories: Record<string, number> = {}
  for (const e of filtered) {
    if (e.journal.Expenses) {
      const k = e.category || 'General'
      categories[k] = (categories[k] ?? 0) + e.journal.Expenses
    }
  }
  return {
    income,
    balance,
    opening: Object.fromEntries(opening),
    closing: Object.fromEntries(closing),
    trial: Object.fromEntries(trialTotals),
    profit,
    categories,
    suppliers: computeSupplierSummary(filtered),
    closedThrough,
  }
}

function computeDashboard(allDocs: Entry[]) {
  const todayKey = istDay(new Date().toISOString())
  let netSales = 0,
    collected = 0,
    billsToday = 0,
    outstanding = 0
  for (const e of allDocs) {
    const isToday = istDay(e.date) === todayKey
    if (e.kind === 'sale') {
      outstanding += e.remaining ?? e.due
      if (isToday) {
        billsToday += 1
        netSales += e.total
        collected += e.paid
      }
    } else if (e.kind === 'collect' && isToday) {
      collected += e.paid
    } else if (e.kind === 'refund' && isToday) {
      netSales -= e.total
    }
  }
  return { netSales, collected, billsToday, outstanding }
}

// Internal read-only archival safety check invoked from Store.ts beforeChange hook.
export async function checkItemArchiveAllowed(
  req: PayloadRequest,
  itemIds: string[],
): Promise<string | null> {
  if (!itemIds.length) return null
  const db = req.payload
  const ledgerOpts = {
    collection: 'counter-entries' as const,
    overrideAccess: true as const,
    depth: 0,
    req,
    context: { counter: counterAccess },
  }
  const history: Entry[] = []
  let position = 0
  for (;;) {
    const batch = await db.find({
      ...ledgerOpts,
      sort: 'position',
      limit: BATCH_SIZE,
      where: { position: { greater_than: position } },
    })
    for (const row of batch.docs) {
      check(row.position === position + 1, 'Ledger sequence mismatch. Contact your administrator.')
      position = row.position
      const entry = row.posting as unknown as Entry
      check(row.reference === entry.number, 'Ledger reference mismatch. Archival blocked.')
      history.push(entry)
    }
    if (!batch.hasNextPage) break
  }
  if (!history.length) return null
  const state = buildLedgerState(history)
  for (const id of itemIds) {
    const blocked = itemArchiveBlockReason(state, id)
    if (blocked) return blocked
  }
  return null
}

export async function counter(
  user: Actor,
  body?: Record<string, unknown>,
  query?: URLSearchParams,
) {
  check(sales(user.role) || stock(user.role) || purchasing(user.role), 'No counter access.')
  const db = await getPayloadClient()
  const opts = {
    user,
    overrideAccess: false as const,
    depth: 0,
    context: { counter: counterAccess },
  }
  const ledger = { ...opts, collection: 'counter-entries' as const }
  const requestKey = String(body?.key)
  const requestHash = body
    ? createHash('sha256')
        .update(JSON.stringify([user.id, body]))
        .digest('hex')
    : ''

  async function replay() {
    const prior = (
      await db.find({ ...ledger, where: { requestKey: { equals: requestKey } }, limit: 1 })
    ).docs[0]
    if (!prior) return null
    check(prior.requestHash === requestHash, 'This checkout reference has already been used.')
    const saved = prior.posting as unknown as Entry
    check(visibleEntry(user.role, saved), 'Access denied.')
    return saved
  }

  if (body) {
    check(
      typeof body.key === 'string' &&
        /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(requestKey),
      'Invalid checkout reference.',
    )
    check(
      body.date === undefined && body.postingDate === undefined,
      'Posting date is server-assigned and cannot be backdated.',
    )
    return appendOnce(replay, async () => {
      // Writes always perform a fresh sequence-checked scan and single ledger build.
      const snapshot = await readLedger(false)
      return prepare(body, snapshot)
    })
  }

  const snapshot = await readLedger(true)
  const { history, items, state } = snapshot
  const allVisible = [...state.docs.values()].filter((e) => visibleEntry(user.role, e)).reverse()
  const filtered = filterEntries(allVisible, query)

  if (query?.get('export') === 'csv') {
    return { csv: buildRegisterCsv(filtered) }
  }

  const historyPage = clampInt(query?.get('historyPage') ?? null, 1, 1, 10000)
  const historyLimit = clampInt(query?.get('historyLimit') ?? null, 25, 1, 100)
  const pagedHistory = paginate(filtered, historyPage, historyLimit)

  const salesOnly = filtered.filter((e) => e.kind === 'sale')
  const billsPage = clampInt(query?.get('billsPage') ?? null, 1, 1, 10000)
  const billsLimit = clampInt(query?.get('billsLimit') ?? null, 25, 1, 100)
  const pagedBills = paginate(salesOnly, billsPage, billsLimit)

  const movementResult = stock(user.role)
    ? sliceMovements(
        history,
        clampInt(query?.get('movementPage') ?? null, 1, 1, 10000),
        clampInt(query?.get('movementLimit') ?? null, 25, 1, 100),
      )
    : undefined

  const openDocs = allVisible.filter(isActionableDoc)
  const kits = allVisible.filter((e) => e.kind === 'kit')
  const warehouseRows = stock(user.role)
    ? [...state.bins.values()].filter((b) => b.qty > 0 || b.value > 0)
    : undefined
  const inTransit = stock(user.role)
    ? allVisible.filter((e) => e.kind === 'dispatch' && e.remaining)
    : undefined
  const dashboard = sales(user.role) ? computeDashboard(allVisible) : undefined
  const reports = finance(user.role)
    ? computeReports(history, filtered, query, state.through)
    : purchasing(user.role)
      ? {
          income: {},
          balance: {},
          opening: {},
          closing: {},
          trial: {},
          profit: 0,
          categories: {},
          suppliers: computeSupplierSummary(filtered),
          closedThrough: state.through,
        }
      : undefined

  return {
    items,
    history: pagedHistory.rows,
    historyMeta: pagedHistory.meta,
    bills: pagedBills.rows,
    billsMeta: pagedBills.meta,
    movements: movementResult?.rows,
    movementMeta: movementResult?.meta,
    kits,
    warehouses: warehouseRows,
    inTransit,
    openDocs,
    dashboard,
    reports,
    closedThrough: state.through,
  }

  async function scanFrom(startPosition: number, seed?: CachedLedger) {
    const balances = seed ? new Map(seed.balances) : new Map<string, Item>()
    const history = seed ? seed.history.slice() : []
    const state = seed ? cloneLedgerState(seed.state) : null
    let position = startPosition
    let lastReference = seed?.lastReference ?? ''
    let lastHash = seed?.lastHash ?? ''
    for (;;) {
      const batch = await db.find({
        ...ledger,
        sort: 'position',
        limit: BATCH_SIZE,
        where: { position: { greater_than: position } },
      })
      for (const row of batch.docs) {
        check(
          row.position === position + 1,
          'Ledger sequence mismatch. Contact your administrator.',
        )
        position = row.position
        const entry = row.posting as unknown as Entry
        check(row.reference === entry.number, 'Ledger reference mismatch. Posting suspended.')
        for (const line of entry.lines) balances.set(line.id, line)
        history.push(entry)
        if (state) applyLedgerEntry(state, entry)
        lastReference = row.reference
        lastHash = row.requestHash
      }
      if (!batch.hasNextPage) break
    }
    const finalState = state ? finalizeLedgerState(state) : buildLedgerState(history)
    return { position, lastReference, lastHash, history, balances, state: finalState }
  }

  async function readLedger(useCache: boolean) {
    let loaded: CachedLedger | null = null
    if (useCache && ledgerCache && ledgerCache.position > 0) {
      const [head, total] = await Promise.all([
        db.find({
          ...ledger,
          where: { position: { equals: ledgerCache.position } },
          limit: 1,
        }),
        db.count(ledger),
      ])
      const doc = head.docs[0]
      if (
        doc &&
        doc.position === ledgerCache.position &&
        doc.reference === ledgerCache.lastReference &&
        doc.requestHash === ledgerCache.lastHash &&
        total.totalDocs >= ledgerCache.position
      ) {
        loaded =
          total.totalDocs === ledgerCache.position
            ? ledgerCache
            : await scanFrom(ledgerCache.position, ledgerCache)
      }
    }
    if (!loaded) {
      loaded = await scanFrom(0)
    }
    if (useCache) ledgerCache = loaded

    const items: Item[] = []
    if (user.role !== 'Accountant') {
      const referenced = referencedItemIds(loaded.state)
      const [products, variants] = await Promise.all([
        db.find({ ...opts, collection: 'products', pagination: false }),
        db.find({ ...opts, collection: 'product-variants', pagination: false }),
      ])
      const parents = new Map(products.docs.map((p) => [p.id, p]))
      for (const p of [...products.docs, ...variants.docs]) {
        const variant = 'product' in p
        const parent = variant ? parents.get(String(p.product)) : p
        if (!parent) continue
        const id = (variant ? 'v:' : 'p:') + p.id
        const isActive = Boolean(p.active && parent.active)
        if (!isActive && !referenced.has(id)) continue
        const last = loaded.balances.get(id)
        items.push({
          id,
          sku: p.sku,
          name: variant
            ? [parent.name, p.name, p.size, p.colour].filter(Boolean).join(' · ')
            : p.name,
          barcode: p.barcode || '',
          price: p.sellingPaise,
          cost: p.purchasePaise,
          rate: Number(parent.gstRate || 0),
          qty: last?.qty ?? 0,
          value: last?.value ?? 0,
          active: isActive,
          reorderLevel: typeof parent.reorderLevel === 'number' ? parent.reorderLevel : null,
        })
      }
    }
    return { items, history: loaded.history, position: loaded.position, state: loaded.state }
  }

  async function prepare(
    body: Record<string, unknown>,
    { items, history, position, state }: Awaited<ReturnType<typeof readLedger>>,
  ) {
    let supplier
    if (body.kind === 'pay' || body.kind === 'advance') {
      check(typeof body.paymentRef === 'string', 'Payment reference required.')
    }
    if (body.kind === 'order' || body.kind === 'advance') {
      check(
        (purchasing(user.role) || user.role === 'Accountant') && typeof body.supplier === 'string',
        'Choose a supplier.',
      )
      supplier = await db.findByID({
        ...opts,
        collection: 'suppliers',
        id: body.supplier,
        disableErrors: true,
      })
      check(supplier?.active, 'Select an active supplier.')
    }
    let customer: string | undefined
    if (body.studentId) {
      check(typeof body.studentId === 'string' && body.kind === 'sale', 'Invalid student.')
      const s = await db.findByID({
        ...opts,
        collection: 'students',
        id: body.studentId,
        depth: 1,
        disableErrors: true,
      })
      check(s?.active, 'Select an active student.')
      customer = [
        s.name,
        s.admissionNumber,
        `Class ${s.standard}${s.division || ''}`,
        typeof s.academicYear === 'object' ? s.academicYear?.name : '',
      ]
        .filter(Boolean)
        .join(' · ')
    }
    const entry =
      body.kind !== 'sale' && body.kind !== 'stock'
        ? operation(history, items, user.role, user.name, body, supplier ?? undefined, {
            state,
            actorId: user.id,
          })
        : post(items, position + 1, user.role, user.name, body, customer, user.id)
    // Validate only the new entry incrementally instead of replaying the full history again.
    const nextState = cloneLedgerState(state)
    applyLedgerEntry(nextState, entry)
    finalizeLedgerState(nextState)
    return {
      insert: async () => {
        await db.create({
          ...ledger,
          data: {
            position: position + 1,
            operator: user.id,
            requestKey,
            requestHash,
            reference: entry.number,
            posting: entry,
          },
        })
        clearLedgerCache()
        return entry
      },
      checkConflict: async () => {
        if (
          (await db.count({ ...ledger, where: { position: { equals: position + 1 } } })).totalDocs
        ) {
          check(false, 'Another counter posted first. Refresh stock and review the bill.')
        }
      },
    }
  }
}
