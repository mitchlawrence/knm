import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import type { QueryResultRow } from 'pg'
import { z } from 'zod'
import { hashPassword } from '../auth/password.js'
import { getDatabasePool } from '../db/pool.js'
import { createEmailService } from '../email/mailer.js'

interface ResettableAccount extends QueryResultRow {
  id: string
  full_name: string
  email: string
}

interface ResetToken extends QueryResultRow {
  id: string
  staff_account_id: string
}

const resetLifetimeMilliseconds = 30 * 60 * 1000
const resetRequestSchema = z
  .object({
    email: z.string().trim().email().max(254),
  })
  .strict()
const resetPasswordSchema = z
  .object({
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    password: z
      .string()
      .min(12)
      .refine((password) => Buffer.byteLength(password, 'utf8') <= 72, {
        message: 'Password must be no more than 72 UTF-8 bytes.',
      }),
    passwordConfirmation: z.string(),
  })
  .strict()
  .refine((details) => details.password === details.passwordConfirmation, {
    path: ['passwordConfirmation'],
    message: 'Passwords do not match.',
  })

const resetRequestRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({ error: 'Too many reset requests. Please wait before trying again.' })
  },
})
const resetConfirmRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({ error: 'Too many password attempts. Please wait before trying again.' })
  },
})

const passwordResetRouter = Router()

function getPasswordResetConfiguration() {
  const resetPage = process.env.PASSWORD_RESET_URL

  if (!resetPage) {
    throw new Error('PASSWORD_RESET_URL must be configured.')
  }

  const resetPageUrl = new URL(resetPage)

  if (!['http:', 'https:'].includes(resetPageUrl.protocol)) {
    throw new Error('PASSWORD_RESET_URL must use HTTP or HTTPS.')
  }

  if (process.env.NODE_ENV === 'production' && resetPageUrl.protocol !== 'https:') {
    throw new Error('PASSWORD_RESET_URL must use HTTPS in production.')
  }

  return { emailService: createEmailService(), resetPageUrl }
}

function resetLink(resetPageUrl: URL, token: string) {
  const link = new URL(resetPageUrl)
  link.searchParams.set('token', token)
  return link.toString()
}

