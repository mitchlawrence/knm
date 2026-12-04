import { randomBytes, randomUUID } from 'node:crypto'
import { Router, type NextFunction, type Request, type Response } from 'express'
import rateLimit from 'express-rate-limit'
import type { QueryResultRow } from 'pg'
import { z } from 'zod'
import { hashPassword } from '../auth/password.js'
import { requireAccessToken } from '../auth/require-access-token.js'
import { adminAccountMutationLockKey } from '../db/locks.js'
import { getDatabasePool } from '../db/pool.js'

interface StaffAccountRow extends QueryResultRow {
  id: string
  fullName: string
  email: string
  phone: string | null
  gender: string | null
  roleKey: string
  status: 'active' | 'deactivated'
  reactivatedAt: Date | null
  deactivationAvailableAt: Date | null
  createdAt: Date
}

const staffRoleSchema = z.enum([
  'admin',
  'social_worker',
  'caregiver',
  'nurse',
  'finance',
  'maintenance',
  'cook',
])
const createStaffSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(254),
    phone: z.string().trim().max(32).optional(),
    gender: z.string().trim().max(32).optional(),
    roleKey: staffRoleSchema,
  })
  .strict()
const updateStaffSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    email: z.string().trim().email().max(254).optional(),
    phone: z.string().trim().max(32).optional(),
    gender: z.string().trim().max(32).optional(),
    roleKey: staffRoleSchema.optional(),
  })
  .strict()
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: 'Provide at least one field to update.',
  })
const staffStatusSchema = z
  .object({
    status: z.enum(['active', 'deactivated']),
  })
  .strict()

const staffAdminRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})
const staffAccountColumns = `id, full_name AS "fullName", email, phone, gender,
                             role_key AS "roleKey", status,
                             reactivated_at AS "reactivatedAt",
                             CASE
                               WHEN status = 'active'
                                AND reactivated_at + interval '14 days' > now()
                               THEN reactivated_at + interval '14 days'
                               ELSE NULL
                             END AS "deactivationAvailableAt",
                             created_at AS "createdAt"`

const staffAdminRouter = Router()

function requireAdministrator(request: Request, response: Response, next: NextFunction) {
  if (request.auth?.roleKey !== 'admin') {
    response.status(403).json({ error: 'Administrator access is required.' })
    return
  }

  next()
}

function isUniqueViolation(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23505'
  )
}

function parseStaffId(value: string) {
  return z.string().uuid().safeParse(value)
}

staffAdminRouter.use(staffAdminRateLimit, requireAccessToken, requireAdministrator)

staffAdminRouter.get('/', async (_request, response) => {
  try {
    const result = await getDatabasePool().query<StaffAccountRow>(
      `SELECT ${staffAccountColumns}
       FROM staff_accounts
       ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END,
                full_name ASC`,
    )

    response.status(200).json({ staff: result.rows })
  } catch (error) {
    console.error('Staff account list request failed.', error)
    response.status(503).json({ error: 'Staff accounts are temporarily unavailable.' })
  }
})

staffAdminRouter.post('/', async (request, response) => {
  const parsed = createStaffSchema.safeParse(request.body)

  if (!parsed.success) {
    response.status(400).json({
      error: 'Check the staff account details and try again.',
      fields: parsed.error.flatten().fieldErrors,
    })
    return
  }

  try {
    const passwordHash = await hashPassword(randomBytes(32).toString('base64url'))
    const result = await getDatabasePool().query<StaffAccountRow>(
      `INSERT INTO staff_accounts
         (id, full_name, email, phone, gender, role_key, password_hash, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'active')
       RETURNING ${staffAccountColumns}`,
      [
        randomUUID(),
        parsed.data.fullName,
        parsed.data.email.toLowerCase(),
        parsed.data.phone || null,
        parsed.data.gender || null,
        parsed.data.roleKey,
        passwordHash,
      ],
    )

    response.status(201).json({ staff: result.rows[0] })
  } catch (error) {
    if (isUniqueViolation(error)) {
      response.status(409).json({ error: 'A staff account already uses that email address.' })
      return
    }

    console.error('Staff account creation failed.', error)
    response.status(503).json({ error: 'The staff account could not be created right now.' })
  }
})

