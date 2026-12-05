import type { NextFunction, Request, Response } from 'express'
import { getDatabasePool } from '../db/pool.js'

export function requirePermission(permissionKey: string) {
  return async (request: Request, response: Response, next: NextFunction) => {
    const identity = request.auth

    if (!identity) {
      response.status(401).json({ error: 'Authentication is required.' })
      return
    }

    if (identity.roleKey === 'admin') {
      next()
      return
    }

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
  }
}
