import test from 'node:test'
import assert from 'node:assert/strict'
import {
  operation,
  project,
  post,
  visibleEntry,
  statements,
  warehouses,
  permitted,
  buildLedgerState,
  cloneLedgerState,
  applyLedgerEntry,
  finalizeLedgerState,
  isLowStock,
  itemArchiveBlockReason,
  referencedItemIds,
} from '../src/lib/billing.ts'
const manager = 'Super Admin'
function fixture() {
  const item = {
    id: 'p:1',
    sku: 'B',
    name: 'Book',
    cost: 450,
    price: 800,
    rate: 5,
    qty: 0,
    value: 0,
    barcode: '',
  }
  const history = []
  function append(entry) {
    history.push(entry)
    for (const line of entry.lines) {
      item.qty = line.qty
      item.value = line.value
    }
    return entry.number
  }
  function run(kind, source, fields = {}, role = manager, actor = { id: 'u:checker', name: 'Manager' }) {
    const makerActions = ['order', 'transfer', 'request']
    const who = makerActions.includes(kind) && actor.id === 'u:checker' && role === manager
      ? { id: 'u:maker', name: 'Buyer' }
      : actor
    return append(
      operation(
        history,
        [item],
        role,
        who.name,
        {
          kind,
          source,
          expectedRemaining: project(history).get(source)?.remaining,
          reason: 'ref',
          method: 'UPI',
          item: item.id,
          ...(kind === 'refund'
            ? { credits: [{ id: item.id, units: 2, expectedReturned: 0 }] }
            : {}),
          ...fields,
        },
        { name: 'Vendor', id: 'v' },
        { actorId: who.id },
      ),
    )
  }
  function sale() {
    return append(
      post(
        [item],
        history.length + 1,
        manager,
        'Desk',
        { kind: 'sale', lines: [{ ...item, units: 2 }], Cash: 1000, studentId: 's' },
        'Student',
      ),
    )
  }
  const order = run('order', null, { ordered: [{ units: 6, id: item.id, cost: 450 }] })
  run('approve', order)
  return { item, history, order, run, sale }
}
test('partial receipts only add accepted stock; invoices do not repeat stock', () => {
  const { item, history, order, run } = fixture()
  assert.equal(item.qty, 0)
  const grn = run('receive', order, { units: 3 })
  assert.equal(item.qty, 3)
  assert.throws(() => run('receive', order, { units: 4 }))
  const pi = run('invoice', grn, { units: 2 })
  assert.equal(item.qty, 3)
  assert.throws(() => run('invoice', grn, { units: 1 }))
  assert.throws(() => run('invoice', grn, { units: 2, reason: 'other' }))
  run('pay', pi, { amount: 500 })
  assert.equal(project(history).get(pi).remaining, 400)
  assert.throws(() => run('pay', pi, { amount: 401 }))
  run('pay', pi, { amount: 400 })
  assert.equal(project(history).get(pi).remaining, 0)
})
test('stale confirmations and divergent stock projections fail closed', () => {
  const { history, order, run } = fixture()
  run('receive', order, { units: 2 })
  assert.throws(() => run('receive', order, { units: 1, expectedRemaining: 6 }), /balance changed/)
  history.at(-1).lines[0].qty++
  assert.throws(() => project(history), /movement mismatch/)
})
test('partial collection and full return reverse only collected money and restore original cost', () => {
  const { item, history, order, run, sale } = fixture()
  run('receive', order, { units: 3 })
  const bill = sale()
  run('collect', bill, { amount: 500 })
  assert.equal(project(history).get(bill).remaining, 180)
  assert.throws(() => run('collect', bill, { amount: 181 }))
  assert.throws(() => run('refund', bill, {}, 'Sales Operator'))
  run('refund', bill)
  assert.equal(history.at(-1).paid, 1500)
  assert.equal(item.qty, 3)
  assert.equal(item.value, 1350)
  assert.equal(project(history).get(bill).remaining, 0)
  assert.throws(() => run('refund', bill))
  assert.throws(() => run('collect', bill, { amount: 1 }))
  for (const account of ['Sales', 'GST payable', 'Receivables', 'Cost of goods sold'])
    assert.equal(
      history.reduce((sum, e) => sum + (e.journal[account] || 0), 0),
      0,
    )
  assert.equal(visibleEntry('Purchase Manager', history.at(-1)), false)
})
test('expenses reverse once and ledger corruption stops posting', () => {
  const { history, run } = fixture()
  const expense = run('expense', null, { payee: 'Vendor', amount: 1200 })
  run('reverse', expense)
  assert.throws(() => run('reverse', expense))
  assert.equal(history.at(-1).journal.Expenses, -1200)
  history.at(-1).journal.Bank = 12
  assert.throws(() => project(history))
})