staffAdminRouter.patch('/:staffId', async (request, response) => {
  const parsedId = parseStaffId(request.params.staffId)
  const parsed = updateStaffSchema.safeParse(request.body)

  if (!parsedId.success || !parsed.success) {
    response.status(400).json({
      error: 'Check the staff account details and try again.',
      fields: parsed.success ? undefined : parsed.error.flatten().fieldErrors,
    })
    return
  }

  const client = await getDatabasePool().connect()
  let transactionStarted = false

  try {
    await client.query('BEGIN')
    transactionStarted = true
    await client.query('SELECT pg_advisory_xact_lock($1)', [adminAccountMutationLockKey])

    const existingResult = await client.query<StaffAccountRow>(
      `SELECT ${staffAccountColumns}
       FROM staff_accounts
       WHERE id = $1
       FOR UPDATE`,
      [parsedId.data],
    )
    const existing = existingResult.rows[0]

    if (!existing) {
      await client.query('ROLLBACK')
      transactionStarted = false
      response.status(404).json({ error: 'Staff account not found.' })
      return
    }

    const nextRole = parsed.data.roleKey ?? existing.roleKey
    const roleChanged = nextRole !== existing.roleKey

    if (roleChanged && parsedId.data === request.auth?.accountId) {
      await client.query('ROLLBACK')
      transactionStarted = false
      response.status(409).json({ error: 'Another administrator must change your system role.' })
      return
    }

    if (existing.status === 'active' && existing.roleKey === 'admin' && nextRole !== 'admin') {
      const activeAdmins = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count
         FROM staff_accounts
         WHERE role_key = 'admin' AND status = 'active'`,
      )

      if (Number(activeAdmins.rows[0]?.count ?? 0) <= 1) {
        await client.query('ROLLBACK')
        transactionStarted = false
        response.status(409).json({ error: 'At least one active administrator must remain.' })
        return
      }
    }

    const nextEmail = parsed.data.email?.toLowerCase() ?? existing.email
    const emailChanged = nextEmail !== existing.email
    const result = await client.query<StaffAccountRow>(
      `UPDATE staff_accounts
       SET full_name = $1,
           email = $2,
           phone = $3,
           gender = $4,
           role_key = $5,
           updated_at = now()
       WHERE id = $6
       RETURNING ${staffAccountColumns}`,
      [
        parsed.data.fullName ?? existing.fullName,
        nextEmail,
        parsed.data.phone === undefined ? existing.phone : parsed.data.phone || null,
        parsed.data.gender === undefined ? existing.gender : parsed.data.gender || null,
        nextRole,
        parsedId.data,
      ],
    )

    if (roleChanged) {
      await client.query(
        `UPDATE staff_sessions
         SET revoked_at = now()
         WHERE staff_account_id = $1 AND revoked_at IS NULL`,
        [parsedId.data],
      )
    }

    if (roleChanged || emailChanged) {
      await client.query(
        `UPDATE staff_password_reset_tokens
         SET used_at = now()
         WHERE staff_account_id = $1 AND used_at IS NULL`,
        [parsedId.data],
      )
    }

    await client.query('COMMIT')
    transactionStarted = false
    response.status(200).json({ staff: result.rows[0] })
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK')
      } catch (rollbackError) {
        console.error('Staff account update rollback failed.', rollbackError)
      }
    }

    if (isUniqueViolation(error)) {
      response.status(409).json({ error: 'A staff account already uses that email address.' })
      return
    }

    console.error('Staff account update failed.', error)
    response.status(503).json({ error: 'The staff account could not be updated right now.' })
  } finally {
    client.release()
  }
})

staffAdminRouter.patch('/:staffId/status', async (request, response) => {
  const parsedId = parseStaffId(request.params.staffId)
  const parsed = staffStatusSchema.safeParse(request.body)

  if (!parsedId.success || !parsed.success) {
    response.status(400).json({ error: 'Choose a valid account status.' })
    return
  }

  const accountId = parsedId.data
  const targetStatus = parsed.data.status
  const client = await getDatabasePool().connect()
  let transactionStarted = false

  try {
    await client.query('BEGIN')
    transactionStarted = true
    await client.query('SELECT pg_advisory_xact_lock($1)', [adminAccountMutationLockKey])

    const accountResult = await client.query<StaffAccountRow>(
      `SELECT ${staffAccountColumns}
       FROM staff_accounts
       WHERE id = $1
       FOR UPDATE`,
      [accountId],
    )
    const account = accountResult.rows[0]

    if (!account) {
      await client.query('ROLLBACK')
      transactionStarted = false
      response.status(404).json({ error: 'Staff account not found.' })
      return
    }

    if (account.status === targetStatus) {
      await client.query('ROLLBACK')
      transactionStarted = false
      response.status(409).json({ error: `This account is already ${targetStatus}.` })
      return
    }

    if (targetStatus === 'deactivated') {
      if (accountId === request.auth?.accountId) {
        await client.query('ROLLBACK')
        transactionStarted = false
        response.status(409).json({ error: 'You cannot deactivate your own account.' })
        return
      }

      if (account.reactivatedAt) {
        const deactivationAvailableAt =
          account.reactivatedAt.getTime() + 14 * 24 * 60 * 60 * 1000

        if (deactivationAvailableAt > Date.now()) {
          await client.query('ROLLBACK')
          transactionStarted = false
          response.status(409).json({
            error: 'This account cannot be deactivated within 14 days of reactivation.',
            deactivationAvailableAt: new Date(deactivationAvailableAt).toISOString(),
          })
          return
        }
      }

      if (account.roleKey === 'admin') {
        const activeAdmins = await client.query<{ count: string }>(
          `SELECT count(*)::text AS count
           FROM staff_accounts
           WHERE role_key = 'admin' AND status = 'active'`,
        )

        if (Number(activeAdmins.rows[0]?.count ?? 0) <= 1) {
          await client.query('ROLLBACK')
          transactionStarted = false
          response.status(409).json({ error: 'At least one active administrator must remain.' })
          return
        }
      }

      await client.query(
        `UPDATE staff_accounts
         SET status = 'deactivated', updated_at = now()
         WHERE id = $1`,
        [accountId],
      )
      await client.query(
        `UPDATE staff_sessions
         SET revoked_at = now()
         WHERE staff_account_id = $1 AND revoked_at IS NULL`,
        [accountId],
      )
      await client.query(
        `UPDATE staff_password_reset_tokens
         SET used_at = now()
         WHERE staff_account_id = $1 AND used_at IS NULL`,
        [accountId],
      )
    } else {
      await client.query(
        `UPDATE staff_accounts
         SET status = 'active', reactivated_at = now(), updated_at = now()
         WHERE id = $1`,
        [accountId],
      )
    }

    const updatedResult = await client.query<StaffAccountRow>(
      `SELECT ${staffAccountColumns}
       FROM staff_accounts
       WHERE id = $1`,
      [accountId],
    )

    await client.query('COMMIT')
    transactionStarted = false
    response.status(200).json({ staff: updatedResult.rows[0] })
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK')
      } catch (rollbackError) {
        console.error('Staff account status rollback failed.', rollbackError)
      }
    }

    console.error('Staff account status update failed.', error)
    response.status(503).json({ error: 'The staff account status could not be updated right now.' })
  } finally {
    client.release()
  }
})

export default staffAdminRouter
