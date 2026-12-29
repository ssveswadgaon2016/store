import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildAuditEntry, diffAuditChanges, isSensitiveField } from '../src/lib/audit.ts'

test('audit diff records before/after field changes and never logs passwords, tokens, or secrets', () => {
  assert.equal(isSensitiveField('password'), true)
  assert.equal(isSensitiveField('resetPasswordToken'), true)
  assert.equal(isSensitiveField('apiKey'), true)
  assert.equal(isSensitiveField('clientSecret'), true)
  assert.equal(isSensitiveField('hash'), true)
  assert.equal(isSensitiveField('salt'), true)
  assert.equal(isSensitiveField('name'), false)

  const entry = buildAuditEntry({
    action: 'update',
    resource: 'users',
    recordId: 'u-1',
    actorId: 'admin-1',
    actorCollection: 'admins',
    timestamp: '2026-01-01T00:00:00.000Z',
    passwordChanged: true,
    previousDoc: {
      id: 'u-1',
      name: 'Old Name',
      role: 'Sales Operator',
      active: true,
      password: 'old-secret-password',
      hash: 'old-hash',
      salt: 'old-salt',
      resetPasswordToken: 'tok-123',
      sessions: [{ id: 's1' }],
      updatedAt: '2025-12-31T00:00:00.000Z',
    },
    doc: {
      id: 'u-1',
      name: 'New Name',
      role: 'Sales Operator',
      active: false,
      password: 'new-super-secret-password',
      hash: 'new-hash',
      salt: 'new-salt',
      resetPasswordToken: 'tok-456',
      sessions: [{ id: 's2' }],
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  })

  assert.equal(entry.actorId, 'admin-1')
  assert.equal(entry.resource, 'users')
  assert.equal(entry.timestamp, '2026-01-01T00:00:00.000Z')
  assert.deepEqual(entry.changes, [
    { field: 'name', before: 'Old Name', after: 'New Name' },
    { field: 'active', before: true, after: false },
    { field: 'passwordChanged', before: null, after: true },
  ])
  const serialized = JSON.stringify(entry)
  assert.equal(serialized.includes('secret'), false)
  assert.equal(serialized.includes('tok-'), false)
  assert.equal(serialized.includes('new-hash'), false)
  assert.equal(serialized.includes('new-salt'), false)
})

test('audit diff normalizes relation objects to IDs and truncates long strings', () => {
  const longText = 'x'.repeat(600)
  const changes = diffAuditChanges(
    'create',
    null,
    {
      category: { id: 'cat-42', name: 'Uniforms' },
      description: longText,
      api_key: 'should-be-ignored',
    },
  )
  assert.deepEqual(
    changes.map((c) => c.field),
    ['category', 'description'],
  )
  assert.equal(changes[0].after, 'cat-42')
  assert.equal(changes[1].after.length, 501)
})

test('payload config disables MCP endpoint, OAuth, and store collection tools', () => {
  const cfg = readFileSync(new URL('../src/payload.config.ts', import.meta.url), 'utf8')
  assert.match(cfg, /disabled:\s*true/)
  assert.match(cfg, /oauth:\s*false/)
  assert.match(cfg, /req\.user\?\.collection === 'admins'/)
  for (const slug of ['users', 'counter-entries', 'store-audit', 'students', 'suppliers', 'products']) {
    assert.match(cfg, new RegExp(`['"]?${slug}['"]?:\\s*\\{\\s*tools:\\s*disabledCollectionTools\\s*\\}`))
  }
})

test('operations and counter UI retain print, expense label, relation search, and POS guards', () => {
  const ops = readFileSync(new URL('../src/app/(frontend)/operations.tsx', import.meta.url), 'utf8')
  const counter = readFileSync(new URL('../src/app/(frontend)/counter.tsx', import.meta.url), 'utf8')
  const app = readFileSync(new URL('../src/app/(frontend)/store-app.tsx', import.meta.url), 'utf8')
  assert.match(ops, /print:hidden[\s\S]{0,120}Storage & transit/)
  assert.doesNotMatch(ops, /Category and description/)
  assert.match(ops, /Description \/ reference/)
  assert.match(counter, /isLowStock/)
  assert.doesNotMatch(counter, /qty <= 5/)
  assert.match(counter, /qtyText/)
  assert.match(counter, /validateQuantities/)
  assert.match(counter, /toLowerCase\(\)/)
  assert.match(app, /function RelationSelect/)
  assert.match(app, /Page \{page\} of \{results\.pages\}/)
})
