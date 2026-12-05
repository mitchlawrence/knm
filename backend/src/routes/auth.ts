import { createHash, randomUUID } from 'node:crypto'
import { Router, type Request, type Response } from 'express'
import rateLimit from 'express-rate-limit'
import type { QueryResultRow } from 'pg'
import { z } from 'zod'
import { canAccessContext, type AccessContext } from '../auth/access.js'
import { verifyPassword } from '../auth/password.js'
import {
  createAccessToken,
  createRefreshToken,
  getRefreshTokenExpiry,
  verifyRefreshToken,
} from '../auth/tokens.js'
import { getDatabasePool } from '../db/pool.js'
import { recordActivity } from '../services/activity-logging.js'

interface StaffAccount extends QueryResultRow {
  id: string
  full_name: string
  role_key: string
  password_hash: string
  status: string
}

interface SessionAccount extends QueryResultRow {
  id: string
  full_name: string
  role_key: string
  access_context: AccessContext
}

const loginSchema = z
  .object({
    email: z.string().trim().email().max(254),
    password: z
      .string()
      .min(1)
      .refine((password) => Buffer.byteLength(password, 'utf8') <= 72, {
        message: 'Password must be no more than 72 UTF-8 bytes.',
      }),
    context: z.enum(['mis', 'outdoor']),
  })
  .strict()

const refreshCookieName = 'knm_refresh'
const refreshRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})
const loginRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_request, response) => {
    response
      .status(429)
      .json({ error: 'Too many sign-in attempts. Please wait before trying again.' })
  },
})

const authRouter = Router()

function refreshCookie(token: string, maxAge: number) {
  const secure = process.env.NODE_ENV === 'production'
  const sameSite = secure ? 'None' : 'Lax'
  const secureAttribute = secure ? '; Secure' : ''

  return `${refreshCookieName}=${token}; HttpOnly; Path=/api/auth; SameSite=${sameSite}; Max-Age=${maxAge}${secureAttribute}`
}

function readRefreshToken(request: Request) {
  const cookieHeader = request.headers.cookie

  if (!cookieHeader) {
    return null
  }

  for (const cookie of cookieHeader.split(';')) {
    const separatorIndex = cookie.indexOf('=')

    if (separatorIndex < 0 || cookie.slice(0, separatorIndex).trim() !== refreshCookieName) {
      continue
    }

    const token = cookie.slice(separatorIndex + 1).trim()
    return token.length > 0 && token.length <= 4096 ? token : null
  }

  return null
}

function clearRefreshCookie(response: Response) {
  response.append('Set-Cookie', refreshCookie('', 0))
}

function unavailable(response: Response, error: unknown) {
  console.error('Authentication service request failed.', error)
  response.status(503).json({ error: 'Authentication is temporarily unavailable.' })
}

function staffSessionResponse(account: SessionAccount, accessToken: string) {
  return {
    accessToken,
    session: {
      staff: {
        id: account.id,
        fullName: account.full_name,
        roleKey: account.role_key,
      },
      context: account.access_context,
    },
  }
}

