import { test } from 'node:test'
import assert from 'node:assert/strict'
import { post, saleDocument } from '../src/lib/billing.ts'
const product = {
  id: 'p:1',
  sku: 'UN',
  name: 'Shirt',
  price: 1011,
  cost: 500,
  rate: 5,
  qty: 0,
  value: 0,
}
const run = (items, body, student) => post(items, 2, 'Store Manager', 'Desk', body, student)
const opening = run([product], {
  kind: 'stock',
  lines: [{ ...product, units: 2 }],
  reason: 'Opening',
})
const sale = { kind: 'sale', lines: [{ ...product, units: 2 }], Cash: 1000, UPI: 1123 }
test('sale generates exact mixed-payment invoice and balanced stock cost', () => {
  const b = run(opening.lines, sale)
  assert.equal(b.number, 'INV-000002')
  assert.equal(b.total, 2123)
  assert.equal(b.tax, 101)
  assert.equal(b.paid, b.total)
  assert.equal(b.lines[0].qty, 0)
  assert.equal(b.journal.Inventory, -1000)
  assert.equal(
    Object.values(b.journal).reduce((a, b) => a + b),
    0,
  )
  assert.throws(() => run(b.lines, sale), /Insufficient/)
})
test('partial or credit sale requires a student', () => {
  const partial = { ...sale, UPI: 0 }
  assert.throws(() => run(opening.lines, partial), /student/)
  const b = run(opening.lines, { ...partial, studentId: '1' }, 'Student')
  assert.equal(b.due, 1123)
  assert.equal(b.journal.Receivables, 1123)
})
test('reject duplicate lines, tampered price, overpayment and unauthorised posting', () => {
  for (const patch of [
    { lines: [...sale.lines, ...sale.lines] },
    { lines: [{ ...product, price: 1, units: 1 }] },
    { Card: 1 },
  ])
    assert.throws(() => run(opening.lines, { ...sale, ...patch }))
  assert.throws(() => post(opening.lines, 2, 'Accountant', 'Desk', sale))
})
test('invoice and receipt retain original identifiers, prices, payments and balance', () => {
  const bill = run(opening.lines, { ...sale, UPI: 0, studentId: '1' }, 'A student · Class 4')
  const snapshot = JSON.parse(JSON.stringify(bill))
  const invoice = saleDocument(snapshot, false),
    receipt = saleDocument(snapshot, true)
  assert.equal(invoice.heading, 'Sales invoice INV-000002')
  assert.equal(invoice.lines[0].price, 1011)
  assert.equal(receipt.heading, 'Payment receipt RCT-000002')
  assert.equal(receipt.summary.Cash, 1000)
  assert.equal(invoice.summary.Outstanding, 1123)
  assert.equal(invoice.summary.Paid, receipt.summary.Paid)
  assert.throws(() => saleDocument(opening, false))
  const credit = run(opening.lines, { ...sale, UPI: 0, Cash: 0, studentId: '1' }, 'A student')
  assert.equal(saleDocument(credit, false).summary.Outstanding, 2123)
  assert.throws(() => saleDocument(credit, true))
})
