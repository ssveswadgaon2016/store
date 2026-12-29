'use client'
import { useEffect, useState, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import {
  saleDocument,
  amount,
  isLowStock,
  sell,
  stock,
  sales,
  type Item,
  type Entry,
  type Snapshot,
} from '@/lib/billing'
import { can, parsePaise, rupees, type Module, type Role } from '@/lib/store-model'
import Icon from './store-icons'

import Operations, { areas, accessArea } from './operations'
export const sections = {
  ...areas,
  dashboard: 'Dashboard',
  pos: 'Point of Sale',
  sales: 'Sales',
  inventory: 'Inventory',
}
export type Section = keyof typeof sections
export function allowed(role: string, key: string) {
  return (
    accessArea(role, key) ||
    key === 'dashboard' ||
    (key === 'pos' && sell(role)) ||
    (key === 'sales' && sales(role)) ||
    (key === 'inventory' && (stock(role) || sell(role)))
  )
}
const panel = 'rounded-2xl border border-slate-200 bg-white shadow-[0_2px_5px_#1d385407]'
const btn =
  'inline-flex items-center justify-center gap-2 px-4 min-h-10 py-2 rounded-lg text-sm font-semibold disabled:opacity-50'
const blue = btn + ' bg-blue-600 text-white hover:bg-blue-700 shadow-sm'
const white = btn + ' border border-slate-200 bg-white hover:bg-slate-50'
const input =
  'min-w-0 w-full border border-slate-200 rounded-lg bg-white px-3 py-2.5 text-sm text-slate-800'
const ist = 'Asia/Kolkata'
const day = (date: string) => new Date(date).toLocaleDateString('en-CA', { timeZone: ist })
const time = (date: string) =>
  new Date(date).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: ist })
