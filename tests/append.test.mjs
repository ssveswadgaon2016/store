import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendOnce } from '../src/lib/append.ts'

function counter() {
  const ledger = []
  const submit = (key, lost = false) =>
    appendOnce(
      async () => ledger.find((row) => row.key === key) ?? null,
      async () => {
        const position = ledger.length
        assert.equal(position, 0, 'No stock left')
        return {
          async insert() {
            if (ledger[position]) throw Error('Simulated unique violation')
            const sale = { key, position }
            ledger.push(sale)
            if (lost) throw Error('Response lost')
            return sale
          },
          async checkConflict() {
            if (ledger[position]) throw Error('Review stock')
          },
        }
      },
    )
  return { ledger, submit }
}

test('racing submissions never retry a stale position after a simulated unique conflict', async () => {
  const { ledger, submit } = counter()
  const results = await Promise.allSettled([submit('a'), submit('b')])
  assert.equal(ledger.length, 1)
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  assert.match(results.find((r) => r.status === 'rejected').reason.message, /Review stock/)
})
test('same key race, lost response and subsequent replay return the same posting', async () => {
  const { ledger, submit } = counter()
  const [a, b] = await Promise.all([submit('a', true), submit('a')])
  assert.equal(a, b)
  assert.equal(a, await submit('a'))
  assert.equal(ledger.length, 1)
})
