import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { requireAccessToken } from '../auth/require-access-token.js'
import { getDatabasePool } from '../db/pool.js'

const permissionsRouter = Router()

permissionsRouter.get(
  '/',
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  }),
  requireAccessToken,
  async (request, response) => {
    try {
      const result = await getDatabasePool().query<{ permissionKey: string }>(
        `SELECT permission_key AS "permissionKey"
         FROM staff_role_permissions
         WHERE role_key = $1 AND allowed = true
         ORDER BY permission_key`,
        [request.auth?.roleKey],
      )
      response.status(200).json({ permissions: result.rows.map((row) => row.permissionKey) })
    } catch (error) {
      console.error('Staff permission list request failed.', error)
      response.status(503).json({ error: 'Your permissions are temporarily unavailable.' })
    }
  },
)

export default permissionsRouter