authRouter.post('/login', loginRateLimit, async (request, response) => {
  const parsed = loginSchema.safeParse(request.body)

  if (!parsed.success) {
    response.status(400).json({
      error: 'Enter a valid email address, password, and access portal.',
      fields: parsed.error.flatten().fieldErrors,
    })
    return
  }

  const email = parsed.data.email.toLowerCase()

  try {
    const database = getDatabasePool()
    const result = await database.query<StaffAccount>(
      `SELECT id, full_name, role_key, password_hash, status
       FROM staff_accounts
       WHERE email = $1
       LIMIT 1`,
      [email],
    )
    const account = result.rows[0]
    const passwordMatches = await verifyPassword(parsed.data.password, account?.password_hash ?? '')

    if (!account || !passwordMatches || account.status !== 'active') {
      response.status(401).json({ error: 'Email or password is incorrect.' })
      return
    }

    if (!canAccessContext(account.role_key, parsed.data.context)) {
      response.status(403).json({ error: 'This account does not have access to that portal.' })
      return
    }

    const sessionId = randomUUID()
    const identity = {
      accountId: account.id,
      sessionId,
      context: parsed.data.context,
    }
    const refreshToken = await createRefreshToken(identity)
    const accessToken = await createAccessToken({ ...identity, roleKey: account.role_key })
    const refreshTokenExpiry = getRefreshTokenExpiry()

    await database.query(
      `INSERT INTO staff_sessions
         (id, staff_account_id, refresh_token_hash, access_context, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        sessionId,
        account.id,
        createHash('sha256').update(refreshToken).digest('hex'),
        parsed.data.context,
        refreshTokenExpiry,
      ],
    )
    await database.query(
      `UPDATE staff_accounts SET last_sign_in_at = now() WHERE id = $1`,
      [account.id],
    )
    void recordActivity({
      staffAccountId: account.id,
      moduleKey: 'auth',
      actionKey: 'sign_in',
      description: `Signed in to the ${parsed.data.context === 'mis' ? 'MIS' : 'outdoor'} portal.`,
    }).catch((error: unknown) => {
      console.error('Sign-in activity log write failed.', error)
    })

    response.append(
      'Set-Cookie',
      refreshCookie(
        refreshToken,
        Math.floor((refreshTokenExpiry.getTime() - Date.now()) / 1000),
      ),
    )
    response.status(200).json(
      staffSessionResponse(
        {
          id: account.id,
          full_name: account.full_name,
          role_key: account.role_key,
          access_context: parsed.data.context,
        },
        accessToken,
      ),
    )
  } catch (error) {
    unavailable(response, error)
  }
})

authRouter.post('/refresh', refreshRateLimit, async (request, response) => {
  const refreshToken = readRefreshToken(request)

  if (!refreshToken) {
    response.status(200).json({ session: null })
    return
  }

  try {
    const identity = await verifyRefreshToken(refreshToken)

    if (!identity) {
      clearRefreshCookie(response)
      response.status(200).json({ session: null })
      return
    }

    const client = await getDatabasePool().connect()
    let transactionStarted = false

    try {
      await client.query('BEGIN')
      transactionStarted = true
      const result = await client.query<SessionAccount>(
        `SELECT a.id, a.full_name, a.role_key, s.access_context
         FROM staff_sessions AS s
         JOIN staff_accounts AS a ON a.id = s.staff_account_id
         WHERE s.id = $1
           AND s.staff_account_id = $2
           AND s.refresh_token_hash = $3
           AND s.revoked_at IS NULL
           AND s.expires_at > now()
           AND a.status = 'active'
         FOR UPDATE OF s`,
        [
          identity.sessionId,
          identity.accountId,
          createHash('sha256').update(refreshToken).digest('hex'),
        ],
      )
      const account = result.rows[0]

      if (!account) {
        await client.query('ROLLBACK')
        transactionStarted = false
        response.status(200).json({ session: null })
        return
      }

      const nextRefreshToken = await createRefreshToken(identity)
      const nextExpiry = getRefreshTokenExpiry()
      const accessToken = await createAccessToken({
        accountId: account.id,
        sessionId: identity.sessionId,
        context: account.access_context,
        roleKey: account.role_key,
      })

      await client.query(
        `UPDATE staff_sessions
         SET refresh_token_hash = $1, expires_at = $2
         WHERE id = $3`,
        [createHash('sha256').update(nextRefreshToken).digest('hex'), nextExpiry, identity.sessionId],
      )
      await client.query('COMMIT')
      transactionStarted = false

      response.append(
        'Set-Cookie',
        refreshCookie(
          nextRefreshToken,
          Math.floor((nextExpiry.getTime() - Date.now()) / 1000),
        ),
      )
      response.status(200).json(staffSessionResponse(account, accessToken))
    } catch (error) {
      if (transactionStarted) {
        try {
          await client.query('ROLLBACK')
        } catch (rollbackError) {
          console.error('Authentication refresh rollback failed.', rollbackError)
        }
      }

      throw error
    } finally {
      client.release()
    }
  } catch (error) {
    unavailable(response, error)
  }
})

authRouter.post('/logout', async (request, response) => {
  const refreshToken = readRefreshToken(request)

  try {
    if (refreshToken) {
      await getDatabasePool().query(
        `UPDATE staff_sessions
         SET revoked_at = now()
         WHERE refresh_token_hash = $1 AND revoked_at IS NULL`,
        [createHash('sha256').update(refreshToken).digest('hex')],
      )
    }

    clearRefreshCookie(response)
    response.status(204).end()
  } catch (error) {
    unavailable(response, error)
  }
})

export default authRouter