test('order approval, per-line receipt limits, damage and shortage tracking', () => {
  const { history, item, run } = fixture()
  const other = { ...item, id: 'p:2', cost: 200 }
  const order = operation(
    history,
    [item, other],
    'Purchase Manager',
    'Buyer',
    { kind: 'order', ordered: [item, other].map((i) => ({ id: i.id, units: 3, cost: i.cost })) },
    { id: 'v', name: 'Vendor' },
  )
  history.push(order)
  assert.equal(order.total, 1950)
  assert.throws(() => run('receive', order.number, { units: 1 }))
  assert.throws(() => run('approve', order.number, {}, 'Purchase Manager'))
  run('approve', order.number)
  assert.throws(() => run('approve', order.number))
  assert.throws(() => run('receive', order.number, { units: 4 }))
  assert.throws(() => run('receive', order.number, { units: 2, short: 2 }))
  run('receive', order.number, { units: 1, damaged: 1, short: 1 })
  assert.deepEqual(
    project(history)
      .get(order.number)
      .ordered.map((l) => l.open),
    [2, 3],
  )
  assert.equal(item.qty, 1)
  assert.equal(order.ordered[0].open, 3)
})

test('legacy single-item orders remain receivable without rewriting records', () => {
  const { history, item, run, order } = fixture()
  history.pop()
  delete history[0].ordered
  history[0].orderItem = { ...item }
  run('receive', order, { units: 3 })
  assert.equal(project(history).get(order).remaining, 3)
})

test('two partial credits conserve rounded tax, original cost and cash after debt cancellation', () => {
  const { history, item, run, order, sale } = fixture()
  run('receive', order, { units: 3 })
  item.price = 1011
  const bill = sale()
  const one = (expectedReturned) => ({ credits: [{ id: item.id, units: 1, expectedReturned }] })
  run('refund', bill, one(0))
  assert.equal(project(history).get(bill).remaining, 61)
  assert.equal(history.at(-1).paid, 0)
  assert.throws(() => run('refund', bill, one(0)))
  run('refund', bill, one(1))
  assert.equal(history.at(-1).paid, 1000)
  assert.equal(item.value, 1350)
  assert.equal(statements(history).profit, 0)
  assert.equal(statements(history).totals.get('GST payable'), 0)
  assert.throws(() => run('refund', bill, one(2)))
  history.at(-1).lines[0].amount++
  assert.throws(() => project(history), /Credit line/)
})

test('counts and loss use reviewed stock and reconcile to earnings', () => {
  const { history, item, run, order } = fixture()
  run('receive', order, { units: 3 })
  const reviewed = { expectedQty: 3, expectedValue: 1350, cost: 450, units: 1 }
  assert.throws(() => run('damage', null, reviewed, 'Sales Operator'))
  run('damage', null, reviewed, 'Inventory Manager')
  assert.throws(() => run('count', null, reviewed))
  run('count', null, { ...reviewed, expectedQty: 2, expectedValue: 900, units: 0 })
  assert.equal(item.value, 0)
  project(history)
  const { profit, balance } = statements(history)
  assert.equal(profit, -1350)
  assert.equal(balance['Total assets'], balance['Liabilities and equity'])
})

