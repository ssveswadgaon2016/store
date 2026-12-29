const SENSITIVE_KEY_PATTERN =
  /password|secret|token|apikey|api_key|salt|hash|session|cookie|authorization|credential/i

const IGNORED_AUDIT_KEYS = new Set([
  'id',
  'createdAt',
  'updatedAt',
  'createdBy',
  'updatedBy',
  'loginAttempts',
  'lockUntil',
  'resetPasswordToken',
  'resetPasswordExpiration',
  'resetPasswordRequestedAt',
  'sessions',
  'salt',
  'hash',
  'password',
  'collection',
  '_status',
])

export type AuditChange = {
  field: string
  before: string | number | boolean | null
  after: string | number | boolean | null
}

function normalizeAuditValue(value: unknown): string | number | boolean | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }
  if (typeof value === 'string') {
    return value.length > 500 ? value.slice(0, 500) + '…' : value
  }
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'object') {
    const candidate = value as Record<string, unknown>
    if (typeof candidate.id === 'string' || typeof candidate.id === 'number') {
      return String(candidate.id)
    }
    try {
      const json = JSON.stringify(value)
      return json.length > 500 ? json.slice(0, 500) + '…' : json
    } catch {
      return '[object]'
    }
  }
  return String(value)
}

export function isSensitiveField(field: string) {
  return SENSITIVE_KEY_PATTERN.test(field)
}

export function diffAuditChanges(
  operation: 'create' | 'update',
  previousDoc: Record<string, unknown> | null | undefined,
  doc: Record<string, unknown>,
  options?: {
    passwordChanged?: boolean
    allowedFields?: readonly string[]
  },
): AuditChange[] {
  const keys = new Set<string>(
    options?.allowedFields ? options.allowedFields : [...Object.keys(previousDoc ?? {}), ...Object.keys(doc)],
  )
  const changes: AuditChange[] = []
  for (const field of keys) {
    if (IGNORED_AUDIT_KEYS.has(field) || isSensitiveField(field)) continue
    const before = operation === 'create' ? null : normalizeAuditValue(previousDoc?.[field])
    const after = normalizeAuditValue(doc[field])
    if (operation === 'create' && after === null) continue
    if (before === after) continue
    changes.push({ field, before, after })
  }
  if (options?.passwordChanged) {
    changes.push({
      field: 'passwordChanged',
      before: null,
      after: true,
    })
  }
  return changes
}

export function buildAuditEntry(input: {
  action: 'create' | 'update'
  resource: string
  recordId: string
  actorId: string
  actorCollection: string
  previousDoc?: Record<string, unknown> | null
  doc: Record<string, unknown>
  passwordChanged?: boolean
  allowedFields?: readonly string[]
  timestamp?: string
}) {
  const changes = diffAuditChanges(input.action, input.previousDoc, input.doc, {
    passwordChanged: input.passwordChanged,
    allowedFields: input.allowedFields,
  })
  const changedNames = changes.map((c) => c.field)
  const summary =
    changedNames.length > 0
      ? `${input.action} ${input.resource} (${changedNames.join(', ')})`.slice(0, 500)
      : `${input.action} ${input.resource}`
  return {
    action: input.action,
    resource: input.resource,
    recordId: input.recordId,
    actorId: input.actorId,
    actorCollection: input.actorCollection,
    timestamp: input.timestamp ?? new Date().toISOString(),
    summary,
    changes,
  }
}