const money = (value: number) => rupees(value).replace(/\.00$/, '')
const tones = [
  'bg-blue-50 text-blue-600',
  'bg-emerald-50 text-emerald-600',
  'bg-violet-50 text-violet-600',
  'bg-orange-50 text-orange-600',
]
type Props = {
  view: Section
  user: { id?: string; role: Role; name: string } | null
  open: (key: Module | Section, q?: string, add?: boolean) => void
  login: () => void
  date: string
  store: <T>(key: string, query?: string, request?: { body: unknown }) => Promise<T>
}
export default function Counter({ view, user, open, login, date, store }: Props) {
  const [data, setData] = useState<Snapshot | null>(null),
    [dataView, setDataView] = useState<string>(''),
    [error, setError] = useState(''),
    [revision, refresh] = useState(0)
  const [query, search] = useState(''),
    [bill, show] = useState<Entry | null>(null),
    [filter, filterBy] = useState('')
  const [billsPage, setBillsPage] = useState(1)
  const [opsQuery, setOpsQuery] = useState('')
  const role = user?.role || ''
  const access = sales(role) || stock(role) || role === 'Purchase Manager'
  const handleOpsQuery = useCallback((qs: string) => setOpsQuery(qs), [])
  useEffect(() => {
    if (!access) return
    let live = true
    setError('')
    let qs = ''
    if (Object.hasOwn(areas, view)) {
      const p = new URLSearchParams(opsQuery)
      p.set('area', view)
      qs = `?${p}`
    } else if (view === 'sales') {
      const p = new URLSearchParams({
        area: 'sales',
        billsPage: String(billsPage),
        billsLimit: '25',
      })
      if (query.trim()) p.set('q', query.trim())
      if (filter) {
        p.set('from', filter)
        p.set('to', filter)
      }
      qs = `?${p}`
    } else if (view === 'dashboard') {
      qs = '?billsLimit=5&historyLimit=5'
    }
    store<Snapshot>('counter', qs)
      .then((d) => {
        if (live) {
          setData(d)
          setDataView(view)
        }
      })
      .catch((e) => {
        if (live) setError(e.message)
      })
    return () => {
      live = false
    }
  }, [revision, user, access, store, view, opsQuery, billsPage, query, filter])
  const bills = data?.bills || [],
    items = data?.items || []
  const low = items.filter(isLowStock)
  const dashSummary = data?.dashboard
  const today = bills.filter((b) => day(b.date) === day(new Date().toISOString()))
  const receipts = (data?.history || []).filter(
    (e) => ['sale', 'collect'].includes(e.kind) && day(e.date) === day(new Date().toISOString()),
  )
  const credits = (data?.history || []).filter(
    (e) => e.kind === 'refund' && day(e.date) === day(new Date().toISOString()),
  )
  const metrics: [string, string, string, Section][] = [
    [
      'sales',
      'Net sales today',
      money(
        dashSummary
          ? dashSummary.netSales
          : today.reduce((sum, b) => sum + b.total, 0) -
              credits.reduce((sum, b) => sum + b.total, 0),
      ),
      'sales',
    ],
    [
      'finance',
      'Collected today',
      money(dashSummary ? dashSummary.collected : receipts.reduce((sum, b) => sum + b.paid, 0)),
      'sales',
    ],
    [
      'reports',
      'Bills issued today',
      String(dashSummary ? dashSummary.billsToday : today.length),
      'sales',
    ],
    [
      'people',
      'Outstanding',
      money(
        dashSummary
          ? dashSummary.outstanding
          : bills.reduce((sum, b) => sum + (b.remaining ?? b.due), 0),
      ),
      'collections',
    ],
  ]
  const dash = view === 'dashboard'
  const go = (key: Section | Module, add = false) => (user ? open(key, '', add) : login())
  const actions: [string, string, Section | Module, boolean][] = [
    ['pos', 'New sale', 'pos', false],
    ['products', 'Add product', 'products', true],
    ['inventory', 'Manage stock', 'inventory', false],
    ['students', 'Add student', 'students', true],
    ['sales', 'View invoices', 'sales', false],
    ['categories', 'Add category', 'categories', true],
    ['suppliers', 'Add supplier', 'suppliers', true],
  ]
  const visible = actions
    .filter(
      ([, , key, add]) =>
        !user ||
        (key in sections ? allowed(role, key) : can(role, key as Module, add ? 'write' : 'read')),
    )
    .slice(0, 4)
  const filtered = dash ? bills.slice(0, 5) : bills
  const billsMeta = data?.billsMeta
  if (Object.hasOwn(areas, view) && accessArea(role, view))
    return (
      <>
        {error && (
          <p role="alert">
            {error} <button onClick={() => refresh((n) => n + 1)}>Retry</button>
          </p>
        )}
        {data && dataView === view ? (
          <Operations
            key={view}
            area={view as keyof typeof areas}
            data={data}
            role={role}
            userId={user?.id}
            userName={user?.name || ''}
            store={store}
            onQuery={handleOpsQuery}
            reload={() => refresh((n) => n + 1)}
          />
        ) : (
          !error && <p role="status">Loading documents…</p>
        )}
      </>
    )
  return (
    <div className="space-y-5 text-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[27px] font-bold tracking-[-.04em]">{sections[view]}</h1>
        <div className="flex items-center gap-3 text-sm text-slate-500">
          <Icon name="calendar" size={17} />
          {date}
          {view === 'sales' && sell(role) && (
            <button className={blue} onClick={() => go('pos')}>
              <Icon name="plus" />
              New sale
            </button>
          )}
        </div>
      </div>
      {error && (
        <div role="alert" className="bg-red-50 p-3 text-red-800">
          {error}{' '}
          <button className="underline" onClick={() => refresh(revision + 1)}>
            Retry
          </button>
        </div>
      )}
      {dash && (
        <>
          <section className="relative isolate flex min-h-[200px] items-center overflow-hidden rounded-2xl border border-[#dae5ff] bg-[#edf3ff] px-6 py-6 sm:px-8">
            <div className="absolute inset-y-0 right-0 hidden w-[45%] bg-contain bg-center bg-no-repeat mix-blend-multiply sm:block bg-[url('/campus-kit.png')]" />
            <div className="relative sm:w-[60%]">
              <h2 className="text-[23px] font-bold tracking-[-.035em] lg:text-[26px]">
                {user ? `Welcome back, ${user.name.split(' ')[0]}` : 'Welcome to Campus Store'}
              </h2>
              <p className="mt-1 mb-5 text-sm leading-6 text-slate-600">
                {user
                  ? 'Here’s your store overview for today.'
                  : 'Sign in to manage sales, inventory and student billing.'}
              </p>
              <div className="flex flex-wrap gap-2.5">
                {(!user || sell(role)) && (
                  <button className={blue} onClick={() => go('pos')}>
                    <Icon name={user ? 'plus' : 'lock'} size={17} />
                    {user ? 'New sale' : 'Staff sign in'}
                  </button>
                )}
                {user && (sales(role) || stock(role)) && (
                  <button className={white} onClick={() => go(sales(role) ? 'sales' : 'inventory')}>
                    <Icon name={sales(role) ? 'sales' : 'inventory'} size={17} />
                    {sales(role) ? 'View sales' : 'Inventory'}
                  </button>
                )}
                {user && role === 'Purchase Manager' && (
                  <button className={blue} onClick={() => go('purchases')}>
                    View purchases
                  </button>
                )}
              </div>
            </div>
          </section>
          {user && stock(role) && low.length > 0 && (
            <details className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
              <summary className="cursor-pointer font-medium">
                Low counter stock · {low.length} at or below reorder level
              </summary>
              <div className="mt-3 max-h-48 overflow-auto">
                {low.map((i) => (
                  <p className="py-1" key={i.id}>
                    {i.sku} · {i.name} · {i.qty} on hand (reorder at {i.reorderLevel})
                  </p>
                ))}
              </div>
              <button className="mt-2 font-medium underline" onClick={() => go('inventory')}>
                Review inventory
              </button>
            </details>
          )}
          {(!user || sales(role)) && (
            <div className="grid grid-cols-2 gap-3 xl:gap-4 lg:grid-cols-4">
              {metrics.map(([icon, label, value, target], i) => (
                <button
                  key={label}
                  className={`${panel} p-4 text-left hover:border-blue-300 xl:p-5`}
                  onClick={() => go(target)}
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className={`grid size-9 place-items-center rounded-[10px] ${tones[i]}`}>
                      <Icon name={icon} />
                    </span>
                    <span className="text-[13px] font-medium text-slate-600">{label}</span>
                  </div>
                  <div className="mt-3 break-words text-[25px] font-bold tracking-tight tabular-nums">
                    {data ? value : '—'}
                  </div>
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {dash || view === 'sales' ? (
        <div className={dash ? 'grid gap-5 lg:grid-cols-[minmax(0,1.9fr)_minmax(245px,1fr)]' : ''}>
          <section className={`${panel} min-w-0 overflow-hidden`}>
            <div className="flex flex-wrap items-center justify-between gap-3 p-5">
              <h2 className="font-semibold tracking-tight">
                {!user || sales(role) ? (dash ? 'Recent sales' : 'Sales register') : 'Workspace'}
              </h2>
              {dash && (!user || sales(role)) && (
                <button
                  onClick={() => go('sales')}
                  className="flex items-center gap-1 text-sm font-medium text-blue-600"
                >
                  View all <Icon name="arrow" size={16} />
                </button>
              )}
              {!dash && (
                <div className="flex flex-wrap gap-2">
                  <input
                    className={input + ' sm:max-w-64'}
                    placeholder="Invoice, customer or cashier"
                    aria-label="Search sales"
                    value={query}
                    onChange={(e) => {
                      search(e.target.value)
                      setBillsPage(1)
                    }}
                  />
                  <input
                    aria-label="Invoice date"
                    className={input + ' sm:w-auto'}
                    type="date"
                    value={filter}
                    onChange={(e) => {
                      filterBy(e.target.value)
                      setBillsPage(1)
                    }}
                  />
                </div>
              )}
            </div>
            {user && !sales(role) ? (
              <div className="px-5 pb-5 text-sm text-slate-500">
                Choose a quick action to manage your store records.
              </div>
            ) : (
              <>
                <div className="overflow-auto">
                  <table className="w-full whitespace-nowrap text-left text-[13px]">
                    <thead className="border-y border-slate-100 bg-slate-50 text-slate-500">
                      <tr>
                        {['Invoice', 'Customer', 'Status', 'Total'].map((k) => (
                          <th key={k} className="px-4 py-3 font-medium last:text-right">
                            {k}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((b) => (
                        <tr className="border-b border-slate-100" key={b.number}>
                          <td className="p-4">
                            <button
                              onClick={() => show(b)}
                              className="font-semibold text-blue-600 hover:underline"
                            >
                              {b.number}
                            </button>
                            <div className="text-xs text-slate-500">{time(b.date)}</div>
                          </td>
                          <td className="max-w-52 truncate px-4">{b.customer}</td>
                          <td className="px-4">
                            <span
                              className={`rounded-md px-2 py-1 ${b.remaining ? tones[3] : tones[1]}`}
                            >
                              {b.returns?.some((l) => l.units)
                                ? b.lines.every(
                                    (l) => b.returns?.find((r) => r.id === l.id)?.units === l.units,
                                  )
                                  ? 'Returned'
                                  : 'Part returned'
                                : b.remaining
                                  ? b.remaining < b.total
                                    ? 'Partial'
                                    : 'Unpaid'
                                  : 'Paid'}
                            </span>
                          </td>
                          <td className="px-4 text-right font-semibold">{rupees(b.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!filtered.length && (
                  <div className="grid min-h-48 place-content-center justify-items-center gap-2 p-5 text-center text-sm">
                    <span className="mb-1 grid size-12 place-items-center rounded-full bg-slate-100 text-slate-500">
                      <Icon name="sales" size={24} />
                    </span>
                    <b className="font-semibold">
                      {!user
                        ? 'Sales history is private'
                        : error
                          ? 'Sales unavailable'
                          : !data
                            ? 'Loading sales…'
                            : query || filter
                              ? 'No matching sales'
                              : 'No sales yet'}
                    </b>
                    <p className="text-slate-500">
                      {!user
                        ? 'Sign in to see invoices and receipts.'
                        : query || filter
                          ? 'Try another date or search.'
                          : data
                            ? 'Completed sales will appear here.'
                            : ''}
                    </p>
                  </div>
                )}
                {!dash && billsMeta && billsMeta.pages > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-5 py-3 text-sm text-slate-500">
                    <span>
                      {billsMeta.total} invoices · Page {billsMeta.page} of {billsMeta.pages}
                    </span>
                    <div className="flex gap-2">
                      <button
                        className={white}
                        disabled={billsMeta.page <= 1}
                        onClick={() => setBillsPage((p) => p - 1)}
                      >
                        Previous
                      </button>
                      <button
                        className={white}
                        disabled={billsMeta.page >= billsMeta.pages}
                        onClick={() => setBillsPage((p) => p + 1)}
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
          {dash && (
            <section className={panel + ' p-5'}>
              <h2 className="mb-3 font-semibold tracking-tight">Quick actions</h2>
              {visible.map(([icon, label, key, add], i) => (
                <button
                  key={key}
                  onClick={() => go(key, add)}
                  className="flex w-full items-center gap-3 border-b border-slate-100 py-3 text-sm font-medium last:border-0 hover:text-blue-600"
                >
                  <span className={`grid size-9 place-items-center rounded-lg ${tones[i]}`}>
                    <Icon name={icon} size={18} />
                  </span>
                  <span className="flex-1 text-left">{label}</span>
                  <Icon name="chevron" size={15} />
                </button>
              ))}
            </section>
          )}
        </div>
      ) : (
        data &&
        role && (
          <Desk
            {...{ items, role, store, go }}
            kits={data.kits ?? data.history.filter((e) => e.kind === 'kit')}
            inventory={view === 'inventory'}
            done={(entry) => {
              if (entry.kind === 'sale') show(entry)
              refresh((n) => n + 1)
            }}
          />
        )
      )}
      {bill && <DocumentView bill={bill} close={() => show(null)} />}
    </div>
  )
}
function Desk({
  kits,
  items,
  role,
  store,
  go,
  inventory,
  done,
}: {
  kits: Entry[]
  items: Item[]
  role: Role
  store: Props['store']
  inventory: boolean
  go: (key: Module | Section, add?: boolean) => void
  done: (e: Entry) => void
}) {
  const [q, search] = useState(''),
    [cart, set] = useState<Record<string, number>>({}),
    [qtyText, setQtyText] = useState<Record<string, string>>({}),
    [message, msg] = useState(''),
    [reason, note] = useState(''),
    [customer, name] = useState(''),
    [mode, pay] = useState('Cash'),
    [split, allocate] = useState<Record<string, string>>({}),
    [student, link] = useState(''),
    [studentQuery, lookup] = useState(''),
    [students, list] = useState<{ id: string; name: string; admissionNumber: string }[]>([]),
    [busy, wait] = useState(false),
    [review, confirm] = useState(false),
    [error, fail] = useState('')
  const key = useRef('')
  const writable = !inventory || stock(role)
  const [limit, threshold] = useState('')
  const needle = q.trim().toLowerCase()
  const matching = items.filter(
    (i) =>
      (inventory || i.active !== false || i.qty > 0) &&
      (!inventory || limit === '' || i.qty <= Number(limit)) &&
      `${i.name} ${i.sku} ${i.barcode}`.toLowerCase().includes(needle),
  )
  const cartIds = Object.keys(cart)
  const lines = items
    .filter((i) => cartIds.includes(i.id))
    .map((i) => {
      const units = cart[i.id]
      const validUnits = Number.isInteger(units) && units > 0 ? units : 0
      return { ...i, units, validUnits, ...amount(i, validUnits) }
    })
  const total = lines.reduce((s, i) => s + (inventory ? i.cost * i.validUnits : i.amount), 0),
    tax = lines.reduce((s, i) => s + i.tax, 0)
  const modes = ['Cash', 'UPI', 'Card']
  const payments = Object.fromEntries(
    modes.map((k) => [
      k,
      mode === 'Split' ? (parsePaise(split[k] || '0') ?? -1) : k === mode ? total : 0,
    ]),
  )
  const paid = Object.values(payments).reduce((s, n) => s + n, 0)
  function removeLine(id: string) {
    const nextCart = { ...cart }
    const nextText = { ...qtyText }
    delete nextCart[id]
    delete nextText[id]
    set(nextCart)
    setQtyText(nextText)
    msg('')
    fail('')
  }
  function change(item: Item, n: number) {
    if (n <= 0) {
      removeLine(item.id)
      return
    }
    const max = inventory ? 9999 : item.qty
    const clamped = Math.min(max, Math.floor(n))
    if (clamped <= 0) {
      removeLine(item.id)
      return
    }
    set({ ...cart, [item.id]: clamped })
    setQtyText({ ...qtyText, [item.id]: String(clamped) })
    msg('')
    fail('')
  }
  function editQtyInput(item: Item, raw: string) {
    setQtyText({ ...qtyText, [item.id]: raw })
    msg('')
    fail('')
    if (raw.trim() === '') return
    if (/^\d+$/.test(raw.trim())) {
      set({ ...cart, [item.id]: Number(raw.trim()) })
    }
  }
  useEffect(() => {
    if (inventory) return
    let live = true
    const timer = setTimeout(
      () =>
        store<{ rows: typeof students }>(
          'students',
          `?status=active&q=${encodeURIComponent(studentQuery)}`,
        )
          .then((r) => {
            if (live) list(r.rows)
          })
          .catch((e) => {
            if (live) fail(e.message)
          }),
      250,
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [studentQuery, inventory, store])
  function validateQuantities() {
    if (!lines.length) return 'Add at least one product.'
    for (const line of lines) {
      if (line.active === false) return `${line.sku} is archived and cannot be posted.`
      const raw = (qtyText[line.id] ?? String(line.units)).trim()
      if (!/^\d+$/.test(raw)) return `Enter a valid whole-number quantity for ${line.sku}.`
      const qty = Number(raw)
      const max = inventory ? 9999 : Math.min(line.qty, 9999)
      if (qty < 1) return `Quantity for ${line.sku} must be at least 1.`
      if (qty > max) {
        return inventory
          ? `Quantity for ${line.sku} cannot exceed 9,999.`
          : `Only ${line.qty} units of ${line.sku} are on hand.`
      }
    }
    if (!inventory && total <= 0) return 'Bill total must be greater than zero.'
    return null
  }
  async function submit() {
    if (busy) return
    fail('')
    msg('')
    if (!review) {
      const qtyError = validateQuantities()
      if (qtyError) {
        fail(qtyError)
        return
      }
      if (!inventory && Object.values(payments).some((n) => n < 0)) {
        fail('Enter a valid amount for each payment.')
        return
      }
      if (!inventory && paid > total) {
        fail('Payment exceeds the bill total.')
        return
      }
      if (!inventory && paid < total && !student) {
        fail('Select a student for a partial or credit sale.')
        return
      }
      if (inventory && !reason.trim()) {
        fail('Enter the stock reason or reference.')
        return
      }
      key.current = crypto.randomUUID()
      confirm(true)
      return
    }
    wait(true)
    try {
      const entry = await store<Entry>('counter', '', {
        body: {
          key: key.current,
          kind: inventory ? 'stock' : 'sale',
          customer,
          studentId: student,
          reason,
          ...payments,
          lines: lines.map(({ id, units, price, cost, rate }) => ({
            id,
            units,
            price,
            cost,
            rate,
          })),
        },
      })
      set({})
      setQtyText({})
      name('')
      link('')
      lookup('')
      note('')
      allocate({})
      pay('Cash')
      confirm(false)
      msg(`${entry.number} posted.`)
      done(entry)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <div
      className={`grid items-start gap-5 ${writable ? 'lg:grid-cols-[minmax(0,1fr)_345px]' : ''}`}
    >
      <section className={panel + ' p-5'}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{inventory ? 'Stock on hand' : 'Product catalogue'}</h2>
          {can(role, 'products', 'write') && (
            <button
              className="text-sm font-medium text-blue-600"
              onClick={() => go('products', true)}
            >
              + Add product
            </button>
          )}
        </div>
        <input
          className={input}
          placeholder="Search name, SKU or scan barcode"
          aria-label="Find product"
          value={q}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !review && writable && needle) {
              e.preventDefault()
              const exact = matching.filter(
                (i) =>
                  i.active !== false &&
                  ((i.barcode && i.barcode.trim().toLowerCase() === needle) ||
                    i.sku.trim().toLowerCase() === needle),
              )
              if (exact.length === 1) {
                if (!inventory && exact[0].qty <= 0) {
                  fail(`${exact[0].sku} is out of stock.`)
                  return
                }
                const nextQty = (cart[exact[0].id] || 0) + 1
                const max = inventory ? 9999 : exact[0].qty
                if (nextQty > max) {
                  fail(`Maximum available quantity reached for ${exact[0].sku}.`)
                  return
                }
                change(exact[0], nextQty)
                search('')
              }
            }
          }}
        />
        {inventory && (
          <label className="mt-3 flex items-center gap-2 text-sm text-slate-600">
            Show stock at or below
            <input
              type="number"
              min="0"
              className={input + ' max-w-24'}
              placeholder="All"
              value={limit}
              onChange={(e) => threshold(e.target.value)}
            />{' '}
            units · {matching.length} matches
          </label>
        )}
        {!inventory && kits.length > 0 && (
          <div className="my-3 flex flex-wrap gap-2">
            {kits.map((k) => (
              <button
                key={k.number}
                className={white}
                disabled={review || busy}
                onClick={() => {
                  const nextCart = { ...cart }
                  const nextText = { ...qtyText }
                  for (const c of k.components!) {
                    const product = items.find((i) => i.id === c.id && i.active !== false)
                    const nextQty = (nextCart[c.id] || 0) + c.units
                    if (!product || nextQty > Math.min(product.qty, 9999)) {
                      fail('Kit unavailable: insufficient or inactive component stock.')
                      return
                    }
                    nextCart[c.id] = nextQty
                    nextText[c.id] = String(nextQty)
                  }
                  set(nextCart)
                  setQtyText(nextText)
                  fail('')
                }}
              >
                Add kit · {k.reason}
              </button>
            ))}
          </div>
        )}
        {matching.map((i) => (
          <button
            key={i.id}
            className="flex w-full items-center gap-3 border-b border-slate-100 py-4 text-left text-sm last:border-0 hover:text-blue-600 disabled:opacity-60"
            disabled={!writable || review || i.active === false || (!inventory && !i.qty)}
            onClick={() => change(i, (cart[i.id] || 0) + 1)}
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-blue-50 text-blue-600">
              <Icon name="products" />
            </span>
            <span className="flex-1">
              <b>
                {i.name}
                {i.active === false && (
                  <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600">
                    Archived
                  </span>
                )}
              </b>
              <span className="block text-xs text-slate-500">
                {i.sku} · {i.qty} on hand
                {typeof i.reorderLevel === 'number' && i.reorderLevel > 0
                  ? ` · reorder at ${i.reorderLevel}`
                  : ''}
              </span>
            </span>
            {money(inventory ? i.cost : i.price)}
            {writable && i.active !== false && <Icon name="plus" size={16} />}
          </button>
        ))}
        {!matching.length && (
          <div className="grid justify-items-center gap-3 py-16 text-center text-sm text-slate-500">
            <Icon name="products" size={32} />
            {items.length
              ? 'No products match your search.'
              : 'Add a category and product before recording stock.'}
            {!items.length && can(role, 'categories', 'write') && (
              <button className={white} onClick={() => go('categories')}>
                View categories
              </button>
            )}
          </div>
        )}
        {!inventory && stock(role) && (
          <button
            className="mt-4 text-sm font-medium text-blue-600"
            onClick={() => go('inventory')}
          >
            Record stock in Inventory →
          </button>
        )}
      </section>
      {writable && (
        <section className={panel + ' p-5 text-sm'}>
          <h2 className="mb-4 text-lg font-semibold">
            {review ? 'Review & confirm' : inventory ? 'Add stock' : 'Current bill'}
          </h2>
          <fieldset className="grid gap-3" disabled={review}>
            {inventory ? (
              <input
                className={input}
                value={reason}
                onChange={(e) => note(e.target.value)}
                placeholder="Stock reason or reference"
              />
            ) : (
              <>
                <input
                  className={input}
                  placeholder="Find student by name or admission no."
                  value={studentQuery}
                  onChange={(e) => {
                    lookup(e.target.value)
                    link('')
                  }}
                />
                <select
                  aria-label="Customer type or student"
                  className={input}
                  value={student}
                  onChange={(e) => link(e.target.value)}
                >
                  <option value="">Walk-in customer</option>
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} · {s.admissionNumber}
                    </option>
                  ))}
                </select>
                {!student && (
                  <input
                    className={input}
                    value={customer}
                    placeholder="Customer name (optional)"
                    onChange={(e) => name(e.target.value)}
                  />
                )}
              </>
            )}
            {!lines.length && (
              <p className="rounded-lg bg-slate-50 p-5 text-center text-slate-500">
                Select products to add them here.
              </p>
            )}
            {lines.map((i) => (
              <div key={i.id} className="border-b border-slate-100 pb-3">
                <div className="flex items-start justify-between gap-2">
                  <b>{i.name}</b>
                  <button
                    type="button"
                    aria-label={`Remove ${i.sku}`}
                    className="text-xs font-medium text-slate-500 hover:text-red-700"
                    onClick={() => removeLine(i.id)}
                  >
                    Remove
                  </button>
                </div>
                <div className="text-xs text-slate-500">
                  {i.sku} · {money(inventory ? i.cost : i.price)} each
                  {!inventory && ` · GST ${i.rate}%`}
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <div className="flex items-center rounded-lg border border-slate-200">
                    <button
                      type="button"
                      aria-label="Decrease quantity"
                      className="size-8"
                      onClick={() => change(i, i.validUnits - 1)}
                    >
                      −
                    </button>
                    <input
                      aria-label="Quantity"
                      inputMode="numeric"
                      className="w-14 text-center"
                      value={qtyText[i.id] ?? String(i.units)}
                      onChange={(e) => editQtyInput(i, e.target.value)}
                    />
                    <button
                      type="button"
                      aria-label="Increase quantity"
                      className="size-8"
                      onClick={() => change(i, i.validUnits + 1)}
                    >
                      +
                    </button>
                  </div>
                  {rupees(inventory ? i.cost * i.validUnits : i.amount)}
                </div>
              </div>
            ))}
            {!inventory && (
              <>
                <div className="flex justify-between">
                  Subtotal<span>{rupees(total - tax)}</span>
                </div>
                <div className="flex justify-between">
                  GST<span>{rupees(tax)}</span>
                </div>
              </>
            )}
            <div className="flex justify-between text-lg font-semibold">
              Total<span>{rupees(total)}</span>
            </div>
            {!inventory && (
              <>
                <label>
                  Payment method
                  <select
                    className={input + ' mt-1'}
                    value={mode}
                    onChange={(e) => pay(e.target.value)}
                  >
                    {[...modes, 'Split', 'Credit'].map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
                {mode === 'Split' &&
                  modes.map((k) => (
                    <label key={k}>
                      {k} (₹)
                      <input
                        className={input}
                        inputMode="decimal"
                        value={split[k] || ''}
                        onChange={(e) => allocate({ ...split, [k]: e.target.value })}
                      />
                    </label>
                  ))}
                {total !== paid && (
                  <div className="flex justify-between text-orange-700">
                    Balance due<span>{rupees(total - paid)}</span>
                  </div>
                )}
              </>
            )}
          </fieldset>
          {message && (
            <p role="status" className="mt-3 text-green-700">
              {message}
            </p>
          )}
          {error && (
            <p role="alert" className="mt-3 text-red-700">
              {error}
            </p>
          )}
          {review && (
            <button
              disabled={busy}
              className={white + ' mt-3 w-full'}
              onClick={() => {
                confirm(false)
                fail('')
              }}
            >
              Back to edit
            </button>
          )}
          <button
            className={blue + ' mt-3 w-full'}
            disabled={busy || !lines.length}
            onClick={submit}
          >
            {busy
              ? 'Posting…'
              : inventory
                ? review
                  ? 'Confirm stock addition'
                  : 'Review stock'
                : review
                  ? 'Complete sale & issue bill'
                  : 'Review bill'}
          </button>
        </section>
      )}
    </div>
  )
}
function DocumentView({ bill: b, close }: { bill: Entry; close: () => void }) {
  const [receipt, toggle] = useState(false),
    [thermal, size] = useState(false)
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current
    el?.showModal()
    return () => el?.close()
  }, [])
  const doc = saleDocument(b, receipt)
  const paper = (
    <article className={thermal ? 'mx-auto w-[72mm] max-w-full py-4 text-xs' : 'p-7 text-sm'}>
      <h2 className="text-xl font-bold">Campus Store</h2>
      <p>Main Store · {time(b.date)} IST</p>
      <h3 className="mt-5 text-base font-bold">{doc.heading}</h3>
      {receipt && <p>Against invoice {b.number}</p>}
      <p className="mt-3">Billed to: {b.customer}</p>
      <p>Cashier: {b.cashier}</p>
      {!receipt && (
        <table className="mt-5 w-full text-right">
          <thead>
            <tr>
              <th className="text-left">Item</th>
              <th>Qty</th>
              <th>Amount</th>
            </tr>
          </thead>
          <tbody>
            {doc.lines.map((l) => (
              <tr className="break-inside-avoid border-y border-slate-200" key={l.id}>
                <td className="py-3 text-left">
                  {l.name}
                  <br />
                  {l.sku} · {rupees(l.price)}
                  <br />
                  GST {l.rate}%: {rupees(l.tax)}
                </td>
                <td>{l.units}</td>
                <td>{rupees(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="mt-4 grid break-inside-avoid gap-2">
        {Object.entries(doc.summary).map(([label, n]) => (
          <div key={label} className="flex justify-between last:font-bold">
            {label}
            <span>{rupees(n)}</span>
          </div>
        ))}
      </div>
    </article>
  )
  return (
    <dialog
      ref={ref}
      aria-label="Sale documents"
      onCancel={close}
      className="m-auto max-h-[92dvh] w-[min(94vw,720px)] overflow-auto rounded-2xl bg-white text-slate-900 backdrop:bg-slate-950/40 print:static print:max-h-none print:w-full print:overflow-visible print:rounded-none"
    >
      <div className="flex flex-wrap gap-2 border-b border-slate-200 p-4 print:hidden">
        <button className={receipt ? white : blue} onClick={() => toggle(false)}>
          Invoice
        </button>
        {b.paid > 0 && (
          <button className={receipt ? blue : white} onClick={() => toggle(true)}>
            Receipt
          </button>
        )}
        <button className={white + ' ml-auto'} aria-label="Close" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      {paper}
      {createPortal(
        <div id="sale-paper" className="hidden print:block">
          {paper}
        </div>,
        document.body,
      )}
      <div className="flex flex-wrap justify-between gap-2 border-t border-slate-200 p-4 print:hidden">
        <select
          className={white}
          aria-label="Paper size"
          value={thermal ? '80' : 'A4'}
          onChange={(e) => size(e.target.value === '80')}
        >
          <option>A4</option>
          <option value="80">80 mm thermal</option>
        </select>
        <button className={blue} onClick={() => window.print()}>
          Print / Save PDF
        </button>
      </div>
    </dialog>
  )
}