test('supplier advance, instalment, debit note against paid goods and application to next invoice', () => {
  const { history, item, run, order } = fixture()
  const adv = run('advance', null, { amount: 500, paymentRef: 'ADV001' })
  const grn = run('receive', order, { units: 4 })
  const pi = run('invoice', grn, { units: 2 })
  run('apply', pi, { applied: adv, expectedCredit: 500, amount: 500 })
  assert.throws(() => run('apply', pi, { applied: adv, expectedCredit: 500, amount: 1 }))
  assert.throws(() => run('pay', pi, { amount: 400, paymentRef: 'adv001' }))
  run('pay', pi, { amount: 400, paymentRef: 'PV001' })
  const note = run('debit', pi, { units: 1, expectedReturned: 0 })
  assert.equal(project(history).get(note).credit, 450)
  assert.equal(item.qty, 3)
  assert.throws(() => run('debit', pi, { units: 2, expectedReturned: 1 }))
  const next = run('invoice', grn, { units: 2, reason: 'second' })
  run('apply', next, { applied: note, expectedCredit: 450, amount: 450 })
  assert.equal(project(history).get(next).remaining, 450)
  const { balance, profit } = statements(history)
  assert.equal(balance.Payables, 450)
  assert.equal(balance['Supplier advances'], 0)
  assert.equal(balance.Bank, -900)
  assert.equal(profit, 0)
})

test('discarded student return issues credit without restocking and settles future dues once', () => {
  const { history, item, run, order, sale } = fixture()
  run('receive', order, { units: 5 })
  const bill = sale()
  const credit = run('refund', bill, { method: 'Store credit', discarded: true })
  assert.equal(item.qty, 3)
  assert.equal(statements(history).profit, -900)
  assert.equal(project(history).get(credit).credit, 1000)
  const next = sale()
  run('redeem', next, { amount: 680, applied: credit, expectedCredit: 1000 })
  assert.equal(project(history).get(next).remaining, 0)
  assert.equal(statements(history).balance['Store credit'], 320)
  assert.throws(() => run('redeem', next, { amount: 1, applied: credit, expectedCredit: 320 }))
})

test('transfer approval and receipt conserve valuation both directions; no double receipt', () => {
  const { history, item, run, order } = fixture()
  run('receive', order, { units: 4 })
  for (const inbound of [false, true]) {
    const tr = run('transfer', null, { location: 'North', units: 2, inbound })
    assert.throws(() => run('dispatch', tr, {}, 'Inventory Manager'))
    const dispatch = run('dispatch', tr)
    assert.equal(item.qty, 2)
    assert.equal(statements(history).balance['In transit'], 900)
    run('arrival', dispatch)
    assert.throws(() => run('arrival', dispatch))
    assert.equal(warehouses(history).get('NORTH:p:1').qty, inbound ? 0 : 2)
    assert.equal(statements(history).balance['Total assets'], 1800)
  }
  assert.equal(item.qty, 4)
  assert.equal(item.value, 1800)
})

test('kit component sale deducts exact units and blocks exhausted component', () => {
  const { item } = fixture()
  const items = [
    { ...item, qty: 2, value: 900 },
    { ...item, id: 'p:2', qty: 2, value: 900 },
  ]
  const kit = operation([], items, 'Inventory Manager', 'Stock', {
    kind: 'kit',
    reason: 'Class 1',
    ordered: items.map((i, k) => ({ id: i.id, units: k + 1 })),
  })
  const cart = {
    kind: 'sale',
    Cash: 2520,
    lines: kit.components.map((c, i) => ({ ...items[i], ...c })),
  }
  const sale = post(items, 2, 'Sales Operator', 'POS', cart)
  assert.deepEqual(
    sale.lines.map((l) => l.qty),
    [1, 0],
  )
  assert.throws(() => post(sale.lines, 3, 'Sales Operator', 'POS', cart), /Insufficient/)
})

