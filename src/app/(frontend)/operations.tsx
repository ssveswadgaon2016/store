import { useState, useEffect, type FormEvent } from 'react'
import {
  actions,
  warehouses,
  stock,
  creditLine,
  isSameActor,
  permitted,
  finance,
  purchasing,
  sales,
  type Action,
  type Entry,
  type Snapshot,
} from '@/lib/billing'
import { parsePaise, rupees } from '@/lib/store-model'
import Icon from './store-icons'

export const areas = {
  purchases: 'Purchases',
  adjustments: 'Counts & damage',
  collections: 'Collections',
  returns: 'Returns',
  expenses: 'Expenses',
  finance: 'Finance & accounts',
}
type Area = keyof typeof areas
export function accessArea(role: string, key: string) {
  if (key === 'adjustments') return stock(role)
  if (key === 'purchases') return purchasing(role) || finance(role)
  if (key === 'collections') return sales(role)
  if (key === 'returns') return permitted(role, 'refund')
  return (key === 'expenses' || key === 'finance') && finance(role)
}
const options: Record<Area, Action[]> = {
  adjustments: ['count', 'damage', 'kit', 'transfer', 'dispatch', 'arrival'],
  purchases: ['order', 'approve', 'receive', 'invoice', 'pay', 'advance', 'apply', 'debit'],
  collections: ['collect', 'redeem'],
  returns: ['refund'],
  expenses: ['request', 'authorize', 'expense', 'reverse'],
  finance: ['close'],
}
const sourceKind = {
  transfer: '',
  dispatch: 'transfer',
  arrival: 'dispatch',
  kit: '',
  advance: '',
  apply: 'invoice',
  debit: 'invoice',
  redeem: 'sale',
  order: '',
  approve: 'order',
  count: '',
  damage: '',
  receive: 'order',
  invoice: 'receive',
  pay: 'invoice',
  collect: 'sale',
  refund: 'sale',
  close: '',
  request: '',
  authorize: 'request',
  expense: '',
  reverse: 'expense',
}
const names = {
  ...actions,
  collect: 'Payment receipt',
  refund: 'Credit note',
  sale: 'Sales invoice',
  stock: 'Stock addition',
}
const field =
  'mt-1 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal text-slate-900 disabled:bg-slate-50'
const card = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm'
const btn =
  'inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50'
const primary =
  'rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50'
const timestamp = (e: Entry) =>
  new Date(e.date).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  })
