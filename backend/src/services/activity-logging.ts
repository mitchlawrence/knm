import { randomUUID } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import { getDatabasePool } from '../db/pool.js'

export type ActivityAction =
  | 'create'
  | 'update'
  | 'status'
  | 'backup'
  | 'sign_in'
  | 'export'
  | 'restore'

export interface ActivityEvent {
  staffAccountId: string
  moduleKey: string
  actionKey: ActivityAction
  description: string
}

const moduleLabels: Record<string, string> = {
  auth: 'Authentication',
  staff: 'System Users',
  residents: 'Residents',
  admissions: 'Admissions',
  cases: 'Case Records',
  health: 'Health Records',
  rooms: 'Room Management',
  maintenance: 'Maintenance',
  inventory: 'Supply Inventory',
  assets: 'Asset Management',
  donations: 'Donations & Income',
  outdoor: 'Outdoor In/Out Logs',
  database: 'Database Management',
  activity: 'Activity Logs',
  reports: 'Reports',
}

const actionDescriptions: Record<string, string> = {
  create: 'Created a record.',
  update: 'Updated a record.',
  status: 'Changed a record status.',
  backup: 'Managed a database backup.',
  sign_in: 'Signed in.',
  export: 'Exported records.',
  restore: 'Restored a database backup.',
}

export function describeActivity(moduleKey: string, actionKey: string) {
  const moduleLabel = moduleLabels[moduleKey] ?? 'System'
  const actionDescription = actionDescriptions[actionKey] ?? 'Activity recorded.'
  return `${moduleLabel}: ${actionDescription}`
}

function activityForRequest(request: Request) {
  const path = request.originalUrl.split('?')[0] ?? ''
  const segments = path.split('/').filter(Boolean)
  let moduleKey = 'system'
  let resourcePath = path

  if (segments[1] === 'auth') {
    moduleKey = 'auth'
  } else if (segments[1] === 'admin' && segments[2] === 'staff') {
    moduleKey = 'staff'
    resourcePath = '/api/admin/staff'
  } else if (segments[1] === 'mis') {
    const apiModule = segments[2] ?? ''
    const moduleMap: Record<string, string> = {
      residents: 'residents',
      admissions: 'admissions',
      maintenance: 'maintenance',
      inventory: 'inventory',
      assets: 'assets',
      donations: 'donations',
      outdoor: 'outdoor',
      database: 'database',
      activity: 'activity',
      reports: 'reports',
    }
    moduleKey = moduleMap[apiModule] ?? 'system'
    resourcePath = `/api/mis/${apiModule}`
  }

  const routeSuffix = path.slice(resourcePath.length).replace(/\/[0-9a-f-]{36}(?=\/|$)/gi, '/:id')
  const method = request.method.toUpperCase()
  let actionKey: ActivityAction =
    moduleKey === 'auth' ? 'sign_in' : method === 'POST' ? 'create' : 'update'

  if (resourcePath === '/api/mis/database' && routeSuffix.includes('/restore')) {
    actionKey = 'restore'
  } else if (resourcePath === '/api/mis/database' && routeSuffix.includes('/backups')) {
    actionKey = 'backup'
  } else if (method === 'GET') {
    actionKey = 'export'
  } else if (/\/status(?:\/|$)/.test(routeSuffix) || /\/void(?:\/|$)/.test(routeSuffix)) {
    actionKey = 'status'
  }

  return { moduleKey, actionKey, description: describeActivity(moduleKey, actionKey) }
}

export async function recordActivity(event: ActivityEvent) {
  await getDatabasePool().query(
    `INSERT INTO system_activity_logs (
       id, staff_account_id, staff_name_snapshot, staff_role_snapshot,
       module_key, action_key, description
     )
     SELECT $1, account.id, account.full_name, account.role_key, $3, $4, $5
     FROM staff_accounts AS account
     WHERE account.id = $2`,
    [
      randomUUID(),
      event.staffAccountId,
      event.moduleKey,
      event.actionKey,
      event.description.slice(0, 500),
    ],
  )
}

export function auditSuccessfulWrites(
  request: Request,
  response: Response,
  next: NextFunction,
) {
  const method = request.method.toUpperCase()
  const shouldLog =
    ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method) ||
    (method === 'GET' && /\/(download|export)(?:\/|\.|$)/.test(request.path))

  if (shouldLog) {
    response.once('finish', () => {
      const accountId = request.auth?.accountId

      if (!accountId || response.statusCode < 200 || response.statusCode >= 300) {
        return
      }

      const event = activityForRequest(request)
      void recordActivity({
        staffAccountId: accountId,
        ...event,
      }).catch((error: unknown) => {
        console.error('Activity log write failed.', error)
      })
    })
  }

  next()
}