test('role matrix covers financial and physical controls for all six staff roles', () => {
  for (const [role, flags] of Object.entries({
    'Super Admin': '111111',
    'Store Manager': '011111',
    'Inventory Manager': '001000',
    'Sales Operator': '000001',
    'Purchase Manager': '100010',
    Accountant: '100001',
  })) {
    assert.equal(
      ['advance', 'dispatch', 'kit', 'refund', 'debit', 'redeem']
        .map((action) => Number(permitted(role, action)))
        .join(''),
      flags,
      role,
    )
  }
})

test('expense approval is separate from request, posts once and reverses in category', () => {
  const { history, run } = fixture()
  const req = run(
    'request',
    null,
    { category: 'Freight', amount: 1250, payee: 'Transport' },
    'Accountant',
    { id: 'u:accountant', name: 'Accountant' },
  )
  assert.equal(statements(history).profit, 0)
  assert.throws(() => run('authorize', req, {}, 'Accountant'))
  const paid = run('authorize', req)
  assert.throws(() => run('authorize', req))
  assert.equal(statements(history).profit, -1250)
  run('reverse', paid)
  assert.equal(history.at(-1).category, 'Freight')
  assert.equal(statements(history).profit, 0)
  project(history)
})

test('financial close rejects future, repeated and backdated postings', () => {
  const { history, run } = fixture()
  const through = '2024-03-31'
  assert.throws(() => run('close', null, { through }, 'Accountant'))
  assert.throws(() => run('close', null, { through: '2099-03-31' }))
  run('close', null, { through })
  assert.throws(() => run('close', null, { through }))
  run('expense', null, { payee: 'Vendor', amount: 500 })
  history.at(-1).date = '2024-03-31T18:29:59Z'
  assert.throws(() => project(history), /closed/)
  history.at(-1).date = '2024-03-31T18:30:00Z'
  project(history)
})

test('balance sheet liability lines sum strictly to Total liabilities without double-counting Store credit', () => {
  const { history, run, sale, order } = fixture()
  run('receive', order, { units: 6 })
  run('invoice', history.at(-1).number, { units: 2, reason: 'PI-1' })
  const bill = sale()
  run('refund', bill, { method: 'Store credit' })
  const tr = run('transfer', null, { location: 'North', units: 1, inbound: false })
  run('dispatch', tr)
  run('advance', null, { amount: 250, paymentRef: 'ADV-BS-1' })
  const { balance } = statements(history)
  const assetSum =
    balance.Warehouse +
    balance['In transit'] +
    balance.Cash +
    balance.Bank +
    balance.Inventory +
    balance.Receivables +
    balance['Supplier advances']
  const liabilitySum =
    balance['Store credit'] +
    balance.Payables +
    balance['GST payable'] +
    balance['Uninvoiced receipts']
  const equitySum = balance['Stock adjustment reserve'] + balance['Cumulative earnings']
  assert.equal(balance['Store credit'], 1000)
  assert.equal(balance['Uninvoiced receipts'], 1800)
  assert.equal(balance.Payables, 900)
  assert.equal(assetSum, balance['Total assets'])
  assert.equal(liabilitySum, balance['Total liabilities'])
  assert.equal(liabilitySum + equitySum, balance['Liabilities and equity'])
  assert.equal(balance['Total assets'], balance['Liabilities and equity'])
})

