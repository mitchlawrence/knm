import type { NextFunction, Request, Response } from 'express'
import type { QueryResultRow } from 'pg'
import { canAccessContext } from './access.js'
import { getDatabasePool } from '../db/pool.js'
import { verifyAccessToken, type AccessTokenIdentity } from './tokens.js'

interface ActiveSession extends QueryResultRow {
  role_key: string
  access_context: AccessTokenIdentity['context']
}

declare global {
  namespace Express {
    interface Request {
      auth?: AccessTokenIdentity
    }
  }
}

export async function requireAccessToken(
  request: Request,
  response: Response,
  next: NextFunction,
) {
  const authorization = request.get('authorization') ?? ''
  const match = /^Bearer ([^\s]+)$/.exec(authorization)

  if (!match) {
    response.status(401).json({ error: 'Authentication is required.' })
    return
  }

  const identity = await verifyAccessToken(match[1])

  if (!identity) {
    response.status(401).json({ error: 'Your access token is invalid or expired.' })
    return
  }

  const result = await getDatabasePool().query<ActiveSession>(
    `SELECT a.role_key, s.access_context
     FROM staff_sessions AS s
     JOIN staff_accounts AS a ON a.id = s.staff_account_id
     WHERE s.id = $1
       AND s.staff_account_id = $2
       AND s.access_context = $3
       AND s.revoked_at IS NULL
       AND s.expires_at > now()
       AND a.role_key = $4
       AND a.status = 'active'
     LIMIT 1`,
    [identity.sessionId, identity.accountId, identity.context, identity.roleKey],
  )
  const activeSession = result.rows[0]

  if (
    !activeSession ||
    !canAccessContext(activeSession.role_key, activeSession.access_context)
  ) {
    response.status(401).json({ error: 'Your staff session is no longer active.' })
    return
  }

  request.auth = identity
  next()
}
