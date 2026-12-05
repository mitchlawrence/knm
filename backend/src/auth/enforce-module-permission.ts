import type { NextFunction, Request, Response } from 'express'
import { getDatabasePool } from '../db/pool.js'

function permissionForRequest(request: Request) {
  const path = request.originalUrl.split('?')[0] ?? ''
  const modulePath = path.replace(/^\/api\/mis\/?/, '')
  const segments = modulePath.split('/').filter(Boolean)
  const root = segments[0] ?? ''
  const method = request.method.toUpperCase()
  const write = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)

  if (root === 'staff') return 'system.users.manage'
  if (root === 'donations') return write ? 'donations.manage' : 'donations.view'
  if (root === 'outdoor') return 'outdoor.view'
  if (root === 'database') return 'system.database.manage'
  if (root === 'activity') return 'system.activity.view'

  if (root === 'reports') {
    const reportKey = segments[1]
    const reportPermissions: Record<string, string> = {
      residents: 'reports.residents',
      admissions: 'reports.residents',
      health: 'reports.health',
      rooms: 'reports.rooms',
      maintenance: 'reports.maintenance',
      inventory: 'reports.inventory',
      donations: 'reports.donations',
      outdoor: 'reports.outdoor',
      activity: 'reports.activity',
    }
    return reportPermissions[reportKey ?? '']
  }

  if (
    root === 'health-records' ||
    segments.includes('health') ||
    segments.includes('health-assessments') ||
    segments.includes('prescriptions')
  ) {
    return write ? 'health.manage' : 'health.view'
  }

  if (root === 'admissions') return write ? 'admissions.manage' : 'admissions.view'
  if (root === 'rooms') {
    if (segments[1] === 'eligible-residents') return 'residents.manage'
    return write ? 'rooms.manage' : 'rooms.view'
  }
  if (root === 'maintenance') {
    if (segments[1] === 'report') return 'maintenance.report'
    if (segments.includes('status')) return 'maintenance.work'
    return write ? 'maintenance.manage' : 'maintenance.view'
  }
  if (root === 'inventory') {
    if (segments[1] === 'consumptions') return write ? 'inventory.consume' : 'inventory.view'
    return write ? 'inventory.manage' : 'inventory.view'
  }
  if (root === 'assets') {
    if (segments[1] === 'reference') return 'assets.manage'
    return write ? 'assets.manage' : 'assets.view'
  }
  if (root === 'resident-management') return 'residents.view'
  if (root === 'case-records') return 'residents.manage'
  if (root === 'residents') {
    if (segments.includes('identification') || segments.includes('case-records') || segments.includes('relatives')) {
      return 'residents.manage'
    }
    if (segments.includes('room-history')) return 'rooms.view'
    return write ? 'residents.manage' : 'residents.view'
  }

  return undefined
}

export async function enforceModulePermission(
  request: Request,
  response: Response,
  next: NextFunction,
) {
  const identity = request.auth
  const permissionKey = permissionForRequest(request)

  if (!identity || !permissionKey) {
    next()
    return
  }

  if (identity.roleKey === 'admin') {
    next()
    return
  }

  try {
    const result = await getDatabasePool().query<{ allowed: boolean }>(
      `SELECT allowed
       FROM staff_role_permissions
       WHERE role_key = $1 AND permission_key = $2`,
      [identity.roleKey, permissionKey],
    )

    if (!result.rows[0]?.allowed) {
      response.status(403).json({ error: 'You do not have permission to access this feature.' })
      return
    }

    next()
  } catch (error) {
    console.error('Module permission verification failed.', error)
    response.status(503).json({ error: 'Permissions are temporarily unavailable.' })
  }
}