test('maker/checker prevents self-approval on POs, transfers, and expense requests while allowing distinct IDs', () => {
  const { history, item, run, order } = fixture()
  const po = run('order', null, { ordered: [{ units: 2, id: item.id, cost: 450 }] }, 'Store Manager', {
    id: 'u:same',
    name: 'Alice',
  })
  assert.throws(
    () => run('approve', po, {}, 'Store Manager', { id: 'u:same', name: 'Alice' }),
    /own purchase order/,
  )
  // Different actorId sharing the same display name is allowed.
  run('approve', po, {}, 'Store Manager', { id: 'u:other', name: 'Alice' })
  // Legacy entry without actorId falls back to case-insensitive name check.
  history.push({
    ...history.find((e) => e.number === po),
    number: 'PO-LEGACY',
    actorId: undefined,
    cashier: 'Sam',
  })
  assert.throws(
    () => run('approve', 'PO-LEGACY', {}, 'Store Manager', { id: 'u:sam2', name: 'sam' }),
    /own purchase order/,
  )
  run('receive', order, { units: 2 })
  const tr = run('transfer', null, { location: 'East', units: 1 }, 'Store Manager', {
    id: 'u:tr1',
    name: 'Maker',
  })
  assert.throws(
    () => run('dispatch', tr, {}, 'Store Manager', { id: 'u:tr1', name: 'Maker' }),
    /own transfer request/,
  )
  run('dispatch', tr, {}, 'Store Manager', { id: 'u:tr2', name: 'Checker' })
  const er = run(
    'request',
    null,
    { category: 'Stationery', amount: 100, payee: 'Shop' },
    'Accountant',
    { id: 'u:acc', name: 'Pat' },
  )
  assert.throws(
    () => run('authorize', er, {}, 'Super Admin', { id: 'u:acc', name: 'Pat' }),
    /own expense request/,
  )
  run('authorize', er, {}, 'Super Admin', { id: 'u:admin', name: 'Boss' })
})

test('backdated posting dates and invalid close dates are rejected', () => {
  const { history, item, run } = fixture()
  assert.throws(
    () =>
      post([item], history.length + 1, manager, 'Desk', {
        kind: 'stock',
        date: '2020-01-01T00:00:00Z',
        lines: [{ ...item, units: 1 }],
        reason: 'backdate',
      }),
    /cannot be backdated/,
  )
  assert.throws(() => run('expense', null, { payee: 'V', amount: 100, postingDate: '2020-01-01' }), /cannot be backdated/)
  assert.throws(() => run('close', null, { through: '2024-03-30' }), /March year-end/)
  assert.throws(() => run('close', null, { through: '2024-04-01' }), /March year-end/)
  history.push({ ...history[0], number: 'BAD-DATE', date: 'not-a-date', journal: {} })
  assert.throws(() => project(history), /Invalid document date/)
})

