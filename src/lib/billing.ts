export const sell = (role: string) =>
  ['Super Admin', 'Store Manager', 'Sales Operator'].includes(role)
export const stock = (role: string) =>
  ['Super Admin', 'Store Manager', 'Inventory Manager'].includes(role)
export const sales = (role: string) => sell(role) || role === 'Accountant'
export type Item = {
  id: string
  name: string
  sku: string
  barcode: string
  price: number
  cost: number
  rate: number
  qty: number
  value: number
  active?: boolean
  reorderLevel?: number | null
}
export function isLowStock(item: Pick<Item, 'qty' | 'active' | 'reorderLevel'>) {
  return (
    item.active !== false &&
    typeof item.reorderLevel === 'number' &&
    Number.isFinite(item.reorderLevel) &&
    item.reorderLevel > 0 &&
    item.qty <= item.reorderLevel
  )
}
export type Entry = {
  kind: 'sale' | 'stock' | Action
  actorId?: string
  source?: string
  location?: string
  inbound?: boolean
  supplier?: string
  credit?: number
  applied?: string
  returned?: number
  discarded?: boolean
  through?: string
  category?: string
  paymentRef?: string
  components?: { id: string; units: number }[]
  vendorNumber?: string
  orderItem?: Item
  ordered?: { item: Item; units: number; open: number }[]
  approved?: boolean
  damaged?: number
  short?: number
  returns?: { id: string; units: number; cost: number }[]
  units?: number
  remaining?: number
  number: string
  date: string
  cashier: string
  customer: string
  studentId: string
  reason: string
  lines: (Item & { units: number; tax: number; amount: number; movement: number })[]
  total: number
  paid: number
  due: number
  tax: number
  payments: Record<string, number>
  journal: Record<string, number>
}
export type Movement = {
  number: string
  date: string
  sku: string
  movement: number
  qty: number
  value: number
}
export type WarehouseBalance = { location: string; item: Item; qty: number; value: number }
export type PageMeta = { page: number; limit: number; total: number; pages: number }
export type FinanceReports = {
  income: Record<string, number>
  balance: Record<string, number>
  opening: Record<string, number>
  closing: Record<string, number>
  trial: Record<string, number>
  profit: number
  categories: Record<string, number>
  suppliers: { id: string; name: string; due: number; credit: number }[]
  closedThrough: string
}
export type Snapshot = {
  movements?: Movement[]
  movementMeta?: PageMeta
  items: Item[]
  bills: Entry[]
  billsMeta?: PageMeta
  history: Entry[]
  historyMeta?: PageMeta
  kits?: Entry[]
  warehouses?: WarehouseBalance[]
  inTransit?: Entry[]
  openDocs?: Entry[]
  dashboard?: {
    netSales: number
    collected: number
    billsToday: number
    outstanding: number
  }
  reports?: FinanceReports
  closedThrough?: string
}
export function isSameActor(
  source: Pick<Entry, 'actorId' | 'cashier'>,
  actorId: string | undefined,
  cashier: string,
) {
  if (source.actorId && actorId) return source.actorId === actorId
  return source.cashier.trim().toLowerCase() === cashier.trim().toLowerCase()
}
function rejectClientDate(body: Record<string, unknown>) {
  check(
    body.date === undefined && body.postingDate === undefined,
    'Posting date is server-assigned and cannot be backdated.',
  )
}
export class BillingError extends Error {}
export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new BillingError(message)
}
export function amount(item: Item, units: number) {
  const base = item.price * units
  const tax = Math.round((base * item.rate) / 100)
  return { tax, amount: base + tax }
}
export function post(
  items: Item[],
  sequence: number,
  role: string,
  cashier: string,
  body: Record<string, unknown>,
  student?: string,
  actorId?: string,
): Entry {
  rejectClientDate(body)
  const receiving = body.kind === 'stock'
  check(
    receiving ? stock(role) : body.kind === 'sale' && sell(role),
    'Not authorised to post this transaction.',
  )
  check(
    Array.isArray(body.lines) && body.lines.length && body.lines.length <= 50,
    'Add between 1 and 50 items.',
  )
  const seen = new Set<string>()
  let total = 0,
    tax = 0,
    cost = 0
  const lines = body.lines.map((row) => {
    const item = items.find((i) => i.id === row?.id)
    check(item && !seen.has(item.id), 'Check for duplicate or inactive items.')
    check(item.active !== false, `Cannot post ${item.sku} because it is archived.`)
    seen.add(item.id)
    const units = row.units
    check(
      typeof units === 'number' && Number.isInteger(units) && units > 0 && units <= 9999,
      'Enter a quantity from 1 to 9,999.',
    )
    check(
      receiving || units <= item.qty,
      `Insufficient stock for ${item.sku}. Refresh and try again.`,
    )
    check(
      item.price === row.price && item.rate === row.rate && item.cost === row.cost,
      'Catalogue changed. Refresh and review prices.',
    )
    const value = receiving
      ? units * item.cost
      : units === item.qty
        ? item.value
        : Math.round((item.value * units) / item.qty)
    const priced = receiving ? { tax: 0, amount: value } : amount(item, units)
    total += priced.amount
    tax += priced.tax
    cost += value
    const movement = receiving ? units : -units
    const balance = item.value + (receiving ? value : -value)
    check(
      Number.isSafeInteger(balance) &&
        balance >= 0 &&
        balance <= 900_000_000_000 &&
        item.qty + movement <= 1_000_000,
      'Stock value or quantity outside supported range.',
    )
    return { ...item, ...priced, units, movement, qty: item.qty + movement, value: balance }
  })
  const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
  check(
    !receiving || (reason.length > 0 && reason.length <= 160),
    'Enter a stock reference or reason.',
  )
  check(total <= 9999999999 && (receiving || total > 0), 'Check the transaction total.')
  const payments: Record<string, number> = {}
  let paid = 0
  if (!receiving) {
    for (const mode of ['Cash', 'UPI', 'Card']) {
      const n = body[mode] ?? 0
      check(
        typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= total,
        'Check payment amounts.',
      )
      if (n) payments[mode] = n
      paid += n
    }
    check(paid <= total, 'Payment exceeds bill total.')
    check(paid === total || student, 'Select a student to leave an outstanding balance.')
  }
  const due = receiving ? 0 : total - paid
  const journal: Record<string, number> = receiving
    ? { Inventory: cost, 'Stock adjustment': -cost }
    : {
        Cash: payments.Cash || 0,
        Bank: (payments.UPI || 0) + (payments.Card || 0),
        Receivables: due,
        Sales: tax - total,
        'GST payable': -tax,
        'Cost of goods sold': cost,
        Inventory: -cost,
      }
  check(Object.values(journal).reduce((a, b) => a + b, 0) === 0, 'Unbalanced transaction.')
  const customer =
    student || (typeof body.customer === 'string' && body.customer.trim()) || 'Walk-in customer'
  check(student || customer.length <= 120, 'Customer name too long.')
  return {
    kind: receiving ? 'stock' : 'sale',
    ...(actorId ? { actorId } : {}),
    number: `${receiving ? 'STK' : 'INV'}-${String(sequence).padStart(6, '0')}`,
    date: new Date().toISOString(),
    cashier,
    customer,
    studentId: student ? String(body.studentId) : '',
    reason,
    lines,
    total,
    paid,
    due,
    tax,
    payments,
    journal,
  }
}

