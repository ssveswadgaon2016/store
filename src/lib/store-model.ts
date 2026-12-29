export const roles = ['Super Admin', 'Store Manager', 'Sales Operator', 'Purchase Manager', 'Accountant', 'Inventory Manager'] as const
export type Role = typeof roles[number]
export const modules = {
  products: { label: 'Products', singular: 'product', description: 'Manage uniforms, books, stationery, and other sellable items.', code: 'sku', search: ['name', 'sku', 'barcode'] },
  'product-variants': { label: 'Product variants', singular: 'variant', description: 'Track sizes, colours, and distinct sellable SKUs.', code: 'sku', search: ['name', 'sku', 'barcode', 'size'] },
  categories: { label: 'Categories', singular: 'category', description: 'Organise your catalogue into product groups.', code: 'code', search: ['name', 'code'] },
  students: { label: 'Students', singular: 'student', description: 'Maintain independent student and guardian records.', code: 'admissionNumber', search: ['name', 'admissionNumber', 'parentMobile', 'standard', 'division'] },
  suppliers: { label: 'Suppliers', singular: 'supplier', description: 'Manage store vendors and purchasing contacts.', code: 'code', search: ['name', 'code', 'contact'] },
  'academic-years': { label: 'Academic years', singular: 'academic year', description: 'Configure reference years for students and book editions.', code: 'code', search: ['name', 'code'] },
  users: { label: 'Users & Permissions', singular: 'staff account', description: 'Provision staff accounts and assign predefined roles.', code: 'email', search: ['name', 'email'] },
} as const
export type Module = keyof typeof modules
export type Rule = 'read' | 'write'
const master = ['products', 'product-variants', 'categories'] as const
const grants: Record<Exclude<Role, 'Super Admin'>, { read: readonly Module[]; write: readonly Module[] }> = {
  'Store Manager': { read: [...master, 'students', 'suppliers', 'academic-years'], write: [...master, 'students', 'suppliers'] },
  'Sales Operator': { read: [...master, 'students', 'academic-years'], write: [] },
  'Purchase Manager': { read: [...master, 'suppliers', 'academic-years'], write: ['suppliers'] },
  'Accountant': { read: ['students', 'suppliers', 'academic-years'], write: [] },
  'Inventory Manager': { read: [...master, 'academic-years'], write: ['product-variants'] },
}
export function can(role: unknown, module: Module, rule: Rule) {
  return role === 'Super Admin' || (typeof role === 'string' && Object.hasOwn(grants, role) && grants[role as Exclude<Role, 'Super Admin'>][rule].includes(module))
}
export function isModule(value: string): value is Module {
  return Object.hasOwn(modules, value)
}
export function parsePaise(value: string) {
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(value)) return null
  const [rupees, paise = ''] = value.split('.')
  return Number(rupees) * 100 + Number(paise.padEnd(2, '0'))
}
export const rupees = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100)

export type Input = { key: string; label: string; kind?: 'email' | 'date' | 'number' | 'money' | 'textarea' | 'relation' | 'password' | 'select'; required?: boolean; relation?: Module; options?: readonly string[] }
const input = (key: string, label: string, kind?: Input['kind'], required = false): Input => ({ key, label, kind, required })
const rel = (key: string, label: string, relation: Module, required = false): Input => ({ key, label, kind: 'relation', relation, required })
const name = input('name', 'Name', undefined, true)
const sku = input('sku', 'SKU', undefined, true)
const barcode = input('barcode', 'Barcode')
const code = input('code', 'Code', undefined, true)
const prices = [input('purchasePaise', 'Purchase price (₹)', 'money', true), input('sellingPaise', 'Selling price (₹)', 'money', true)]
const year = rel('academicYear', 'Academic year', 'academic-years')
const gst: Input = {key:'gstRate',label:'GST % (added to price)',kind:'select',options:['0','3','5','12','18','28']}
export const inputs: Record<Module, Input[]> = {
  categories: [name, code, input('description', 'Description', 'textarea')],
  products: [name, sku, barcode, rel('category', 'Category', 'categories', true), input('brand', 'Brand'), input('unit', 'Unit of measurement', undefined, true), ...prices, gst, input('taxCode', 'Tax classification'), input('reorderLevel', 'Reorder level', 'number'), input('standard', 'Class / standard'), input('subject', 'Subject'), input('board', 'Board'), input('medium', 'Medium'), year, input('edition', 'Edition'), input('publisher', 'Publisher'), input('author', 'Author'), input('isbn', 'ISBN'), input('description', 'Description', 'textarea')],
  'product-variants': [name, sku, barcode, rel('product', 'Product', 'products', true), input('size', 'Size'), input('colour', 'Colour'), input('gender', 'Gender / fit'), input('house', 'School house'), year, ...prices],
  students: [name, input('admissionNumber', 'Admission number', undefined, true), input('guardian', 'Parent / guardian'), input('parentMobile', 'Parent mobile'), input('standard', 'Class / standard', undefined, true), input('division', 'Division'), input('rollNumber', 'Roll number'), { ...year, required: true }, input('address', 'Address', 'textarea')],
  suppliers: [name, code, input('contact', 'Contact person'), input('phone', 'Phone'), input('email', 'Email', 'email'), input('gstin', 'GSTIN'), input('pan', 'PAN'), input('paymentTerms', 'Payment terms'), input('address', 'Address', 'textarea')],
  'academic-years': [name, code, input('startDate', 'Start date', 'date', true), input('endDate', 'End date', 'date', true)],
  users: [name, input('email', 'Email address', 'email', true), { key: 'role', label: 'Role', kind: 'select', options: roles.slice(1), required: true }, input('password', 'Initial password', 'password', true)],
}