test('archived items reject new postings but still complete open flows and block unsafe archival', () => {
  const { history, item, run, order, sale } = fixture()
  assert.match(itemArchiveBlockReason(buildLedgerState(history), item.id) ?? '', /purchase order/)
  const grn = run('receive', order, { units: 6 })
  assert.match(itemArchiveBlockReason(buildLedgerState(history), item.id) ?? '', /counter stock/)
  const bill = sale()
  const tr = run('transfer', null, { location: 'North', units: 2, inbound: false })
  const disp = run('dispatch', tr)
  const dispEntry = history.at(-1)
  const archived = { ...item, active: false }
  assert.throws(
    () =>
      post([archived], history.length + 1, manager, 'Desk', {
        kind: 'sale',
        lines: [{ ...archived, units: 1 }],
        Cash: 840,
      }),
    /archived/,
  )
  assert.throws(
    () =>
      operation(
        history,
        [archived],
        'Purchase Manager',
        'Buyer',
        { kind: 'order', ordered: [{ id: archived.id, units: 1, cost: 450 }] },
        { id: 'v', name: 'Vendor' },
      ),
    /prices|archived|active|Check/,
  )
  // Pending arrival, refund, and damage still work on archived items.
  const arrival = operation(
    history,
    [archived],
    'Inventory Manager',
    'Stock',
    {
      kind: 'arrival',
      source: disp,
      expectedRemaining: 1,
      reason: 'arrived',
    },
    undefined,
    { actorId: 'u:inv' },
  )
  history.push(arrival)
  // Outbound dispatch reduced counter stock; arrival moves goods from transit to warehouse.
  assert.equal(arrival.lines.length, 0)
  Object.assign(archived, { qty: dispEntry.lines[0].qty, value: dispEntry.lines[0].value })
  Object.assign(item, { qty: archived.qty, value: archived.value })
  const refEntry = operation(
    history,
    [archived],
    manager,
    'Manager',
    {
      kind: 'refund',
      source: bill,
      expectedRemaining: project(history).get(bill).remaining,
      reason: 'return',
      method: 'UPI',
      credits: [{ id: archived.id, units: 1, expectedReturned: 0 }],
    },
    undefined,
    { actorId: 'u:mgr' },
  )
  history.push(refEntry)
  Object.assign(archived, { qty: refEntry.lines[0].qty, value: refEntry.lines[0].value })
  Object.assign(item, { qty: archived.qty, value: archived.value })
  run('invoice', grn, { units: 6, reason: 'ALL-PI' })
  // Still blocked because counter stock remains.
  assert.match(itemArchiveBlockReason(buildLedgerState(history), item.id) ?? '', /counter stock/)
  // Write off counter stock -> still blocked because 2 units remain in NORTH storage.
  run('damage', null, { expectedQty: item.qty, expectedValue: item.value, cost: 450, units: item.qty })
  Object.assign(archived, { qty: item.qty, value: item.value })
  assert.match(itemArchiveBlockReason(buildLedgerState(history), item.id) ?? '', /storage \(NORTH\)/)
  // Inbound transfer from storage back to Counter works even for an archived product.
  const backReq = operation(
    history,
    [archived],
    'Inventory Manager',
    'Stock',
    { kind: 'transfer', location: 'North', units: 2, inbound: true, item: archived.id, reason: 'recall' },
    undefined,
    { actorId: 'u:inv' },
  )
  history.push(backReq)
  const backDisp = operation(
    history,
    [archived],
    'Store Manager',
    'Manager',
    { kind: 'dispatch', source: backReq.number, expectedRemaining: 1, reason: 'recall' },
    undefined,
    { actorId: 'u:mgr' },
  )
  history.push(backDisp)
  const backArr = operation(
    history,
    [archived],
    'Inventory Manager',
    'Stock',
    { kind: 'arrival', source: backDisp.number, expectedRemaining: 1, reason: 'recall' },
    undefined,
    { actorId: 'u:inv' },
  )
  history.push(backArr)
  Object.assign(item, { qty: backArr.lines[0].qty, value: backArr.lines[0].value })
  assert.match(itemArchiveBlockReason(buildLedgerState(history), item.id) ?? '', /counter stock/)
  // Write off final 2 units -> archive now allowed, and referencedItemIds still retains it.
  run('damage', null, { expectedQty: item.qty, expectedValue: item.value, cost: 450, units: item.qty })
  assert.equal(itemArchiveBlockReason(buildLedgerState(history), item.id), null)
  assert.equal(referencedItemIds(buildLedgerState(history)).has(item.id), true)
})

test('incremental ledger replay matches full project replay exactly', () => {
  const { history, item, run, order, sale } = fixture()
  const base = buildLedgerState(history)
  run('receive', order, { units: 4 })
  const bill = sale()
  run('collect', bill, { amount: 200 })
  const inc = cloneLedgerState(base)
  for (const e of history.slice(base.count)) applyLedgerEntry(inc, e)
  finalizeLedgerState(inc)
  const full = buildLedgerState(history)
  assert.deepEqual([...inc.docs.entries()], [...full.docs.entries()])
  assert.deepEqual([...inc.stockState.entries()], [...full.stockState.entries()])
  assert.equal(inc.count, full.count)
  assert.equal(item.qty, 2)
})

test('low-stock alerts respect configured reorderLevel instead of hardcoded 5', () => {
  assert.equal(isLowStock({ qty: 3, active: true, reorderLevel: null }), false)
  assert.equal(isLowStock({ qty: 3, active: true, reorderLevel: 0 }), false)
  assert.equal(isLowStock({ qty: 3, active: true, reorderLevel: 2 }), false)
  assert.equal(isLowStock({ qty: 10, active: true, reorderLevel: 10 }), true)
  assert.equal(isLowStock({ qty: 11, active: true, reorderLevel: 10 }), false)
  assert.equal(isLowStock({ qty: 0, active: false, reorderLevel: 10 }), false)
})
