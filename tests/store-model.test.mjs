import test from 'node:test'
import assert from 'node:assert/strict'
import { can, inputs, isModule, modules, parsePaise, roles } from '../src/lib/store-model.ts'

test('a non-staff role or an inherited object key never grants access', () => {
  for (const role of [null, undefined, '', 'admins', 'constructor', 'toString']) {
    for (const module of Object.keys(modules)) {
      assert.equal(can(role, module, 'read'), false)
      assert.equal(can(role, module, 'write'), false)
    }
  }
  assert.equal(isModule('constructor'), false)
  assert.equal(isModule('products'), true)
})

test('only Super Admin can provision staff through the operational app', () => {
  for (const role of roles) {
    assert.equal(can(role, 'users', 'write'), role === 'Super Admin')
    for (const key of Object.keys(modules)) {
      if (can(role, key, 'write')) assert.equal(can(role, key, 'read'), true)
    }
  }
  assert.equal(inputs.users.find((field) => field.key === 'role').options.includes('Super Admin'), false)
})

test('roles are limited by area and action', () => {
  assert.equal(can('Sales Operator', 'students', 'read'), true)
  assert.equal(can('Sales Operator', 'students', 'write'), false)
  assert.equal(can('Purchase Manager', 'suppliers', 'write'), true)
  assert.equal(can('Purchase Manager', 'students', 'read'), false)
  assert.equal(can('Inventory Manager', 'product-variants', 'write'), true)
  assert.equal(can('Inventory Manager', 'products', 'write'), false)
})

test('prices parse exactly as integer paise', () => {
  for (const [input, paise] of [['0', 0], ['0.09', 9], ['12345.6', 1234560], ['99999999.99', 9999999999]]) {
    assert.equal(parsePaise(input), paise)
  }
  for (const malformed of ['', '-1', '1.001', '1,000', '₹2', 'Infinity', '3e1', '100000000']) {
    assert.equal(parsePaise(malformed), null)
  }
})