// Reprints use the saved prices and payment breakdown, never today's catalogue.
export function saleDocument(bill: Entry, receipt: boolean) {
  check(bill.kind === 'sale', 'Not a sales document.')
  check(!receipt || bill.paid > 0, 'No payment was collected.')
  return {
    heading: receipt
      ? 'Payment receipt ' + bill.number.replace('INV-', 'RCT-')
      : 'Sales invoice ' + bill.number,
    lines: receipt ? [] : bill.lines,
    summary: {
      ...(!receipt ? { Subtotal: bill.total - bill.tax, GST: bill.tax } : {}),
      'Bill total': bill.total,
      ...bill.payments,
      Paid: bill.paid,
      Outstanding: bill.due,
    },
  }
}

export const actions = {
  kit: 'Create kit',
  advance: 'Supplier advance',
  apply: 'Apply supplier credit',
  debit: 'Supplier return',
  redeem: 'Apply store credit',
  transfer: 'Request transfer',
  dispatch: 'Approve & dispatch',
  arrival: 'Confirm receipt',
  order: 'Purchase order',
  approve: 'Approve order',
  count: 'Physical count',
  damage: 'Write off damage',
  receive: 'Goods receipt',
  invoice: 'Supplier invoice',
  pay: 'Supplier payment',
  collect: 'Collect balance',
  refund: 'Return items',
  close: 'Close financial year',
  request: 'Request expense',
  authorize: 'Approve & pay',
  expense: 'Paid expense',
  reverse: 'Reverse expense',
}
export type Action = keyof typeof actions
const prefixes = {
  kit: 'KIT',
  advance: 'ADV',
  apply: 'ADJ',
  debit: 'DN',
  redeem: 'SC',
  transfer: 'TR',
  dispatch: 'OUT',
  arrival: 'IN',
  order: 'PO',
  approve: 'APR',
  count: 'CNT',
  damage: 'DMG',
  receive: 'GRN',
  invoice: 'PI',
  pay: 'PV',
  collect: 'RC',
  refund: 'CN',
  close: 'FY',
  request: 'ER',
  authorize: 'EA',
  expense: 'EXP',
  reverse: 'REV',
}
export const finance = (role: string) => ['Super Admin', 'Accountant'].includes(role)
export const purchasing = (role: string) =>
  ['Super Admin', 'Store Manager', 'Purchase Manager'].includes(role)