type Props = {
  area: Area
  role: string
  userId?: string
  userName: string
  data: Snapshot
  store: <T>(key: string, query?: string, request?: { body: unknown }) => Promise<T>
  onQuery: (queryString: string) => void
  reload: () => void
}
export default function Operations({
  area,
  role,
  userId,
  userName,
  data,
  store,
  onQuery,
  reload,
}: Props) {
  const { items, history } = data
  const openPool = data.openDocs ?? history
  const choices = options[area].filter((k) => permitted(role, k))
  const [action, choose] = useState<Action | null>(null),
    [source, select] = useState(''),
    [itemId, pick] = useState(''),
    [unitText, quantity] = useState('1')
  const [suppliers, list] = useState<{ id: string; name: string; code: string }[]>([]),
    [error, fail] = useState(''),
    [busy, wait] = useState(false),
    [pending, review] = useState<Record<string, unknown> | null>(null)
  const [query, search] = useState(''),
    [from, start] = useState(''),
    [to, end] = useState(''),
    [selected, show] = useState<Entry | null>(null)
  const [openOnly, filter] = useState(area === 'collections')
  const [quantities, edit] = useState<Record<string, number>>({})
  const [appliedRef, setAppliedRef] = useState('')
  const [historyPage, setHistoryPage] = useState(1)
  const [movementPage, setMovementPage] = useState(1)
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    const p = new URLSearchParams({
      historyPage: String(historyPage),
      historyLimit: '25',
      movementPage: String(movementPage),
      movementLimit: '25',
    })
    if (query.trim()) p.set('q', query.trim())
    if (from) p.set('from', from)
    if (to) p.set('to', to)
    if (openOnly) p.set('openOnly', '1')
    onQuery(p.toString())
  }, [query, from, to, openOnly, historyPage, movementPage, onQuery])

  const candidates = openPool.filter(
    (e) =>
      action &&
      (e.kind === sourceKind[action] || (action === 'reverse' && e.kind === 'authorize')) &&
      (action === 'debit'
        ? e.units! > (e.returned ?? 0)
        : action === 'refund'
          ? e.lines.some((l) => l.units > (e.returns?.find((r) => r.id === l.id)?.units ?? 0))
          : action === 'approve'
            ? !e.approved
            : action === 'receive'
              ? e.approved && e.remaining
              : e.remaining),
  )
  const original = candidates.find((e) => e.number === source)
  const selfApproval =
    Boolean(original && action && ['approve', 'dispatch', 'authorize'].includes(action)) &&
    isSameActor(original!, userId, userName)
  const receiptLine = original?.ordered?.find((l) => l.item.id === itemId)
  const product = receiptLine?.item || items.find((i) => i.id === itemId) || original?.orderItem
  const adjustment = action === 'count' || action === 'damage'
  const counted =
    action === 'transfer' ||
    action === 'debit' ||
    adjustment ||
    action === 'receive' ||
    action === 'invoice'
  const ordered = items
    .filter((i) => i.active !== false && quantities[i.id] > 0)
    .map((i) => ({ id: i.id, cost: i.cost, units: quantities[i.id] }))
  const credits = (original?.returns || [])
    .filter((l) => quantities[l.id] > 0)
    .map((l) => ({ id: l.id, units: quantities[l.id], expectedReturned: l.units }))
  const credit = credits.reduce((sum, l) => {
    const max = original!.lines.find((i) => i.id === l.id)!.units - l.expectedReturned
    return (
      sum +
      (Number.isInteger(l.units) && l.units <= max
        ? creditLine(original!, l.id, l.units).amount
        : 0)
    )
  }, 0)
  const eligibleCredits = openPool.filter(
    (e) =>
      e.credit &&
      (action === 'apply'
        ? e.supplier && e.supplier === original?.supplier
        : e.studentId && e.studentId === original?.studentId),
  )
  const selectedCredit = eligibleCredits.find((e) => e.number === appliedRef)
  const rows = history
  const reports = data.reports
  const storageBins =
    data.warehouses ??
    Array.from(warehouses(history.slice().reverse()).values()).filter(
      (b) => b.qty > 0 || b.value > 0,
    )
  const inTransitRows =
    data.inTransit ?? history.filter((e) => e.kind === 'dispatch' && e.remaining)
  const closedThrough = reports?.closedThrough ?? data.closedThrough ?? ''

  useEffect(() => {
    if (action !== 'order' && action !== 'advance') return
    let live = true
    async function load() {
      const all: typeof suppliers = []
      for (let page = 1; ; page++) {
        const result = await store<{ rows: typeof suppliers; pages: number }>(
          'suppliers',
          `?status=active&options=1&page=${page}`,
        )
        all.push(...result.rows)
        if (page >= result.pages || !live) break
      }
      if (live) list(all)
    }
    load().catch((e) => {
      if (live) fail(e.message)
    })
    return () => {
      live = false
    }
  }, [action, store])

  function reset(next: Action | null) {
    edit({})
    choose(next)
    select('')
    pick('')
    setAppliedRef('')
    quantity('1')
    review(null)
    fail('')
    show(null)
  }

  async function downloadCsv() {
    setExporting(true)
    fail('')
    try {
      const p = new URLSearchParams({ area, export: 'csv' })
      if (query.trim()) p.set('q', query.trim())
      if (from) p.set('from', from)
      if (to) p.set('to', to)
      if (openOnly) p.set('openOnly', '1')
      const response = await fetch(`/store-api/counter?${p}`, { cache: 'no-store' })
      if (!response.ok) {
        const body = await response.json().catch(() => ({}))
        throw new Error(body.message ?? 'Could not export register.')
      }
      const blob = await response.blob()
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = 'store-register.csv'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      setExporting(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    fail('')
    if (!pending) {
      const values = Object.fromEntries(new FormData(event.currentTarget))
      if (selfApproval) {
        fail('You cannot approve your own entry. Another authorised staff member must approve it.')
        return
      }
      if (action === 'close') {
        const throughVal = String(values.through ?? '')
        if (!/^20\d{2}-03-31$/.test(throughVal)) {
          fail('Financial year end must be 31 March (YYYY-03-31).')
          return
        }
        if (closedThrough && throughVal <= closedThrough) {
          fail(`Select a year end later than ${closedThrough}.`)
          return
        }
      }
      if (
        (action === 'order' && !ordered.length) ||
        (action === 'kit' && ordered.length < 2) ||
        (action === 'refund' && !credits.length)
      ) {
        fail(
          action === 'kit'
            ? 'Enter quantities for at least 2 active components.'
            : 'Enter at least one quantity.',
        )
        return
      }
      review({
        ...values,
        inbound: values.inbound === 'on',
        ...(action === 'debit' ? { expectedReturned: original?.returned ?? 0 } : {}),
        ...(action === 'apply' || action === 'redeem'
          ? { expectedCredit: openPool.find((e) => e.number === values.applied)?.credit }
          : {}),
        ...(action === 'refund' ? { discarded: values.discarded === 'on' } : {}),
        ...(action === 'order' || action === 'kit'
          ? { ordered }
          : action === 'refund'
            ? { credits }
            : adjustment
              ? { expectedQty: product?.qty, expectedValue: product?.value }
              : {}),
        ...(action === 'receive'
          ? { damaged: Number(values.damaged), short: Number(values.short) }
          : {}),
        kind: action,
        source,
        expectedRemaining: original?.remaining,
        key: crypto.randomUUID(),
        units: Number(unitText),
        item: itemId,
        cost: product?.cost,
        amount: parsePaise(String(values.amount || '0')),
      })
      return
    }
    wait(true)
    try {
      const result = await store<Entry>('counter', '', { body: pending })
      reset(null)
      show(result)
      reload()
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }

  return (
    <div className="space-y-5 text-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-[27px] font-bold tracking-tight">{areas[area]}</h1>
          {area === 'finance' && closedThrough && (
            <p className="mt-1 text-xs font-medium text-amber-800">
              Closed through {closedThrough} (IST) — earlier postings are locked.
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {choices.map((k, i) => (
            <button
              className={i ? btn : primary}
              disabled={!!action}
              key={k}
              onClick={() => reset(k)}
            >
              {actions[k]}
            </button>
          ))}
        </div>
      </div>
      {area === 'adjustments' && (
        <section className={card + ' print:hidden'}>
          <h2 className="font-semibold">Storage & transit</h2>
          <p className="mb-3 text-sm text-slate-500">
            Only confirmed counter stock is available for sale.
          </p>
          {storageBins.length === 0 && inTransitRows.length === 0 && (
            <p className="text-sm text-slate-500">No satellite storage or in-transit stock.</p>
          )}
          {storageBins.map((b) => (
            <p className="text-sm" key={b.location + b.item.id}>
              {b.location} · {b.item.sku} · {b.qty} units · {rupees(b.value)}
            </p>
          ))}
          {inTransitRows.map((e) => (
            <p key={e.number} className="text-sm text-amber-800">
              In transit · {e.customer} · {e.orderItem?.sku} × {e.units}
            </p>
          ))}
        </section>
      )}
      {action && (
        <form key={action} className={card + ' print:hidden'} onSubmit={submit}>
          <h2 className="mb-4 text-lg font-semibold">
            {pending ? 'Confirm: ' : ''}
            {actions[action]}
          </h2>
          <fieldset
            disabled={busy || !!pending}
            className="grid gap-4 text-sm font-medium text-slate-600 sm:grid-cols-2"
          >
            {(action === 'order' || action === 'advance') && (
              <label>
                Supplier
                <select name="supplier" className={field} required defaultValue="">
                  <option value="">Select supplier</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} · {s.code}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {(action === 'kit' || action === 'order') && (
              <div className="sm:col-span-2 space-y-2">
                <p>
                  {action === 'kit'
                    ? 'Component quantities per kit (active items)'
                    : 'Order quantities · catalogue cost (active items)'}
                </p>
                <div className="max-h-64 overflow-auto divide-y divide-slate-100">
                  {items
                    .filter((i) => i.active !== false && (action === 'kit' || i.cost > 0))
                    .map((i) => (
                      <label className="flex items-center justify-between gap-3 py-1" key={i.id}>
                        {i.sku} · {i.name} · {rupees(i.cost)}
                        <input
                          type="number"
                          min="0"
                          max="9999"
                          placeholder="0"
                          className={field + ' max-w-24'}
                          onChange={(e) =>
                            edit({ ...quantities, [i.id]: Number(e.target.value) })
                          }
                        />
                      </label>
                    ))}
                </div>
                <p>
                  {ordered.length} products ·{' '}
                  {rupees(ordered.reduce((n, l) => n + l.cost * l.units, 0))}
                  {action === 'order' ? ' · Requires separate approver' : ' cost per kit'}
                </p>
              </div>
            )}
            {sourceKind[action] && (
              <label className="sm:col-span-2">
                Source document
                <select
                  className={field}
                  value={source}
                  onChange={(e) => {
                    select(e.target.value)
                    edit({})
                    pick('')
                    setAppliedRef('')
                    quantity('1')
                  }}
                  required
                >
                  <option value="">
                    {candidates.length ? 'Select document' : 'No eligible documents'}
                  </option>
                  {candidates.map((e) => {
                    const ownEntry =
                      ['approve', 'dispatch', 'authorize'].includes(action) &&
                      isSameActor(e, userId, userName)
                    return (
                      <option key={e.number} value={e.number} disabled={ownEntry}>
                        {e.number} · {e.customer} ·{' '}
                        {action === 'dispatch' || action === 'arrival'
                          ? `${e.orderItem?.sku} × ${e.units}`
                          : action === 'debit'
                            ? `${e.orderItem?.sku} · ${e.units! - (e.returned ?? 0)} returnable`
                            : counted
                              ? `${e.orderItem?.name || 'Open'} · ${e.remaining} units`
                              : rupees(
                                  action === 'refund' || action === 'approve'
                                    ? e.total
                                    : e.remaining || 0,
                                )}
                        {ownEntry ? ' (your entry — needs another approver)' : ''}
                      </option>
                    )
                  })}
                </select>
              </label>
            )}
            {action === 'approve' && original && (
              <div className="sm:col-span-2 text-xs text-slate-600">
                <p className="mb-1 font-semibold">Requested by {original.cashier}</p>
                {original.ordered?.map((l) => (
                  <p key={l.item.id}>
                    {l.item.sku} · {l.item.name} × {l.units} · {rupees(l.units * l.item.cost)}
                  </p>
                ))}
              </div>
            )}
            {action === 'transfer' && (
              <>
                <label>
                  Storage location
                  <input
                    name="location"
                    required
                    maxLength={40}
                    className={field}
                    placeholder="e.g. North storeroom"
                  />
                </label>
                <label className="self-center">
                  <input name="inbound" type="checkbox" /> Return from storage to counter
                </label>
              </>
            )}
            {(adjustment || action === 'transfer' || action === 'receive') && (
              <label>
                Product
                <select
                  className={field}
                  required
                  value={itemId}
                  onChange={(e) => pick(e.target.value)}
                >
                  <option value="">Choose product</option>
                  {adjustment || action === 'transfer'
                    ? items.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.sku} · {i.name} · {i.qty} on hand
                          {i.active === false ? ' (archived)' : ''}
                        </option>
                      ))
                    : original?.ordered
                        ?.filter((l) => l.open)
                        .map((l) => (
                          <option key={l.item.id} value={l.item.id}>
                            {l.item.sku} · {l.item.name} · {l.open} open
                          </option>
                        ))}
                </select>
              </label>
            )}
            {action === 'refund' && original && (
              <div key={source} className="sm:col-span-2 divide-y divide-slate-100">
                {original.lines.map((l) => {
                  const open = l.units - (original.returns?.find((r) => r.id === l.id)?.units || 0)
                  return (
                    open > 0 && (
                      <label key={l.id} className="flex items-center justify-between gap-3 py-1">
                        {l.sku} · {l.name} · {open} returnable
                        <input
                          className={field + ' max-w-24'}
                          type="number"
                          min="0"
                          max={open}
                          placeholder="0"
                          onChange={(e) => edit({ ...quantities, [l.id]: Number(e.target.value) })}
                        />
                      </label>
                    )
                  )
                })}
              </div>
            )}
            {action === 'receive' &&
              ['damaged', 'short'].map((fieldName) => (
                <label key={fieldName}>
                  {fieldName === 'short' ? 'Short units' : 'Rejected for damage'}
                  <input
                    name={fieldName}
                    className={field}
                    type="number"
                    min="0"
                    defaultValue="0"
                    max={receiptLine?.open}
                  />
                </label>
              ))}
            {counted && (
              <label>
                {action === 'transfer'
                  ? 'Transfer units'
                  : action === 'debit'
                    ? 'Units returned to supplier'
                    : action === 'count'
                      ? 'Actual units on hand'
                      : action === 'damage'
                        ? 'Damaged units'
                        : action === 'receive'
                          ? 'Accepted units only'
                          : 'Invoiced units'}
                <input
                  className={field}
                  type="number"
                  required
                  min={action === 'count' ? 0 : 1}
                  max={
                    action === 'debit'
                      ? (original?.units ?? 0) - (original?.returned ?? 0)
                      : action === 'count'
                        ? 1000000
                        : action === 'damage'
                          ? product?.qty
                          : (receiptLine?.open ?? original?.remaining ?? 9999)
                  }
                  value={unitText}
                  onChange={(e) => quantity(e.target.value)}
                />
              </label>
            )}
            {(action === 'pay' || action === 'advance') && (
              <label>
                Unique voucher / payment ID
                <input className={field} required name="paymentRef" minLength={3} maxLength={80} />
              </label>
            )}
            {(action === 'apply' || action === 'redeem') && (
              <label>
                Available credit
                <select
                  key={source}
                  className={field}
                  required
                  name="applied"
                  value={appliedRef}
                  onChange={(e) => setAppliedRef(e.target.value)}
                >
                  <option value="">Choose credit</option>
                  {eligibleCredits.map((e) => (
                    <option value={e.number} key={e.number}>
                      {e.number} · {rupees(e.credit!)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {action === 'refund' && (
              <label className="self-center">
                <input name="discarded" type="checkbox" /> Write off all selected units as damaged
                (no restock)
              </label>
            )}
            {action === 'close' && (
              <label>
                Financial year end (31 March)
                <input type="date" name="through" className={field} required />
                Closing locks all earlier posting dates. Confirm only after reconciliation.
              </label>
            )}
            {action === 'authorize' && original && (
              <p className="sm:col-span-2 text-xs text-slate-600">
                {original.category} · {original.reason} · Requested by {original.cashier}
              </p>
            )}
            {(action === 'request' || action === 'expense') && (
              <label>
                Expense category
                <input
                  required
                  name="category"
                  list="categories"
                  maxLength={60}
                  className={field}
                />
                <datalist id="categories">
                  {Object.keys(reports?.categories ?? {}).map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </label>
            )}
            {(action === 'request' || action === 'expense') && (
              <label>
                Payee
                <input required className={field} name="payee" maxLength={120} />
              </label>
            )}
            {['request', 'advance', 'apply', 'redeem', 'pay', 'collect', 'expense'].includes(
              action,
            ) && (
              <label>
                Amount (₹)
                <input
                  name="amount"
                  required
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={
                    (action === 'apply' || action === 'redeem'
                      ? Math.min(original?.remaining ?? 0, selectedCredit?.credit ?? original?.remaining ?? 0)
                      : (original?.remaining ?? 9999999999)) / 100
                  }
                  className={field}
                />
              </label>
            )}
            {['authorize', 'advance', 'pay', 'collect', 'expense', 'refund'].includes(action) && (
              <label>
                Payment method
                <select name="method" className={field}>
                  <option>Cash</option>
                  <option>UPI</option>
                  <option>Card</option>
                  {action === 'refund' && original?.studentId && <option>Store credit</option>}
                </select>
              </label>
            )}
            <label>
              {action === 'kit'
                ? 'Kit name'
                : action === 'invoice'
                  ? 'Supplier invoice number'
                  : action === 'expense' || action === 'request'
                    ? 'Description / reference'
                    : 'Reason / reference'}
              <input
                className={field}
                name="reason"
                maxLength={160}
                required={
                  adjustment ||
                  [
                    'request',
                    'authorize',
                    'close',
                    'kit',
                    'debit',
                    'invoice',
                    'expense',
                    'reverse',
                    'refund',
                  ].includes(action)
                }
              />
            </label>
          </fieldset>
          {counted && action !== 'transfer' && !adjustment && product && (
            <p className="mt-4 text-sm">
              {product.name} · {rupees(product.cost * Number(unitText))} at agreed cost
            </p>
          )}
          {action === 'refund' && original && (
            <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              Return value {rupees(credit)} · Cancel{' '}
              {rupees(Math.min(credit, original.remaining || 0))} due · Refund or credit{' '}
              {rupees(Math.max(0, credit - (original.remaining || 0)))}. No funds are transferred by
              this app.
            </p>
          )}
          {pending && (
            <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950">
              <p className="font-semibold">Review summary before posting</p>
              <p className="mt-1">
                Action: {actions[action]}
                {source ? ` · Source: ${source}` : ''}
                {typeof pending.amount === 'number' && pending.amount > 0
                  ? ` · Amount: ${rupees(pending.amount)}`
                  : ''}
                {pending.method ? ` · Method: ${String(pending.method)}` : ''}
                {pending.paymentRef ? ` · Voucher: ${String(pending.paymentRef)}` : ''}
                {pending.category ? ` · Category: ${String(pending.category)}` : ''}
                {pending.through ? ` · Year end: ${String(pending.through)}` : ''}
              </p>
            </div>
          )}
          {selfApproval && (
            <p role="alert" className="my-3 text-sm text-red-700">
              Maker/checker policy: you cannot approve your own entry.
            </p>
          )}
          {error && (
            <p role="alert" className="my-3 text-sm text-red-700">
              {error}
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              className={btn}
              onClick={() => (pending ? review(null) : reset(null))}
            >
              {pending ? 'Edit' : 'Cancel'}
            </button>
            <button className={primary} disabled={busy || selfApproval}>
              {busy ? 'Posting…' : pending ? 'Confirm posting' : 'Review'}
            </button>
          </div>
        </form>
      )}
      {selected && (
        <article className={card + ' text-sm'}>
          <div className="flex flex-wrap justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold">
                Campus Store · {names[selected.kind]} {selected.number}
              </h2>
              <p className="text-slate-500">
                {timestamp(selected)} IST · {selected.cashier}
              </p>
            </div>
            <div className="flex gap-2 print:hidden">
              <button className={btn} onClick={() => window.print()}>
                Print / PDF
              </button>
              <button className={btn} onClick={() => show(null)}>
                Close
              </button>
            </div>
          </div>
          <p className="mt-4">
            {[
              selected.customer,
              selected.source,
              selected.paymentRef,
              selected.applied,
              selected.category,
              selected.discarded ? 'Damaged · not restocked' : '',
              selected.reason,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {selected.ordered?.map((l) => (
            <p key={l.item.id}>
              {l.item.sku} · {l.item.name} × {l.units} · {rupees(l.units * l.item.cost)}
            </p>
          ))}
          {selected.kind === 'receive' && (
            <p>
              Rejected: {selected.damaged || 0} · Short: {selected.short || 0}
            </p>
          )}
          {!selected.ordered && selected.orderItem && !selected.lines.length && (
            <p>
              {selected.orderItem.name} × {selected.units}
            </p>
          )}
          {selected.lines.map((line) => (
            <p key={line.id}>
              {line.sku} · {line.name} × {line.units}
            </p>
          ))}
          <p className="mt-3 font-semibold">Document total: {rupees(selected.total)}</p>
          {Object.entries(selected.payments).map(([mode, n]) => (
            <p key={mode}>
              {mode}: {rupees(n)}
            </p>
          ))}
          {selected.components?.map((c) => (
            <p key={c.id}>
              {items.find((i) => i.id === c.id)?.name || c.id} × {c.units}
            </p>
          ))}
          {(selected.journal['Store credit'] ?? 0) < 0 && (
            <p>Store credit issued: {rupees(-selected.journal['Store credit'])}</p>
          )}
          {(selected.journal['Supplier advances'] ?? 0) > 0 && (
            <p>Supplier credit issued: {rupees(selected.journal['Supplier advances'])}</p>
          )}
          {['collect', 'pay', 'invoice', 'sale', 'apply', 'redeem', 'debit'].includes(
            selected.kind,
          ) && <p>Balance at posting: {rupees(selected.due)}</p>}
        </article>
      )}
      <div className={selected ? 'print:hidden space-y-5' : 'space-y-5'}>
        <div className="flex flex-wrap items-center gap-2 text-sm print:hidden">
          <input
            className={field + ' mt-0 max-w-64'}
            aria-label="Filter register"
            placeholder="Search documents or party"
            value={query}
            onChange={(e) => {
              search(e.target.value)
              setHistoryPage(1)
            }}
          />
          <input
            aria-label="Start date"
            className={field + ' mt-0 w-auto'}
            type="date"
            value={from}
            onChange={(e) => {
              start(e.target.value)
              setHistoryPage(1)
            }}
          />
          <span>to</span>
          <input
            aria-label="End date"
            className={field + ' mt-0 w-auto'}
            type="date"
            value={to}
            onChange={(e) => {
              end(e.target.value)
              setHistoryPage(1)
            }}
          />
          {area === 'collections' && (
            <label>
              <input
                type="checkbox"
                checked={openOnly}
                onChange={(e) => {
                  filter(e.target.checked)
                  setHistoryPage(1)
                }}
              />{' '}
              Outstanding only
            </label>
          )}
          <button
            className={btn + ' ml-auto'}
            disabled={exporting || (data.historyMeta?.total ?? rows.length) === 0}
            onClick={downloadCsv}
          >
            {exporting ? 'Exporting…' : 'Export CSV'}
          </button>
        </div>
        {area === 'finance' && reports && (
          <div className="grid gap-5 lg:grid-cols-2">
            {[
              {
                title: 'Profit & loss',
                period: `${from || 'Opening'} to ${to || 'today'}`,
                lines: reports.income,
              },
              { title: 'Balance sheet', period: `As of ${to || 'today'}`, lines: reports.balance },
            ].map(({ title, period, lines }) => (
              <section key={title} className={card}>
                <h2 className="font-semibold">{title}</h2>
                <p className="mb-3 text-xs text-slate-500">
                  {period} · All parties, irrespective of search
                </p>
                <dl className="divide-y divide-slate-100 text-sm tabular-nums">
                  {Object.entries(lines).map(([name, value]) => (
                    <div
                      key={name}
                      className={
                        'flex justify-between gap-2 py-2 ' +
                        (/profit|Total|Liabilities and/.test(name)
                          ? 'font-semibold text-blue-800'
                          : '')
                      }
                    >
                      <dt>{name}</dt>
                      <dd>{rupees(value)}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        )}
        {area === 'finance' && reports && (
          <section className={card}>
            <div className="flex flex-wrap justify-between gap-2">
              <h2 className="font-semibold">Trial balance · filtered activity</h2>
              <span className="text-sm">
                Net profit: <b>{rupees(reports.profit)}</b>
              </span>
            </div>
            <table className="mt-4 w-full text-right text-sm">
              <thead>
                <tr>
                  <th className="text-left">Account</th>
                  <th>Debit</th>
                  <th>Credit</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(reports.trial).map(([a, n]) => (
                  <tr className="border-t border-slate-100" key={a}>
                    <td className="py-2 text-left">{a}</td>
                    <td>{rupees(Math.max(0, n))}</td>
                    <td>{rupees(Math.max(0, -n))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
        <section className={card + ' overflow-auto'}>
          {area === 'purchases' && (reports?.suppliers.length ?? 0) > 0 && (
            <div className="mb-5 space-y-2 text-sm">
              <h2 className="font-semibold">Supplier movements · filtered period</h2>
              {reports!.suppliers.map((b) => (
                <p key={b.id}>
                  {b.name} · Payable {rupees(b.due)} · Credit {rupees(b.credit)} · Net due{' '}
                  {rupees(b.due - b.credit)}
                </p>
              ))}
            </div>
          )}
          {area === 'expenses' &&
            Object.entries(reports?.categories ?? {}).map(([c, n]) => (
              <p className="mb-2 text-sm" key={c}>
                {c} · {rupees(n)}
              </p>
            ))}
          {area === 'finance' && reports && (
            <details className="mb-5 text-sm">
              <summary>Opening and closing balances · debit positive, all parties</summary>
              {Object.entries(reports.closing).map(([a, n]) => (
                <p key={a} className="py-1">
                  {a}: {rupees(reports.opening[a] ?? 0)} → {rupees(n)}
                </p>
              ))}
            </details>
          )}
          {area === 'adjustments' && (
            <details className="mb-4 text-sm">
              <summary>
                Counter stock movements · newest first ({data.movementMeta?.total ?? data.movements?.length ?? 0})
              </summary>
              <table className="mt-3 w-full whitespace-nowrap text-left">
                <thead>
                  <tr>
                    {['Date (IST)', 'Document', 'SKU', 'Change', 'On hand', 'Value'].map((c) => (
                      <th className="pr-4" key={c}>
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.movements?.map((m, i) => (
                    <tr className="border-t border-slate-100" key={i}>
                      <td className="py-2 pr-4">
                        {new Date(m.date).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
                      </td>
                      <td>{m.number}</td>
                      <td>{m.sku}</td>
                      <td>{m.movement}</td>
                      <td>{m.qty}</td>
                      <td>{rupees(m.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.movementMeta && data.movementMeta.pages > 1 && (
                <div className="mt-3 flex items-center justify-between gap-2 text-xs text-slate-500">
                  <span>
                    Page {data.movementMeta.page} of {data.movementMeta.pages}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className={btn}
                      disabled={data.movementMeta.page <= 1}
                      onClick={() => setMovementPage((p) => p - 1)}
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      className={btn}
                      disabled={data.movementMeta.page >= data.movementMeta.pages}
                      onClick={() => setMovementPage((p) => p + 1)}
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </details>
          )}
          <h2 className="mb-4 font-semibold">
            Document register · {data.historyMeta?.total ?? rows.length}
          </h2>
          {rows.length ? (
            <table className="w-full whitespace-nowrap text-left text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  {['Document', 'Party', 'Reference', 'Total', 'Open'].map((h) => (
                    <th key={h} className="pb-3 pr-4">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr className="border-t border-slate-100" key={e.number}>
                    <td className="py-3 pr-4">
                      <button
                        className="font-medium text-blue-600"
                        onClick={() => {
                          show(e)
                          window.scrollTo(0, 0)
                        }}
                      >
                        {e.number} · {names[e.kind]}
                      </button>
                      <p className="text-xs text-slate-500">{timestamp(e)}</p>
                    </td>
                    <td className="pr-4">{e.customer}</td>
                    <td className="pr-4">{e.source || e.reason}</td>
                    <td className="pr-4">{rupees(e.total)}</td>
                    <td>
                      {e.kind === 'request' || e.kind === 'transfer' || e.kind === 'dispatch'
                        ? e.remaining
                          ? 'Pending'
                          : 'Complete'
                        : e.credit
                          ? `${rupees(e.credit)} credit`
                          : ['order', 'receive'].includes(e.kind)
                            ? e.kind === 'order' && !e.approved
                              ? 'Awaiting approval'
                              : `${e.remaining} units`
                            : ['sale', 'invoice'].includes(e.kind)
                              ? rupees(e.remaining || 0)
                              : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="grid justify-items-center gap-3 py-12 text-sm text-slate-500">
              <Icon name="sales" size={26} />
              No matching documents
            </div>
          )}
          {data.historyMeta && data.historyMeta.pages > 1 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-sm text-slate-500">
              <span>
                Page {data.historyMeta.page} of {data.historyMeta.pages} ({data.historyMeta.total} documents)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  className={btn}
                  disabled={data.historyMeta.page <= 1}
                  onClick={() => setHistoryPage((p) => p - 1)}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className={btn}
                  disabled={data.historyMeta.page >= data.historyMeta.pages}
                  onClick={() => setHistoryPage((p) => p + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