async function replaceResetToken(accountId: string, tokenHash: string, expiresAt: Date) {
  const client = await getDatabasePool().connect()

  try {
    await client.query('BEGIN')
    const activeAccount = await client.query(
      `SELECT id
       FROM staff_accounts
       WHERE id = $1 AND status = 'active'
       FOR UPDATE`,
      [accountId],
    )

    if (!activeAccount.rowCount) {
      throw new Error('The staff account is no longer active.')
    }

    await client.query(
      `UPDATE staff_password_reset_tokens
       SET used_at = now()
       WHERE staff_account_id = $1 AND used_at IS NULL`,
      [accountId],
    )
    await client.query(
      `INSERT INTO staff_password_reset_tokens
         (id, staff_account_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [randomUUID(), accountId, tokenHash, expiresAt],
    )
    await client.query('COMMIT')
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch (rollbackError) {
      console.error('Password reset request rollback failed.', rollbackError)
    }

    throw error
  } finally {
    client.release()
  }
}

passwordResetRouter.post('/request', resetRequestRateLimit, async (request, response) => {
  const parsed = resetRequestSchema.safeParse(request.body)

  if (!parsed.success) {
    response.status(400).json({
      error: 'Enter a valid email address.',
      fields: parsed.error.flatten().fieldErrors,
    })
    return
  }

  let emailConfiguration: ReturnType<typeof getPasswordResetConfiguration>

  try {
    emailConfiguration = getPasswordResetConfiguration()
  } catch (error) {
    console.error('Password reset email is not configured.', error)
    response.status(503).json({ error: 'Password reset is not available right now.' })
    return
  }

  try {
    const database = getDatabasePool()
    const accountResult = await database.query<ResettableAccount>(
      `SELECT id, full_name, email
       FROM staff_accounts
       WHERE email = $1 AND status = 'active'
       LIMIT 1`,
      [parsed.data.email.toLowerCase()],
    )
    const account = accountResult.rows[0]

    if (!account) {
      response.status(202).json({
        message: 'If an active account matches that email, reset instructions will be sent.',
      })
      return
    }

    const token = randomBytes(32).toString('base64url')
    const tokenHash = createHash('sha256').update(token).digest('hex')
    const expiresAt = new Date(Date.now() + resetLifetimeMilliseconds)

    await replaceResetToken(account.id, tokenHash, expiresAt)

    const resetUrl = resetLink(emailConfiguration.resetPageUrl, token)
    await emailConfiguration.emailService.send({
      to: account.email,
      subject: 'Reset your Kanlungan ni Maria password',
      text: [
        `Hello ${account.full_name},`,
        '',
        'We received a request to reset your staff account password.',
        `Use this link within 30 minutes: ${resetUrl}`,
        '',
        'If you did not request this change, you can ignore this email.',
      ].join('\n'),
    })

    response.status(202).json({
      message: 'If an active account matches that email, reset instructions will be sent.',
    })
  } catch (error) {
    console.error('Password reset request failed.', error)
    response.status(503).json({ error: 'Password reset is temporarily unavailable.' })
  }
})

passwordResetRouter.post('/confirm', resetConfirmRateLimit, async (request, response) => {
  const parsed = resetPasswordSchema.safeParse(request.body)

  if (!parsed.success) {
    response.status(400).json({
      error: 'Check the reset link and password fields.',
      fields: parsed.error.flatten().fieldErrors,
    })
    return
  }

  const tokenHash = createHash('sha256').update(parsed.data.token).digest('hex')

  try {
    const database = getDatabasePool()
    const existingToken = await database.query<ResetToken>(
      `SELECT id, staff_account_id
       FROM staff_password_reset_tokens
       WHERE token_hash = $1
         AND used_at IS NULL
         AND expires_at > now()
       LIMIT 1`,
      [tokenHash],
    )

    const candidate = existingToken.rows[0]

    if (!candidate) {
      response.status(400).json({ error: 'This reset link is invalid or has expired.' })
      return
    }

    const passwordHash = await hashPassword(parsed.data.password)
    const client = await database.connect()
    let transactionStarted = false

    try {
      await client.query('BEGIN')
      transactionStarted = true
      const activeAccount = await client.query(
        `SELECT id
         FROM staff_accounts
         WHERE id = $1 AND status = 'active'
         FOR UPDATE`,
        [candidate.staff_account_id],
      )

      if (!activeAccount.rowCount) {
        await client.query('ROLLBACK')
        transactionStarted = false
        response.status(400).json({ error: 'This reset link is invalid or has expired.' })
        return
      }

      const currentToken = await client.query<ResetToken>(
        `SELECT id, staff_account_id
         FROM staff_password_reset_tokens
         WHERE token_hash = $1
           AND staff_account_id = $2
           AND used_at IS NULL
           AND expires_at > now()
         FOR UPDATE`,
        [tokenHash, candidate.staff_account_id],
      )
      const reset = currentToken.rows[0]

      if (!reset) {
        await client.query('ROLLBACK')
        transactionStarted = false
        response.status(400).json({ error: 'This reset link is invalid or has expired.' })
        return
      }

      await client.query(
        `UPDATE staff_accounts
         SET password_hash = $1, updated_at = now()
         WHERE id = $2 AND status = 'active'`,
        [passwordHash, reset.staff_account_id],
      )
      await client.query(
        `UPDATE staff_password_reset_tokens
         SET used_at = now()
         WHERE staff_account_id = $1 AND used_at IS NULL`,
        [reset.staff_account_id],
      )
      await client.query(
        `UPDATE staff_sessions
         SET revoked_at = now()
         WHERE staff_account_id = $1 AND revoked_at IS NULL`,
        [reset.staff_account_id],
      )
      await client.query('COMMIT')
      transactionStarted = false
      response.status(200).json({ message: 'Password updated. Sign in with your new password.' })
    } catch (error) {
      if (transactionStarted) {
        try {
          await client.query('ROLLBACK')
        } catch (rollbackError) {
          console.error('Password reset confirmation rollback failed.', rollbackError)
        }
      }

      throw error
    } finally {
      client.release()
    }
  } catch (error) {
    console.error('Password reset confirmation failed.', error)
    response.status(503).json({ error: 'Password reset is temporarily unavailable.' })
  }
})

export default passwordResetRouter