export function permitted(role: string, action: Action) {
  switch (action) {
    case 'dispatch':
      return ['Super Admin', 'Store Manager'].includes(role)
    case 'transfer':
    case 'arrival':
    case 'kit':
      return stock(role)
    case 'redeem':
    case 'collect':
      return sales(role)
    case 'count':
    case 'damage':
      return stock(role)
    case 'debit':
      return purchasing(role)
    case 'approve':
    case 'refund':
      return ['Super Admin', 'Store Manager'].includes(role)
    case 'close':
    case 'authorize':
      return role === 'Super Admin'
    case 'request':
      return role === 'Accountant'
    case 'expense':
    case 'reverse':
      return finance(role)
    case 'advance':
    case 'apply':
    case 'pay':
      return finance(role) || role === 'Purchase Manager'
    case 'invoice':
      return purchasing(role) || finance(role)
    default:
      return purchasing(role)
  }
}
export function visibleEntry(role: string, e: Entry) {
  if (e.kind === 'kit') return stock(role) || sell(role)
  if (finance(role)) return true
  if (['sale', 'refund', 'collect', 'redeem'].includes(e.kind)) return sales(role)
  if (['stock', 'count', 'damage', 'transfer', 'dispatch', 'arrival'].includes(e.kind))
    return stock(role)
  return (
    ['order', 'approve', 'receive', 'invoice', 'pay', 'advance', 'apply', 'debit'].includes(
      e.kind,
    ) && purchasing(role)
  )
}
// Allocate cumulative fractions so splitting a credit note never loses a paise.
export function creditLine(sale: Entry, id: string, units: number) {
  const line = sale.lines.find((l) => l.id === id)
  const state = sale.returns?.find((l) => l.id === id)
  check(
    line && state && Number.isInteger(units) && units > 0 && units + state.units <= line.units,
    'Check return quantities.',
  )
  const portion = (n: number) =>
    Math.round((n * (state.units + units)) / line.units) -
    Math.round((n * state.units) / line.units)
  const tax = portion(line.tax)
  return {
    ...line,
    tax,
    amount: line.price * units + tax,
    units,
    movement: units,
    restored: portion(state.cost),
  }
}
// Remaining amounts are projections; never overwrite the original receipt.
const ledgerDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })
export type LedgerState = {
  docs: Map<string, Entry>
  stockState: Map<string, Item>
  bins: Map<string, WarehouseBalance>
  paymentRefs: Set<string>
  vendorInvoices: Set<string>
  kitNames: Set<string>
  receivables: number
  payables: number
  supplierCredit: number
  storeCredit: number
  unbilled: number
  through: string
  count: number
}
export function createLedgerState(): LedgerState {
  return {
    docs: new Map(),
    stockState: new Map(),
    bins: new Map(),
    paymentRefs: new Set(),
    vendorInvoices: new Set(),
    kitNames: new Set(),
    receivables: 0,
    payables: 0,
    supplierCredit: 0,
    storeCredit: 0,
    unbilled: 0,
    through: '',
    count: 0,
  }
}
export function cloneLedgerState(source: LedgerState): LedgerState {
  const docs = new Map<string, Entry>()
  for (const [k, v] of source.docs) {
    docs.set(k, {
      ...v,
      ...(v.returns ? { returns: v.returns.map((r) => ({ ...r })) } : {}),
      ...(v.ordered ? { ordered: v.ordered.map((l) => ({ ...l })) } : {}),
    })
  }
  const bins = new Map<string, WarehouseBalance>()
  for (const [k, b] of source.bins) bins.set(k, { ...b })
  return {
    docs,
    stockState: new Map(source.stockState),
    bins,
    paymentRefs: new Set(source.paymentRefs),
    vendorInvoices: new Set(source.vendorInvoices),
    kitNames: new Set(source.kitNames),
    receivables: source.receivables,
    payables: source.payables,
    supplierCredit: source.supplierCredit,
    storeCredit: source.storeCredit,
    unbilled: source.unbilled,
    through: source.through,
    count: source.count,
  }
}
function applyTransferToBins(bins: Map<string, WarehouseBalance>, e: Entry) {
  if (e.kind !== 'arrival' && e.kind !== 'dispatch') return
  const sign = e.kind === 'arrival' ? 1 : -1
  const remote = e.inbound ? sign < 0 : sign > 0
  check(
    e.location &&
      e.orderItem &&
      e.units &&
      e.units > 0 &&
      e.total >= 0 &&
      e.journal['In transit'] === -sign * e.total &&
      e.journal[remote ? 'Warehouse' : 'Inventory'] === sign * e.total,
    'Invalid transfer journal.',
  )
  if (!remote) {
    check(
      e.lines.length === 1 &&
        e.lines[0].id === e.orderItem.id &&
        e.lines[0].movement === sign * e.units,
      'Invalid counter transfer.',
    )
    return
  }
  const key = e.location + ':' + e.orderItem.id
  const bin = bins.get(key) ?? { location: e.location, item: e.orderItem, qty: 0, value: 0 }
  const qty = bin.qty + sign * e.units
  const value = bin.value + sign * e.total
  check(
    qty >= 0 &&
      value >= 0 &&
      qty <= 1000000 &&
      value <= 900000000000 &&
      (qty || !value),
    'Warehouse balance mismatch.',
  )
  bins.set(key, { ...bin, qty, value })
}
export function applyLedgerEntry(state: LedgerState, event: Entry) {
  const parsedDate = Date.parse(event.date)
  check(Number.isFinite(parsedDate), 'Invalid document date.')
  const day =
    state.through || event.kind === 'close' ? ledgerDate.format(new Date(parsedDate)) : ''
  check(!state.through || day > state.through, 'Financial year is closed.')
  if (event.kind === 'close') {
    check(
      event.through &&
        /^20[0-9]{2}-03-31$/.test(event.through) &&
        event.through > state.through &&
        event.through < day,
      'Select a completed March year-end later than the last close.',
    )
    state.through = event.through
  }
  check(
    Object.values(event.journal).every(Number.isSafeInteger) &&
      Object.values(event.journal).reduce((s, n) => s + n, 0) === 0,
    'Journal mismatch. Posting suspended.',
  )
  check(!state.docs.has(event.number), 'Duplicate document number.')
  const returns: NonNullable<Entry['returns']> = []
  let inventoryChange = 0
  for (const line of event.lines) {
    const last = state.stockState.get(line.id)
    check(
      Number.isSafeInteger(line.qty) &&
        line.qty >= 0 &&
        Number.isSafeInteger(line.value) &&
        line.value >= 0 &&
        line.qty === (last?.qty ?? 0) + line.movement &&
        (event.kind === 'refund' && event.discarded
          ? line.movement === 0
          : Math.abs(line.movement) === line.units),
      'Stock movement mismatch. Posting suspended.',
    )
    if (event.kind === 'sale') {
      const cost = (last?.value ?? 0) - line.value
      check(cost >= 0 && line.movement < 0, 'Invalid sale stock.')
      returns.push({ id: line.id, units: 0, cost })
    }
    inventoryChange += line.value - (last?.value ?? 0)
    state.stockState.set(line.id, line)
  }
  check(
    inventoryChange === (event.journal.Inventory ?? 0),
    'Stock valuation mismatch. Posting suspended.',
  )
  state.supplierCredit += event.journal['Supplier advances'] ?? 0
  state.storeCredit -= event.journal['Store credit'] ?? 0
  state.receivables += event.journal.Receivables ?? 0
  state.payables -= event.journal.Payables ?? 0
  state.unbilled -= event.journal['Uninvoiced receipts'] ?? 0
  if (event.paymentRef) state.paymentRefs.add(event.paymentRef)
  if (event.supplier && event.vendorNumber) {
    state.vendorInvoices.add(`${event.supplier}\0${event.vendorNumber}`)
  }
  if (event.kind === 'kit') state.kitNames.add(event.reason.toLowerCase())
  const row: Entry = {
    ...event,
    ...(event.kind === 'sale' ? { returns } : {}),
    ...(event.kind === 'order'
      ? {
          approved: !event.ordered,
          ordered: event.ordered?.map((l) => ({ ...l, open: l.units })) ?? [
            { item: event.orderItem!, units: event.units!, open: event.units! },
          ],
        }
      : {}),
    remaining: ['transfer', 'dispatch'].includes(event.kind)
      ? 1
      : event.kind === 'order' || event.kind === 'receive'
        ? event.units
        : ['expense', 'request', 'authorize'].includes(event.kind)
          ? event.total
          : event.due,
  }
  const expected = (
    {
      dispatch: 'transfer',
      arrival: 'dispatch',
      approve: 'order',
      receive: 'order',
      invoice: 'receive',
      apply: 'invoice',
      debit: 'invoice',
      redeem: 'sale',
      pay: 'invoice',
      collect: 'sale',
      refund: 'sale',
      authorize: 'request',
      reverse: state.docs.get(event.source ?? '')?.kind === 'authorize' ? 'authorize' : 'expense',
    } as Record<string, string>
  )[event.kind]
  check(
    expected ? event.source && state.docs.get(event.source)?.kind === expected : !event.source,
    'Invalid source document.',
  )
  state.count += 1
  if (!event.source) {
    state.docs.set(row.number, row)
    applyTransferToBins(state.bins, event)
    return
  }
  const parent = state.docs.get(event.source)
  check(parent, 'Missing source document.')
  state.docs.set(row.number, row)
  if (event.kind === 'apply' || event.kind === 'redeem') {
    const credit = state.docs.get(event.applied!)
    check(
      credit &&
        event.total > 0 &&
        (credit.credit ?? 0) >= event.total &&
        (event.kind === 'apply'
          ? credit.supplier && credit.supplier === parent.supplier
          : credit.studentId && credit.studentId === parent.studentId),
      'Invalid credit allocation.',
    )
    credit.credit! -= event.total
  }
  if (event.kind === 'debit') {
    parent.returned = (parent.returned ?? 0) + event.units!
    const offset = Math.min(parent.remaining!, event.total)
    check(
      parent.returned <= parent.units! &&
        event.lines[0]?.id === parent.orderItem?.id &&
        event.lines[0]?.movement === -event.units! &&
        event.total === event.units! * parent.orderItem!.cost &&
        event.credit === event.total - offset,
      'Supplier return mismatch.',
    )
    parent.remaining! -= offset
    return
  }
  if (event.kind === 'refund') {
    let total = 0,
      tax = 0,
      cost = 0
    for (const line of event.lines) {
      const preview = creditLine(parent, line.id, line.units)
      check(
        line.amount === preview.amount &&
          line.tax === preview.tax &&
          (event.discarded || line.movement > 0),
        'Credit line mismatch.',
      )
      parent.returns!.find((r) => r.id === line.id)!.units += line.units
      total += preview.amount
      tax += preview.tax
      cost += preview.restored
    }
    const cancelled = Math.min(parent.remaining!, total)
    check(
      event.lines.length &&
        total === event.total &&
        tax === event.tax &&
        event.paid + (event.credit ?? 0) === total - cancelled &&
        event.journal.Inventory === (event.discarded ? 0 : cost) &&
        (event.journal['Damage loss'] ?? 0) === (event.discarded ? cost : 0) &&
        event.journal.Receivables === -cancelled,
      'Credit note mismatch.',
    )
    parent.remaining! -= cancelled
    return
  }
  if (event.kind === 'approve') {
    check(!parent.approved, 'Already approved.')
    parent.approved = true
    return
  }
  if (event.kind === 'receive') {
    const line = parent.ordered?.find((l) => l.item.id === event.orderItem?.id)
    check(
      parent.approved &&
        line &&
        line.open >= event.units! &&
        line.item.cost === event.orderItem?.cost,
      'Order not approved or overdrawn.',
    )
    line.open -= event.units!
  }
  if (event.kind === 'dispatch' || event.kind === 'arrival') {
    check(
      parent.remaining === 1 &&
        parent.location === event.location &&
        parent.inbound === event.inbound &&
        parent.units === event.units &&
        parent.orderItem?.id === event.orderItem?.id &&
        (event.kind === 'dispatch' || parent.total === event.total),
      'Transfer mismatch.',
    )
    parent.remaining = 0
    applyTransferToBins(state.bins, event)
    return
  }
  const used = event.kind === 'receive' || event.kind === 'invoice' ? event.units! : event.total
  check(parent.remaining !== undefined && parent.remaining >= used, 'Source document overdrawn.')
  parent.remaining -= used
}
export function finalizeLedgerState(state: LedgerState) {
  let supplierCredit = state.supplierCredit,
    storeCredit = state.storeCredit,
    receivables = state.receivables,
    payables = state.payables,
    unbilled = state.unbilled
  for (const row of state.docs.values()) {
    if (row.kind === 'refund') storeCredit -= row.credit ?? 0
    if (row.kind === 'advance' || row.kind === 'debit') supplierCredit -= row.credit ?? 0
    if (row.kind === 'sale') receivables -= row.remaining!
    if (row.kind === 'invoice') payables -= row.remaining!
    if (row.kind === 'receive') unbilled -= row.remaining! * row.orderItem!.cost
  }
  check(
    supplierCredit === 0 &&
      storeCredit === 0 &&
      receivables === 0 &&
      payables === 0 &&
      unbilled === 0,
    'Open documents and account balances differ. Posting suspended.',
  )
  return state
}
export function buildLedgerState(history: Entry[]) {
  const state = createLedgerState()
  for (const event of history) applyLedgerEntry(state, event)
  return finalizeLedgerState(state)
}
export function project(history: Entry[]) {
  return buildLedgerState(history).docs
}
// Returns item IDs referenced by open stock, warehouse bins, transfers, POs, or uninvoiced receipts.
export function openItemIds(state: LedgerState): Set<string> {
  const ids = new Set<string>()
  for (const [id, item] of state.stockState) {
    if (item.qty > 0 || item.value > 0) ids.add(id)
  }
  for (const bin of state.bins.values()) {
    if (bin.qty > 0 || bin.value > 0) ids.add(bin.item.id)
  }
  for (const row of state.docs.values()) {
    if ((row.kind === 'transfer' || row.kind === 'dispatch') && row.remaining && row.orderItem) {
      ids.add(row.orderItem.id)
    } else if (row.kind === 'order' && row.ordered) {
      for (const line of row.ordered) if (line.open > 0) ids.add(line.item.id)
    } else if (row.kind === 'receive' && row.remaining && row.orderItem) {
      ids.add(row.orderItem.id)
    }
  }
  return ids
}
export function itemArchiveBlockReason(state: LedgerState, itemId: string): string | null {
  const stockItem = state.stockState.get(itemId)
  if (stockItem && (stockItem.qty > 0 || stockItem.value > 0)) {
    return 'Cannot archive while counter stock remains on hand.'
  }
  for (const bin of state.bins.values()) {
    if (bin.item.id === itemId && (bin.qty > 0 || bin.value > 0)) {
      return `Cannot archive while stock remains in storage (${bin.location}).`
    }
  }
  for (const row of state.docs.values()) {
    if ((row.kind === 'transfer' || row.kind === 'dispatch') && row.remaining && row.orderItem?.id === itemId) {
      return `Cannot archive while transfer ${row.number} is pending or in transit.`
    }
    if (row.kind === 'order' && row.ordered?.some((l) => l.item.id === itemId && l.open > 0)) {
      return `Cannot archive while purchase order ${row.number} has open units.`
    }
    if (row.kind === 'receive' && row.remaining && row.orderItem?.id === itemId) {
      return `Cannot archive while goods receipt ${row.number} has uninvoiced units.`
    }
  }
  return null
}
// Returns any item ID still referenced in historical documents (for loading archived records on returns/debits).
export function referencedItemIds(state: LedgerState): Set<string> {
  const ids = openItemIds(state)
  for (const row of state.docs.values()) {
    if (row.orderItem) ids.add(row.orderItem.id)
    for (const line of row.lines) ids.add(line.id)
    if (row.ordered) for (const l of row.ordered) ids.add(l.item.id)
  }
  return ids
}

