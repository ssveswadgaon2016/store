'use client'

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { can, inputs, isModule, modules, type Module, type Role } from '@/lib/store-model'
import Icon from './store-icons'

import Counter, { allowed, type Section } from './counter'

type Row = Record<string, string | number | boolean | null> & { id: string; active: boolean }
type Results = { rows: Row[]; total: number; pages: number }
type Staff = { id?: string; name: string; role: Role }
type View = Section | Module
const tz = 'Asia/Kolkata'
const field =
  'min-h-11 w-full rounded-lg border border-[#d9e2e5] bg-white px-3 text-sm text-[#172735] placeholder:text-[#526371]'
const outline =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-[#dce5e8] bg-white px-3.5 text-sm font-semibold text-[#263845] hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-60'
const primary =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60'
const card = 'rounded-xl border border-[#dce6e8] bg-white shadow-[0_1px_2px_#183b3610]'
const empty: Results = { rows: [], total: 0, pages: 1 }
const nav = [
  {
    heading: 'OVERVIEW',
    items: [
      ['dashboard', 'Dashboard', 'dashboard'],
      ['pos', 'Point of Sale', 'pos'],
      ['sales', 'Sales', 'sales'],
      ['purchases', 'Purchases', 'purchases'],
      ['returns', 'Returns', 'returns'],
    ],
  },
  {
    heading: 'CATALOGUE',
    items: [
      ['products', 'Products', 'products'],
      ['product-variants', 'Product variants', 'kits'],
      ['categories', 'Categories', 'categories'],
      ['inventory', 'Inventory', 'inventory'],
      ['adjustments', 'Counts & damage', 'inventory'],
    ],
  },
  {
    heading: 'PEOPLE',
    items: [
      ['students', 'Students', 'students'],
      ['suppliers', 'Suppliers', 'suppliers'],
    ],
  },
  {
    heading: 'FINANCE',
    items: [
      ['collections', 'Collections', 'finance'],
      ['expenses', 'Expenses', 'expenses'],
      ['finance', 'Finance & accounts', 'reports'],
    ],
  },
  {
    heading: 'ADMINISTRATION',
    items: [
      ['users', 'Users & Permissions', 'users'],
      ['academic-years', 'Academic years', 'calendar'],
    ],
  },
]
const setupSteps = [
  {
    key: 'academic-years',
    icon: 'calendar',
    title: 'Set up an academic year',
    text: 'Define the year used for student and book records.',
  },
  {
    key: 'categories',
    icon: 'categories',
    title: 'Create product categories',
    text: 'Group uniforms, books, stationery and accessories.',
  },
  {
    key: 'products',
    icon: 'products',
    title: 'Build your product catalogue',
    text: 'Add products and their sellable variants.',
  },
  {
    key: 'suppliers',
    icon: 'suppliers',
    title: 'Register your suppliers',
    text: 'Save vendor details before procurement opens.',
  },
  {
    key: 'students',
    icon: 'students',
    title: 'Add student records',
    text: 'Set up the independent student directory.',
  },
] as const

async function store<T>(
  key: string,
  query = '',
  request?: { body: unknown; method?: 'POST' | 'PATCH' },
): Promise<T> {
  const response = await fetch(
    `/store-api/${key}${query}`,
    request
      ? {
          method: request.method ?? 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Store-Request': '1' },
          body: JSON.stringify(request.body),
        }
      : { cache: 'no-store' },
  )
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.message ?? 'The store service is unavailable. Try again.')
  return data as T
}
function Dialog({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      className="m-auto max-h-[88dvh] w-[min(94vw,38rem)] overflow-auto rounded-xl border border-[#dce6e8] bg-white p-0 text-[#182a36] shadow-2xl backdrop:bg-[#142b35]/50"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-[#dce6e8] bg-white px-5 py-3">
        <h2 className="font-bold">{title}</h2>
        <button type="button" className={outline} onClick={close} aria-label="Close dialog">
          <Icon name="close" />
        </button>
      </div>
      <div className="p-5 sm:p-6">{children}</div>
    </dialog>
  )
}
function Notice({ text }: { text: string }) {
  return text ? (
    <p
      role="alert"
      className="rounded-lg border border-[#efc7bc] bg-[#fff5f1] p-3 text-sm text-[#892f25]"
    >
      {text}
    </p>
  ) : null
}
function Brand({ collapsed }: { collapsed: boolean }) {
  return (
    <div className="flex h-[72px] shrink-0 items-center gap-2.5 px-5">
      <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-blue-600 text-white">
        <Icon name="students" size={25} />
      </span>
      {!collapsed && (
        <p className="text-lg font-bold tracking-[-.04em] text-slate-900">Campus Store</p>
      )}
    </div>
  )
}

export default function StoreApp() {
  const [user, setUser] = useState<Staff | null>(null)
  const [view, setView] = useState<View>('dashboard')
  const [collapsed, setCollapsed] = useState(false)
  const [dialog, setDialog] = useState<'login' | 'profile' | 'notifications' | 'search' | null>(
    null,
  )
  const [sessionError, setSessionError] = useState('')
  const [search, setSearch] = useState('')
  const [filterSearch, setFilterSearch] = useState('')
  const [searchResults, setSearchResults] = useState<{ module: Module; row: Row }[] | null>(null)
  const [searchError, setSearchError] = useState('')
  const [years, setYears] = useState<Row[]>([])
  const [year, setYear] = useState('')
  const [counts, setCounts] = useState<Partial<Record<Module, number>>>({})
  const [sequence, setSequence] = useState(0)
  const [newRecord, setNewRecord] = useState(0)
  const [date, setDate] = useState('')

  useEffect(() => {
    setDate(
      new Intl.DateTimeFormat('en-IN', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: tz,
      }).format(new Date()),
    )
    store<{ user: Staff | null }>('session')
      .then(({ user }) => setUser(user))
      .catch((e: Error) => setSessionError(e.message))
  }, [])
  useEffect(() => {
    if (!user) return
    let current = true
    const keys = setupSteps.map(({ key }) => key).filter((key) => can(user.role, key, 'read'))
    Promise.allSettled(
      keys.map(async (key) => {
        if (key !== 'academic-years') {
          return [key, await store<Results>(key, '?status=active&options=1')] as const
        }
        const rows: Row[] = []
        let total = 0
        for (let page = 1; ; page++) {
          const result = await store<Results>(key, `?status=active&options=1&page=${page}`)
          rows.push(...result.rows)
          total = result.total
          if (page >= result.pages || page >= 50) break
        }
        return [key, { rows, total, pages: 1 }] as const
      }),
    ).then((results) => {
      if (!current) return
      const values: Partial<Record<Module, number>> = {}
      for (const entry of results)
        if (entry.status === 'fulfilled') {
          const [key, data] = entry.value
          values[key] = data.total
          if (key === 'academic-years') setYears(data.rows)
        }
      setCounts(values)
    })
    return () => {
      current = false
    }
  }, [user, sequence])
  function open(view: View, q = '', add = false) {
    setFilterSearch(q)
    setView(view)
    setDialog(null)
    setNewRecord(add ? Date.now() : 0)
  }
  async function runSearch(event: FormEvent) {
    event.preventDefault()
    if (!user) {
      setDialog('login')
      return
    }
    const q = search.trim()
    if (!q) return
    setDialog('search')
    setSearchResults(null)
    setSearchError('')
    try {
      const grouped = await Promise.all(
        (Object.keys(modules) as Module[])
          .filter((key) => can(user.role, key, 'read'))
          .map(async (module) =>
            (await store<Results>(module, `?q=${encodeURIComponent(q)}`)).rows
              .slice(0, 4)
              .map((row) => ({ module, row })),
          ),
      )
      setSearchResults(grouped.flat())
    } catch (e) {
      setSearchError((e as Error).message)
    }
  }

  const visibleSteps = setupSteps.filter((step) => !user || can(user.role, step.key, 'read'))
  const completed = visibleSteps.filter(({ key }) => (counts[key] ?? 0) > 0).length
  const visibleNav = nav
    .map((group) => ({
      ...group,
      items: group.items.filter(
        ([key]) => !user || (isModule(key) ? can(user.role, key, 'read') : allowed(user.role, key)),
      ),
    }))
    .filter((g) => g.items.length)
  return (
    <div className="min-h-screen bg-[#f6f8fc] text-slate-900">
      <aside
        aria-label="Main navigation"
        className={`fixed inset-y-0 left-0 z-20 hidden flex-col border-r border-slate-200 bg-white md:flex ${collapsed ? 'w-[76px]' : 'w-[232px]'}`}
      >
        <Brand collapsed={collapsed} />
        <nav className="flex-1 overflow-auto px-3 [scrollbar-width:thin]">
          {visibleNav.map(({ heading, items }) => (
            <div key={heading} className="mb-5">
              {!collapsed && (
                <p className="px-3 pt-3 pb-2 text-[10.5px] font-semibold tracking-[.115em] text-slate-400">
                  {heading}
                </p>
              )}
              {items.map(([key, label, icon]) => (
                <button
                  key={key}
                  onClick={() =>
                    user || key === 'dashboard' ? open(key as View) : setDialog('login')
                  }
                  title={label}
                  aria-label={label}
                  aria-current={view === key ? 'page' : undefined}
                  className={`my-0.5 flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-[13.5px] font-medium ${collapsed ? 'justify-center' : ''} ${view === key ? 'bg-blue-50 text-blue-700' : 'text-slate-600 hover:bg-slate-50'}`}
                >
                  <Icon name={icon} size={18} />
                  {!collapsed && label}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <button
          className="flex min-h-14 items-center gap-3 border-t border-slate-100 px-6 text-sm text-slate-500 hover:bg-slate-50"
          aria-label="Toggle sidebar"
          onClick={() => setCollapsed(!collapsed)}
        >
          <Icon name="panel" />
          {!collapsed && 'Collapse sidebar'}
        </button>
      </aside>
      <div className={collapsed ? 'md:pl-[76px]' : 'md:pl-[232px]'}>
        <header className="flex min-h-[72px] flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 lg:px-8">
          <div className="md:hidden">
            <select
              aria-label="Workspace view"
              className={field + ' max-w-40'}
              value={view}
              onChange={(e) => (user ? open(e.target.value as View) : setDialog('login'))}
            >
              {visibleNav
                .flatMap((g) => g.items)
                .map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
            </select>
          </div>
          <form
            role="search"
            onSubmit={runSearch}
            className="relative hidden flex-1 md:block max-w-[380px]"
          >
            <button aria-label="Search" className="absolute inset-y-0 left-3 text-slate-400">
              <Icon name="search" />
            </button>
            <input
              aria-label="Search workspace records"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="min-h-10 w-full rounded-lg border border-slate-200 bg-slate-50 pl-10 pr-3 text-[13px]"
              placeholder="Search products, students, suppliers..."
            />
          </form>
          <div className="flex items-center gap-3 sm:gap-5">
            <span className="hidden items-center gap-2 text-sm font-medium text-slate-600 lg:flex">
              <Icon name="inventory" size={17} />
              Main Store
            </span>
            {user &&
              years.length > 0 &&
              ['products', 'product-variants', 'students'].includes(view) && (
                <select
                  aria-label="Academic year"
                  className={field + ' max-w-36'}
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                >
                  <option value="">All years</option>
                  {years.map((y) => (
                    <option key={y.id} value={y.id}>
                      {y.name}
                    </option>
                  ))}
                </select>
              )}
            <button
              className="text-slate-600"
              aria-label="Notifications"
              onClick={() => setDialog('notifications')}
            >
              <Icon name="bell" size={21} />
            </button>
            <button
              className="flex items-center gap-2.5 border-l border-slate-200 pl-4 text-sm font-semibold"
              onClick={() => setDialog(user ? 'profile' : 'login')}
            >
              <span className="grid size-9 place-items-center rounded-full bg-blue-100 text-blue-700">
                {user ? user.name.slice(0, 1).toUpperCase() : <Icon name="people" />}
              </span>
              <span className="hidden text-left sm:block">
                {user?.name || 'Staff sign in'}
                {user && (
                  <span className="block text-xs font-normal text-slate-500">{user.role}</span>
                )}
              </span>
              <Icon name="down" size={15} />
            </button>
          </div>
        </header>
        <main className="mx-auto max-w-[1540px] p-4 sm:p-6 lg:px-8 lg:py-7">
          <Notice text={sessionError} />
          {!isModule(view) ? (
            <Counter
              key={`${view}:${user?.name}`}
              view={view}
              user={user}
              open={open}
              login={() => setDialog('login')}
              date={date}
              store={store}
            />
          ) : user ? (
            <Records
              key={`${view}:${filterSearch}:${newRecord}:${year}`}
              module={view}
              role={user.role}
              year={year}
              initialSearch={filterSearch}
              create={!!newRecord}
              changed={() => setSequence((n) => n + 1)}
              navigate={open}
            />
          ) : null}
          <footer className="mt-6 flex flex-wrap justify-between gap-2 border-t border-[#dce6e8] pt-4 text-sm text-[#48606c]">
            <span>Campus Store ERP</span>
            <span>INR · Asia/Kolkata</span>
          </footer>
        </main>
      </div>
      {dialog === 'login' && (
        <SignIn
          close={() => setDialog(null)}
          accept={(staff) => {
            setUser(staff)
            setSessionError('')
            setDialog(null)
          }}
        />
      )}
      {dialog === 'profile' && user && (
        <Dialog title="Staff profile" close={() => setDialog(null)}>
          <p className="font-bold">{user.name}</p>
          <p className="mt-1 text-sm text-[#455c68]">{user.role} · Main Store</p>
          <button
            className={`${outline} mt-4`}
            onClick={async () => {
              try {
                await store('session', '', { body: { action: 'logout' } })
              } catch (e) {
                setSessionError((e as Error).message)
              } finally {
                setUser(null)
                setCounts({})
                setYears([])
                setYear('')
                open('dashboard')
              }
            }}
          >
            <Icon name="logout" size={17} /> Sign out
          </button>
        </Dialog>
      )}
      {dialog === 'notifications' && (
        <Dialog title="Notifications" close={() => setDialog(null)}>
          <p className="font-semibold">
            {user ? 'Setup and operational alerts' : 'Sign in to view notifications'}
          </p>
          <p className="mt-2 text-sm leading-6 text-[#455c68]">
            {user
              ? `${completed} of ${visibleSteps.length} visible setup steps have active records. View Sales to check payment status.`
              : 'Staff alerts and store records are only available to authorised users.'}
          </p>
        </Dialog>
      )}
      {dialog === 'search' && (
        <Dialog title={`Search results for “${search.trim()}”`} close={() => setDialog(null)}>
          <Notice text={searchError} />
          <div className="grid gap-2">
            {searchResults === null && !searchError ? (
              <p role="status">Searching workspace…</p>
            ) : searchResults?.length === 0 ? (
              <p>No matching records.</p>
            ) : (
              searchResults?.map(({ module, row }) => (
                <button
                  key={`${module}:${row.id}`}
                  className={`${outline} justify-start`}
                  onClick={() => {
                    setYear('')
                    open(module, String(row[modules[module].code] || row.name))
                  }}
                >
                  {row.name} <span className="text-[#455c68]">· {modules[module].label}</span>
                </button>
              ))
            )}
          </div>
        </Dialog>
      )}
    </div>
  )
}

function SignIn({ close, accept }: { close: () => void; accept: (user: Staff) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    const data = new FormData(event.currentTarget)
    try {
      accept(
        (
          await store<{ user: Staff }>('session', '', {
            body: { action: 'login', email: data.get('email'), password: data.get('password') },
          })
        ).user,
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog title="Staff sign in" close={close}>
      <form className="grid gap-4" onSubmit={submit}>
        <p className="text-sm leading-6 text-[#455c68]">
          Use the staff account provided by your store administrator. Payload CMS sign-in is
          separate.
        </p>
        <Notice text={error} />
        <label className="grid gap-1.5 text-sm font-semibold">
          Staff email
          <input
            autoFocus
            name="email"
            type="email"
            autoComplete="username"
            className={field}
            required
            maxLength={160}
          />
        </label>
        <label className="grid gap-1.5 text-sm font-semibold">
          Password
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            className={field}
            required
            maxLength={128}
          />
        </label>
        <button className={primary} disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </Dialog>
  )
}

function Records({
  module,
  role,
  year,
  initialSearch,
  create,
  changed,
  navigate,
}: {
  module: Module
  role: Role
  year: string
  initialSearch: string
  create: boolean
  changed: () => void
  navigate: (view: View) => void
}) {
  const [q, setQ] = useState(initialSearch)
  const [search, setSearch] = useState(initialSearch)
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<Results>(empty)
  const [selection, setSelection] = useState<Row | 'new' | null>(create ? 'new' : null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [version, setVersion] = useState(0)
  const info = modules[module]
  const write = can(role, module, 'write')
  useEffect(() => {
    let alive = true
    setBusy(true)
    setError('')
    const params = new URLSearchParams({ q, status, page: String(page), year })
    store<Results>(module, `?${params}`)
      .then((result) => {
        if (alive) setData(result)
      })
      .catch((e: Error) => {
        if (alive) setError(e.message)
      })
      .finally(() => {
        if (alive) setBusy(false)
      })
    return () => {
      alive = false
    }
  }, [module, q, status, page, year, version])
  return (
    <>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[30px] leading-tight font-bold tracking-[-.045em] sm:text-[34px]">
            {info.label}
          </h1>
          <p className="mt-1.5 text-sm text-[#435966]">{info.description}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {module === 'products' && (
            <button className={outline} onClick={() => navigate('product-variants')}>
              View variants <Icon name="arrow" size={16} />
            </button>
          )}
          {module === 'product-variants' && (
            <button className={outline} onClick={() => navigate('products')}>
              View products
            </button>
          )}
          {write && (
            <button className={primary} onClick={() => setSelection('new')}>
              <Icon name="plus" size={17} /> Add {info.singular}
            </button>
          )}
        </div>
      </div>
      <section className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e0e9eb] p-4">
          <form
            className="flex min-w-0 gap-2"
            role="search"
            onSubmit={(e) => {
              e.preventDefault()
              setQ(search)
              setPage(1)
            }}
          >
            <input
              aria-label={`Search ${info.label.toLowerCase()}`}
              className={field}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search records…"
              maxLength={100}
            />
            <button className={outline} aria-label="Apply search">
              <Icon name="search" size={17} />
            </button>
          </form>
          <label className="flex items-center gap-2 text-sm font-semibold">
            Status
            <select
              className={`${field} w-auto`}
              value={status}
              onChange={(e) => {
                setStatus(e.target.value)
                setPage(1)
              }}
            >
              <option value="">All records</option>
              <option value="active">Active</option>
              <option value="archived">Archived</option>
            </select>
          </label>
        </div>
        <div className="space-y-3 px-4 pt-3">
          <Notice text={error} />
          {saved && (
            <p role="status" className="text-sm font-semibold text-blue-600">
              {saved}
            </p>
          )}
        </div>
        {busy ? (
          <p className="p-8 text-sm" role="status">
            Loading records…
          </p>
        ) : !error && data.rows.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="bg-[#f3f7f8] text-[#455c68]">
                <tr>
                  {[
                    'Name',
                    inputs[module].find(({ key }) => key === info.code)?.label ?? 'Code',
                    'Status',
                    'Action',
                  ].map((label) => (
                    <th key={label} scope="col" className="px-4 py-3 font-semibold">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => (
                  <tr key={row.id} className="border-b border-[#e0e9eb]">
                    <th scope="row" className="px-4 py-2 font-semibold">
                      {row.name}
                    </th>
                    <td className="px-4 py-2">{row[info.code]}</td>
                    <td className="px-4 py-2">
                      <span
                        className={`rounded-full px-2.5 py-1 text-sm font-medium ${row.active ? 'bg-[#e8f5ef] text-[#215e51]' : 'bg-[#edf2f4] text-[#435966]'}`}
                      >
                        {row.active ? 'Active' : 'Archived'}
                      </span>
                    </td>
                    <td className="px-4 py-2">
                      <button className={outline} onClick={() => setSelection(row)}>
                        {write && row.role !== 'Super Admin' ? 'Edit' : 'View'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          !error && (
            <div className="py-14 text-center">
              <span className="mx-auto mb-3 grid size-12 place-items-center rounded-xl bg-blue-50 text-blue-600">
                <Icon name={module} size={23} />
              </span>
              <h2 className="font-bold">
                {q || status || year ? 'No matching records' : 'No records yet'}
              </h2>
              <p className="mt-1 text-sm text-[#455c68]">
                {q || status
                  ? 'Try a different search or status.'
                  : write
                    ? `Add a ${info.singular} to get started.`
                    : 'Records will appear once they are added.'}
              </p>
            </div>
          )
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e0e9eb] p-4 text-sm text-[#455c68]">
          <span>
            {busy || error ? 'Records' : `${data.total} ${data.total === 1 ? 'record' : 'records'}`}
          </span>
          <div className="flex items-center gap-2">
            <button
              className={outline}
              disabled={page <= 1 || busy}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </button>
            <span>Page {page}</span>
            <button
              className={outline}
              disabled={page >= data.pages || busy}
              onClick={() => setPage(page + 1)}
            >
              Next
            </button>
          </div>
        </div>
      </section>
      {selection && (
        <RecordForm
          module={module}
          selection={selection}
          readOnly={!write || (selection !== 'new' && selection.role === 'Super Admin')}
          close={() => setSelection(null)}
          saved={() => {
            setSelection(null)
            setSaved('Record saved.')
            setVersion(version + 1)
            changed()
          }}
        />
      )}
    </>
  )
}

function RelationSelect({
  name,
  relation,
  initialValue,
  required,
  disabled,
}: {
  name: string
  relation: Module
  initialValue: string
  required?: boolean
  disabled: boolean
}) {
  const [selected, setSelected] = useState(initialValue)
  const [selectedLabel, setSelectedLabel] = useState('')
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [page, setPage] = useState(1)
  const [results, setResults] = useState<Results>({ rows: [], total: 0, pages: 1 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query.trim())
      setPage(1)
    }, 250)
    return () => clearTimeout(timer)
  }, [query])

  useEffect(() => {
    if (!selected) {
      setSelectedLabel('')
      return
    }
    const local = results.rows.find((r) => r.id === selected)
    if (local) {
      setSelectedLabel(String(local.name))
      return
    }
    let alive = true
    store<Results>(relation, `?id=${encodeURIComponent(selected)}`)
      .then((res) => {
        if (!alive) return
        const match = res.rows[0]
        if (match) {
          setSelectedLabel(
            `${match.name}${match.active === false ? ' (archived)' : ''}`,
          )
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [selected, relation, results.rows])

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    const params = new URLSearchParams({
      status: 'active',
      options: '1',
      page: String(page),
      ...(debouncedQuery ? { q: debouncedQuery } : {}),
    })
    store<Results>(relation, `?${params}`)
      .then((data) => {
        if (alive) setResults(data)
      })
      .catch((e: Error) => {
        if (alive) setError(e.message)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [relation, debouncedQuery, page])

  return (
    <div className="grid gap-1.5 font-normal">
      <input type="hidden" name={name} value={selected} />
      <div className="flex items-center justify-between gap-2 rounded-lg border border-[#d9e2e5] bg-[#f8fafb] px-3 py-2 text-sm">
        <span className={selected ? 'font-medium text-[#172735]' : 'text-[#526371]'}>
          {selected ? selectedLabel || 'Selected record' : required ? 'None selected (required)' : 'None selected'}
        </span>
        {selected && !disabled && !required && (
          <button
            type="button"
            className="text-xs font-semibold text-blue-600 hover:underline"
            onClick={() => {
              setSelected('')
              setSelectedLabel('')
            }}
          >
            Clear
          </button>
        )}
      </div>
      {!disabled && (
        <div className="grid gap-1.5 rounded-lg border border-[#d9e2e5] bg-white p-2">
          <input
            type="search"
            className={field + ' min-h-9 text-xs'}
            placeholder={`Search ${modules[relation].label.toLowerCase()}…`}
            aria-label={`Search ${modules[relation].label.toLowerCase()}`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {error && <p className="px-1 text-xs text-red-700">{error}</p>}
          <div className="max-h-40 overflow-auto divide-y divide-slate-100">
            {loading ? (
              <p className="px-2 py-2 text-xs text-slate-500">Loading options…</p>
            ) : results.rows.length === 0 ? (
              <p className="px-2 py-2 text-xs text-slate-500">No matching active records.</p>
            ) : (
              results.rows.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSelected(item.id)
                    setSelectedLabel(String(item.name))
                  }}
                  className={`flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left text-xs hover:bg-blue-50 ${selected === item.id ? 'bg-blue-50 font-semibold text-blue-700' : 'text-slate-700'}`}
                >
                  <span className="truncate">{item.name}</span>
                  <span className="shrink-0 text-[11px] text-slate-400">
                    {String(item[modules[relation].code] ?? '')}
                  </span>
                </button>
              ))
            )}
          </div>
          {results.pages > 1 && (
            <div className="flex items-center justify-between border-t border-slate-100 pt-1.5 text-[11px] text-slate-500">
              <button
                type="button"
                className="font-semibold text-blue-600 disabled:text-slate-300"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => p - 1)}
              >
                Prev
              </button>
              <span>
                Page {page} of {results.pages} ({results.total})
              </span>
              <button
                type="button"
                className="font-semibold text-blue-600 disabled:text-slate-300"
                disabled={page >= results.pages || loading}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function RecordForm({
  module,
  selection,
  readOnly,
  close,
  saved,
}: {
  module: Module
  selection: Row | 'new'
  readOnly: boolean
  close: () => void
  saved: () => void
}) {
  const row = selection === 'new' ? null : selection
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (readOnly) return
    setBusy(true)
    setError('')
    const data = new FormData(event.currentTarget)
    const missingRelation = inputs[module].find(
      (f) => f.kind === 'relation' && f.required && !String(data.get(f.key) ?? '').trim(),
    )
    if (missingRelation) {
      setError(`${missingRelation.label} is required.`)
      setBusy(false)
      return
    }
    try {
      await store(module, row ? `?id=${encodeURIComponent(row.id)}` : '', {
        method: row ? 'PATCH' : 'POST',
        body: { ...Object.fromEntries(data), active: data.get('active') === 'active' },
      })
      saved()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      title={`${readOnly ? 'View' : row ? 'Edit' : 'Add'} ${modules[module].singular}`}
      close={close}
    >
      <form className="grid gap-4" onSubmit={submit}>
        <Notice text={error} />
        <fieldset disabled={readOnly || busy} className="grid gap-4 sm:grid-cols-2">
          {inputs[module]
            .filter((f) => !row || f.kind !== 'password')
            .map(({ key, label, kind, required, relation, options }) => {
              const raw = row?.[key]
              const value =
                raw == null
                  ? ''
                  : kind === 'money'
                    ? (Number(raw) / 100).toFixed(2)
                    : kind === 'date'
                      ? String(raw).slice(0, 10)
                      : String(raw)
              return (
                <label
                  key={key}
                  className={`grid content-start gap-1.5 text-sm font-semibold ${kind === 'textarea' || kind === 'relation' ? 'sm:col-span-2' : ''}`}
                >
                  {label}
                  {required ? ' *' : ''}
                  {kind === 'textarea' ? (
                    <textarea
                      className={`${field} min-h-24 py-2`}
                      name={key}
                      defaultValue={value}
                      maxLength={2000}
                      required={required}
                    />
                  ) : kind === 'relation' && relation ? (
                    <RelationSelect
                      name={key}
                      relation={relation}
                      initialValue={value}
                      required={required}
                      disabled={readOnly || busy}
                    />
                  ) : kind === 'select' ? (
                    <select
                      className={field}
                      name={key}
                      defaultValue={value}
                      required={required}
                    >
                      <option value="">Select…</option>
                      {value && !options?.includes(value) && <option value={value}>{value}</option>}
                      {options?.map((item) => <option key={item}>{item}</option>)}
                    </select>
                  ) : (
                    <input
                      className={field}
                      name={key}
                      defaultValue={value}
                      required={required}
                      type={kind === 'money' ? 'text' : (kind ?? 'text')}
                      min={kind === 'number' ? 0 : undefined}
                      max={kind === 'number' ? 1_000_000 : undefined}
                      inputMode={kind === 'money' ? 'decimal' : undefined}
                      maxLength={kind === 'password' ? 128 : 160}
                      minLength={kind === 'password' ? 12 : undefined}
                      autoComplete={kind === 'password' ? 'new-password' : 'off'}
                    />
                  )}
                </label>
              )
            })}
          <label className="grid gap-1.5 text-sm font-semibold">
            Record status
            <select
              className={field}
              name="active"
              defaultValue={row?.active === false ? 'archived' : 'active'}
            >
              <option value="active">Active</option>
              <option value="archived">Archived</option>
            </select>
          </label>
        </fieldset>
        <div className="flex justify-end gap-2">
          <button className={outline} type="button" onClick={close}>
            {readOnly ? 'Close' : 'Cancel'}
          </button>
          {!readOnly && (
            <button className={primary} disabled={busy}>
              {busy ? 'Saving…' : 'Save record'}
            </button>
          )}
        </div>
      </form>
    </Dialog>
  )
}