// Counter stock is the only sellable pool. Satellite stock moves at its own carrying cost.
export function warehouses(history: Entry[]) {
  const bins = new Map<string, WarehouseBalance>()
  for (const e of history) applyTransferToBins(bins, e)
  return bins
}
export function operation(
  history: Entry[],
  items: Item[],
  role: string,
  cashier: string,
  body: Record<string, unknown>,
  supplier?: { name: string; id: string },
  options?: { state?: LedgerState; actorId?: string },
): Entry {
  rejectClientDate(body)
  const kind = body.kind as Action
  check(
    typeof kind === 'string' && Object.hasOwn(actions, kind) && permitted(role, kind),
    'Operation not permitted.',
  )
  const state = options?.state ?? buildLedgerState(history)
  const docs = state.docs
  const bins = state.bins
  const actorId = options?.actorId
  const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
  check(reason.length <= 160, 'Reference too long.')
  const now = new Date().toISOString()
  const nowDay = ledgerDate.format(new Date(now))
  check(!state.through || nowDay > state.through, 'Financial year is closed.')
  const entry: Entry = {
    kind,
    ...(actorId ? { actorId } : {}),
    number: `${prefixes[kind]}-${String(state.count + 1).padStart(6, '0')}`,
    date: now,
    cashier,
    customer: '',
    studentId: '',
    reason,
    lines: [],
    total: 0,
    paid: 0,
    due: 0,
    tax: 0,
    payments: {},
    journal: {},
  }
  const method = body.method
  function payment(n: number, direction: number) {
    check(method === 'Cash' || method === 'UPI' || method === 'Card', 'Choose payment mode.')
    entry.payments[method] = n
    entry.paid = n
    entry.journal[method === 'Cash' ? 'Cash' : 'Bank'] = direction * n
  }
  function amountDue(max: number) {
    const n = body.amount
    check(
      typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && n <= max,
      'Check the amount against the remaining balance.',
    )
    return n
  }
  function units(max: number) {
    const n = body.units
    check(
      typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= max,
      'Check the quantity against the outstanding units.',
    )
    return n
  }
  if (kind === 'advance' || kind === 'pay') {
    // Legacy payments had free-text notes. New server requests require a voucher ID.
    if (body.paymentRef !== undefined) {
      const ref = typeof body.paymentRef === 'string' ? body.paymentRef.trim().toUpperCase() : ''
      check(
        /^[A-Z0-9][A-Z0-9./_-]{2,79}$/.test(ref) && !state.paymentRefs.has(ref),
        'Enter a unique payment reference (3–80 characters).',
      )
      entry.paymentRef = ref
    }
  }
  if (kind === 'transfer') {
    const item = items.find((i) => i.id === body.item)
    const location = typeof body.location === 'string' ? body.location.trim().toUpperCase() : ''
    check(
      item && /^[A-Z0-9][A-Z0-9 _-]{0,39}$/.test(location) && location !== 'COUNTER',
      'Choose a product and a storage location other than Counter.',
    )
    entry.location = location
    entry.inbound = body.inbound === true
    check(entry.inbound || item.active !== false, 'Cannot transfer an archived product out of Counter.')
    entry.orderItem = item
    entry.customer = entry.inbound ? location + ' → Counter' : 'Counter → ' + location
    entry.units = units(
      Math.min(
        9999,
        entry.inbound ? (bins.get(location + ':' + item.id)?.qty ?? 0) : item.qty,
      ),
    )
  } else if (kind === 'kit') {
    check(
      reason &&
        !state.kitNames.has(reason.toLowerCase()) &&
        Array.isArray(body.ordered) &&
        body.ordered.length >= 2 &&
        body.ordered.length <= 50,
      'Enter a unique kit name and 2–50 components.',
    )
    const seen = new Set<string>()
    entry.components = body.ordered.map((l) => {
      const component = items.find((i) => i.id === l?.id)
      check(
        component &&
          component.active !== false &&
          !seen.has(l.id) &&
          Number.isInteger(l.units) &&
          l.units > 0 &&
          l.units <= 9999,
        'Check kit components.',
      )
      seen.add(l.id)
      return { id: l.id, units: l.units }
    })
  } else if (kind === 'advance') {
    check(supplier && entry.paymentRef, 'Choose a supplier and payment reference.')
    entry.supplier = supplier.id
    entry.customer = supplier.name
    entry.credit = entry.total = amountDue(9999999999)
    payment(entry.total, -1)
    entry.journal['Supplier advances'] = entry.total
  } else if (kind === 'order') {
    check(
      supplier && Array.isArray(body.ordered) && body.ordered.length && body.ordered.length <= 50,
      'Select a supplier and 1–50 products.',
    )
    const seen = new Set<string>()
    entry.ordered = body.ordered.map((row) => {
      const item = items.find((i) => i.id === row?.id)
      check(
        item &&
          item.active !== false &&
          !seen.has(item.id) &&
          item.cost > 0 &&
          item.cost === row.cost &&
          Number.isInteger(row.units) &&
          row.units > 0 &&
          row.units <= 9999,
        'Check quantities, current prices and duplicate products.',
      )
      seen.add(item.id)
      return { item, units: row.units, open: row.units }
    })
    entry.units = entry.ordered.reduce((n, l) => n + l.units, 0)
    entry.customer = supplier.name
    entry.supplier = supplier.id
    entry.total = entry.ordered.reduce((n, l) => n + l.item.cost * l.units, 0)
  } else if (kind === 'count' || kind === 'damage') {
    const item = items.find((i) => i.id === body.item)
    check(
      item &&
        item.qty === body.expectedQty &&
        item.value === body.expectedValue &&
        item.cost === body.cost &&
        reason,
      'Check stock and provide a reason.',
    )
    const qty = kind === 'damage' ? item.qty - units(item.qty) : body.units
    check(
      typeof qty === 'number' &&
        Number.isInteger(qty) &&
        qty >= 0 &&
        qty <= 1000000 &&
        qty !== item.qty,
      'Enter a changed count between 0 and 1,000,000.',
    )
    const movement = qty - item.qty
    const delta =
      movement > 0
        ? movement * item.cost
        : -Number(
            (BigInt(item.value) * BigInt(-movement) + BigInt(Math.floor(item.qty / 2))) /
              BigInt(item.qty),
          )
    check(item.value + delta <= 900000000000, 'Stock limit exceeded.')
    entry.total = Math.abs(delta)
    entry.lines = [
      {
        ...item,
        qty,
        value: item.value + delta,
        movement,
        units: Math.abs(movement),
        amount: entry.total,
        tax: 0,
      },
    ]
    entry.journal = {
      Inventory: delta,
      [kind === 'damage' ? 'Damage loss' : 'Count variance']: -delta,
    }
  } else if (kind === 'close') {
    check(
      typeof body.through === 'string' && reason,
      'Select a year end and provide the approval reference.',
    )
    entry.through = body.through
    entry.customer = 'Through ' + body.through
    statements(history)
    const nextState = cloneLedgerState(state)
    applyLedgerEntry(nextState, entry)
    finalizeLedgerState(nextState)
  } else if (kind === 'expense' || kind === 'request') {
    check(
      reason && typeof body.payee === 'string' && body.payee.trim() && body.payee.length <= 120,
      'Enter a payee and expense category.',
    )
    check(
      body.category === undefined ||
        (typeof body.category === 'string' && body.category.trim() && body.category.length <= 60),
      'Check expense category.',
    )
    entry.category = typeof body.category === 'string' ? body.category.trim() : 'General'
    entry.customer = body.payee.trim()
    entry.total = amountDue(9999999999)
    if (kind === 'expense') {
      payment(entry.total, -1)
      entry.journal.Expenses = entry.total
    }
  } else {
    const src = docs.get(String(body.source))
    check(src, 'Choose a source document.')
    entry.source = src.number
    entry.customer = src.customer
    entry.studentId = src.studentId
    if (src.supplier) entry.supplier = src.supplier
    const left = src.remaining || 0
    check(
      body.expectedRemaining === left,
      'The document balance changed. Reopen the register and review it again.',
    )
    if (kind === 'dispatch' || kind === 'arrival') {
      const dispatch = kind === 'dispatch'
      const item = items.find((i) => i.id === src.orderItem?.id)
      check(
        item && left === 1 && src.kind === (dispatch ? 'transfer' : 'dispatch'),
        'Select a pending transfer.',
      )
      const n = src.units!
      entry.location = src.location
      entry.inbound = src.inbound
      entry.orderItem = item
      entry.units = n
      const remote = dispatch === src.inbound
      const pool = remote ? bins.get(src.location + ':' + item.id) : item
      if (dispatch) {
        check(
          !isSameActor(src, actorId, cashier),
          'You cannot approve and dispatch your own transfer request.',
        )
        check(pool && pool.qty >= n, 'Insufficient stock at source.')
        entry.total = Math.round((pool.value * n) / pool.qty)
      } else entry.total = src.total
      const sign = dispatch ? -1 : 1
      entry.journal = {
        'In transit': -sign * entry.total,
        [remote ? 'Warehouse' : 'Inventory']: sign * entry.total,
      }
      if (!remote) {
        const qty = item.qty + sign * n,
          value = item.value + sign * entry.total
        check(qty <= 1000000 && value <= 900000000000, 'Destination limit exceeded.')
        entry.lines = [
          { ...item, qty, value, movement: sign * n, units: n, tax: 0, amount: entry.total },
        ]
      }
    } else if (kind === 'apply' || kind === 'redeem') {
      const credit = docs.get(String(body.applied))
      const supplierSide = kind === 'apply'
      check(
        credit &&
          credit.credit &&
          credit.credit === body.expectedCredit &&
          (supplierSide
            ? src.kind === 'invoice' &&
              src.supplier &&
              credit.supplier === src.supplier &&
              ['advance', 'debit'].includes(credit.kind)
            : src.kind === 'sale' &&
              src.studentId &&
              src.studentId === credit.studentId &&
              credit.kind === 'refund'),
        'Choose current credit for this party.',
      )
      entry.applied = credit.number
      entry.total = amountDue(Math.min(left, credit.credit))
      entry.due = left - entry.total
      entry.journal = supplierSide
        ? { Payables: entry.total, 'Supplier advances': -entry.total }
        : { 'Store credit': entry.total, Receivables: -entry.total }
    } else if (kind === 'debit') {
      const product = items.find((i) => i.id === src.orderItem?.id)
      check(
        src.kind === 'invoice' &&
          product &&
          reason &&
          body.expectedReturned === (src.returned ?? 0),
        'Review supplier invoice, prior returns and reason.',
      )
      const n = units(Math.min(product.qty, src.units! - (src.returned ?? 0)))
      const value = Math.round((product.value * n) / product.qty)
      entry.units = n
      entry.total = n * src.orderItem!.cost
      const offset = Math.min(left, entry.total)
      entry.credit = entry.total - offset
      entry.due = left - offset
      entry.lines = [
        {
          ...product,
          qty: product.qty - n,
          value: product.value - value,
          units: n,
          movement: -n,
          amount: entry.total,
          tax: 0,
        },
      ]
      entry.journal = {
        Payables: offset,
        'Supplier advances': entry.credit,
        Inventory: -value,
        'Purchase variance': value - entry.total,
      }
    } else if (kind === 'approve') {
      check(src.kind === 'order' && !src.approved, 'Select an unapproved order.')
      check(
        !isSameActor(src, actorId, cashier),
        'You cannot approve your own purchase order.',
      )
    } else if (kind === 'collect' || kind === 'pay') {
      const incoming = kind === 'collect'
      check(src.kind === (incoming ? 'sale' : 'invoice'), 'Invalid invoice.')
      entry.total = amountDue(left)
      entry.due = left - entry.total
      payment(entry.total, incoming ? 1 : -1)
      entry.journal[incoming ? 'Receivables' : 'Payables'] = incoming ? -entry.total : entry.total
    } else if (kind === 'receive' || kind === 'invoice') {
      const receiving = kind === 'receive'
      check(
        src.kind === (receiving ? 'order' : 'receive') && (!receiving || src.approved),
        'Invalid purchase reference.',
      )
      const row = src.ordered?.find((l) => l.item.id === body.item)
      const product = receiving ? row?.item : src.orderItem
      check(product, 'Choose an ordered product.')
      entry.orderItem = product
      entry.units = units(row?.open ?? left)
      if (receiving) {
        const damaged = body.damaged ?? 0,
          short = body.short ?? 0
        check(
          typeof damaged === 'number' &&
            typeof short === 'number' &&
            Number.isInteger(damaged) &&
            Number.isInteger(short) &&
            damaged >= 0 &&
            short >= 0 &&
            damaged + short + entry.units <= row!.open,
          'Check shortages and damaged units.',
        )
        entry.damaged = damaged
        entry.short = short
      }
      entry.total = entry.units * product.cost
      if (receiving) {
        const current = items.find((i) => i.id === product.id)
        check(
          current &&
            current.qty + entry.units <= 1000000 &&
            current.value + entry.total <= 900000000000,
          'Unavailable item or stock limit exceeded.',
        )
        entry.lines = [
          {
            ...product,
            amount: entry.total,
            tax: 0,
            units: entry.units,
            movement: entry.units,
            qty: current.qty + entry.units,
            value: current.value + entry.total,
          },
        ]
        entry.journal = { Inventory: entry.total, 'Uninvoiced receipts': -entry.total }
      } else {
        const ref = reason.toUpperCase()
        check(
          ref && !state.vendorInvoices.has(`${src.supplier}\0${ref}`),
          'Enter a unique supplier invoice number.',
        )
        entry.vendorNumber = ref
        entry.due = entry.total
        entry.journal = { 'Uninvoiced receipts': entry.total, Payables: -entry.total }
      }
    } else if (kind === 'authorize') {
      check(
        src.kind === 'request' && left > 0 && reason,
        'Select an unpaid request and provide an approval reference.',
      )
      check(
        !isSameActor(src, actorId, cashier),
        'You cannot approve and pay your own expense request.',
      )
      entry.category = src.category ?? 'General'
      entry.total = left
      payment(left, -1)
      entry.journal.Expenses = left
    } else if (kind === 'reverse') {
      check(
        ['expense', 'authorize'].includes(src.kind) && left > 0 && reason,
        'Choose an unreversed expense and enter a reason.',
      )
      entry.total = left
      entry.category = src.category ?? 'General'
      entry.journal = Object.fromEntries(Object.entries(src.journal).map(([k, n]) => [k, -n]))
    } else {
      check(
        src.kind === 'sale' &&
          reason &&
          Array.isArray(body.credits) &&
          body.credits.length &&
          body.credits.length <= 50,
        'Select items and enter a reason.',
      )
      const seen = new Set<string>()
      entry.discarded = body.discarded === true
      let restored = 0
      entry.lines = body.credits.map((row) => {
        const current = items.find((i) => i.id === row?.id)
        const state = src.returns?.find((l) => l.id === row?.id)
        check(
          current && state && state.units === row.expectedReturned && !seen.has(current.id),
          'Return changed or duplicate product. Refresh and review.',
        )
        seen.add(current.id)
        const { restored: value, ...line } = creditLine(src, current.id, row.units)
        check(
          entry.discarded ||
            (current.qty + line.units <= 1000000 && current.value + value <= 900000000000),
          'Cannot restore this stock.',
        )
        entry.total += line.amount
        entry.tax += line.tax
        restored += value
        if (entry.discarded) return { ...line, movement: 0, qty: current.qty, value: current.value }
        return { ...line, qty: current.qty + line.units, value: current.value + value }
      })
      const cancelled = Math.min(left, entry.total)
      entry.due = left - cancelled
      entry.journal = {
        Sales: entry.total - entry.tax,
        'GST payable': entry.tax,
        Receivables: -cancelled,
        Inventory: entry.discarded ? 0 : restored,
        'Damage loss': entry.discarded ? restored : 0,
        'Cost of goods sold': -restored,
      }
      if (method === 'Store credit') {
        check(
          src.studentId && entry.total > cancelled,
          'Store credit requires a student and a refundable amount.',
        )
        entry.credit = entry.total - cancelled
        entry.journal['Store credit'] = -entry.credit
      } else if (entry.total > cancelled) payment(entry.total - cancelled, -1)
    }
  }
  check(
    entry.total <= 9999999999 && Object.values(entry.journal).reduce((s, n) => s + n, 0) === 0,
    'Transaction exceeds limits or does not balance.',
  )
  return entry
}

export function statements(entries: Entry[]) {
  const totals = new Map<string, number>()
  for (const e of entries)
    for (const [k, n] of Object.entries(e.journal)) {
      const sum = (totals.get(k) ?? 0) + n
      check(Number.isSafeInteger(sum), 'Account balance exceeds supported range.')
      totals.set(k, sum)
    }
  const get = (k: string) => totals.get(k) ?? 0
  const netSales = 0 - get('Sales')
  const gross = netSales - get('Cost of goods sold')
  const profit =
    gross - get('Expenses') - get('Damage loss') - get('Count variance') - get('Purchase variance')
  const assets =
    get('Warehouse') +
    get('In transit') +
    get('Cash') +
    get('Bank') +
    get('Inventory') +
    get('Receivables') +
    get('Supplier advances')
  const liabilities =
    0 - get('Payables') - get('GST payable') - get('Uninvoiced receipts') - get('Store credit')
  const equity = profit - get('Stock adjustment')
  check(assets === liabilities + equity, 'Balance sheet discrepancy.')
  return {
    totals,
    profit,
    income: {
      'Net sales': netSales,
      'Cost of goods sold': get('Cost of goods sold'),
      'Gross profit': gross,
      Expenses: get('Expenses'),
      'Damage loss': get('Damage loss'),
      'Count variance': get('Count variance'),
      'Purchase variance': get('Purchase variance'),
      'Net profit': profit,
    },
    balance: {
      Warehouse: get('Warehouse'),
      'In transit': get('In transit'),
      Cash: get('Cash'),
      Bank: get('Bank'),
      Inventory: get('Inventory'),
      Receivables: get('Receivables'),
      'Supplier advances': get('Supplier advances'),
      'Total assets': assets,
      'Store credit': 0 - get('Store credit'),
      Payables: 0 - get('Payables'),
      'GST payable': 0 - get('GST payable'),
      'Uninvoiced receipts': 0 - get('Uninvoiced receipts'),
      'Total liabilities': liabilities,
      'Stock adjustment reserve': 0 - get('Stock adjustment'),
      'Cumulative earnings': profit,
      'Liabilities and equity': liabilities + equity,
    },
  }
}
