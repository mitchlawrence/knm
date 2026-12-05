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
  staffNumber: string
  lastSignInAt: Date | null
  status: 'active' | 'deactivated'
  reactivatedAt: Date | null
  deactivationAvailableAt: Date | null
  createdAt: Date
}

const staffRoleSchema = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/)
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
const roleCreateSchema = z
  .object({
    displayName: z.string().trim().min(2).max(80),
    description: z.string().trim().max(300).optional(),
    permissionKeys: z.array(z.string().trim().min(3).max(80)).max(100).refine(
      (keys) => new Set(keys).size === keys.length,
      'Permissions must be unique.',
    ),
  })
  .strict()
const rolePermissionSchema = z
  .object({
    permissionKeys: z.array(z.string().trim().min(3).max(80)).max(100).refine(
      (keys) => new Set(keys).size === keys.length,
      'Permissions must be unique.',
    ),
  })
  .strict()
const administratorOnlyPermissions = new Set([
  'system.users.manage',
  'system.database.manage',
  'system.activity.view',
  'reports.activity',
])

const staffAdminRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})
const staffAccountColumns = `id, full_name AS "fullName", email, phone, gender,
                             role_key AS "roleKey", staff_number AS "staffNumber",
                             last_sign_in_at AS "lastSignInAt", status,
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

staffAdminRouter.get('/', async (request, response) => {
  const search = String(request.query.search ?? '').trim().slice(0, 100)
  const roleKey = String(request.query.role ?? '')
  const status = String(request.query.status ?? '')

  if (
    (roleKey && !/^[a-z][a-z0-9_]{1,39}$/.test(roleKey)) ||
    (status && !['active', 'deactivated'].includes(status))
  ) {
    response.status(400).json({ error: 'Choose valid staff account filters.' })
    return
  }

  try {
    const result = await getDatabasePool().query<StaffAccountRow>(
      `SELECT ${staffAccountColumns}
       FROM staff_accounts
       WHERE ($1 = '' OR full_name ILIKE '%' || $1 || '%'
              OR email ILIKE '%' || $1 || '%'
              OR staff_number ILIKE '%' || $1 || '%')
         AND ($2 = '' OR role_key = $2)
         AND ($3 = '' OR status = $3)
       ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END,
                full_name ASC
       LIMIT 500`,
      [search, roleKey, status],
    )

    response.status(200).json({ staff: result.rows })
  } catch (error) {
    console.error('Staff account list request failed.', error)
    response.status(503).json({ error: 'Staff accounts are temporarily unavailable.' })
  }
})

staffAdminRouter.get('/roles', async (_request, response) => {
  try {
    const result = await getDatabasePool().query(
      `SELECT role.role_key AS "roleKey", role.display_name AS "displayName",
              role.description, role.is_system AS "isSystem",
              COALESCE(
                json_agg(
                  json_build_object(
                    'key', permission.permission_key,
                    'moduleKey', catalog.module_key,
                    'label', catalog.display_name,
                    'allowed', permission.allowed
                  )
                  ORDER BY catalog.display_order
                ) FILTER (WHERE catalog.permission_key IS NOT NULL),
                '[]'::json
              ) AS permissions
       FROM staff_roles AS role
       LEFT JOIN staff_role_permissions AS permission ON permission.role_key = role.role_key
       LEFT JOIN system_permission_catalog AS catalog
         ON catalog.permission_key = permission.permission_key
       GROUP BY role.role_key
       ORDER BY role.is_system DESC, role.display_name`,
    )

    response.status(200).json({ roles: result.rows })
  } catch (error) {
    console.error('Staff role list request failed.', error)
    response.status(503).json({ error: 'System roles are temporarily unavailable.' })
  }
})

staffAdminRouter.post('/roles', async (request, response) => {
  const parsed = roleCreateSchema.safeParse(request.body)

  if (!parsed.success || !request.auth) {
    response.status(400).json({
      error: 'Check the role details and try again.',
      fields: parsed.success ? undefined : parsed.error.flatten().fieldErrors,
    })
    return
  }

  const roleKey = parsed.data.displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')

  if (!/^[a-z][a-z0-9_]{1,39}$/.test(roleKey)) {
    response.status(400).json({ error: 'Use a role name that can form a valid system key.' })
    return
  }

  const client = await getDatabasePool().connect()
  let transactionStarted = false

  try {
    await client.query('BEGIN')
    transactionStarted = true
    if (parsed.data.permissionKeys.some((key) => administratorOnlyPermissions.has(key))) {
      await client.query('ROLLBACK')
      transactionStarted = false
      response.status(400).json({ error: 'Administrator-only permissions cannot be assigned to another role.' })
      return
    }

    const validPermissions = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM system_permission_catalog
       WHERE permission_key = ANY($1::text[])`,
      [parsed.data.permissionKeys],
    )

    if (Number(validPermissions.rows[0]?.count ?? 0) !== parsed.data.permissionKeys.length) {
      await client.query('ROLLBACK')
      transactionStarted = false
      response.status(400).json({ error: 'One or more selected permissions are not available.' })
      return
    }

    await client.query(
      `INSERT INTO staff_roles
         (role_key, display_name, is_system, staff_id_prefix, description)
       VALUES ($1, $2, false, 'USR', $3)`,
      [roleKey, parsed.data.displayName, parsed.data.description ?? ''],
    )
    await client.query(
      `INSERT INTO staff_role_counters (role_key, next_number) VALUES ($1, 1)`,
      [roleKey],
    )
    await client.query(
      `INSERT INTO staff_role_permissions
         (role_key, permission_key, allowed, updated_by)
       SELECT $1, permission_key, permission_key = ANY($2::text[]), $3
       FROM system_permission_catalog`,
      [roleKey, parsed.data.permissionKeys, request.auth.accountId],
    )
    await client.query('COMMIT')
    transactionStarted = false
    response.status(201).json({ roleKey, displayName: parsed.data.displayName })
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK')
      } catch (rollbackError) {
        console.error('System role creation rollback failed.', rollbackError)
      }
    }

    if (isUniqueViolation(error)) {
      response.status(409).json({ error: 'A role with that name or key already exists.' })
      return
    }

    console.error('System role creation failed.', error)
    response.status(503).json({ error: 'The system role could not be created right now.' })
  } finally {
    client.release()
  }
})

staffAdminRouter.patch('/roles/:roleKey/permissions', async (request, response) => {
  const roleKey = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/).safeParse(request.params.roleKey)
  const parsed = rolePermissionSchema.safeParse(request.body)

  if (!roleKey.success || !parsed.success || !request.auth) {
    response.status(400).json({
      error: 'Choose a valid role and permission set.',
      fields: parsed.success ? undefined : parsed.error.flatten().fieldErrors,
    })
    return
  }

  if (roleKey.data === 'admin') {
    response.status(409).json({ error: 'Administrator permissions cannot be changed.' })
    return
  }

  try {
    if (parsed.data.permissionKeys.some((key) => administratorOnlyPermissions.has(key))) {
      response.status(400).json({ error: 'Administrator-only permissions cannot be assigned to another role.' })
      return
    }

    const role = await getDatabasePool().query<{ role_key: string }>(
      `SELECT role_key FROM staff_roles WHERE role_key = $1`,
      [roleKey.data],
    )

    if (!role.rows[0]) {
      response.status(404).json({ error: 'System role not found.' })
      return
    }

    const validPermissions = await getDatabasePool().query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM system_permission_catalog
       WHERE permission_key = ANY($1::text[])`,
      [parsed.data.permissionKeys],
    )

    if (Number(validPermissions.rows[0]?.count ?? 0) !== parsed.data.permissionKeys.length) {
      response.status(400).json({ error: 'One or more selected permissions are not available.' })
      return
    }

    await getDatabasePool().query(
      `UPDATE staff_role_permissions
       SET allowed = permission_key = ANY($1::text[]),
           updated_by = $2,
           updated_at = now()
       WHERE role_key = $3`,
      [parsed.data.permissionKeys, request.auth.accountId, roleKey.data],
    )
    response.status(200).json({ roleKey: roleKey.data, permissionKeys: parsed.data.permissionKeys })
  } catch (error) {
    console.error('System role permission update failed.', error)
    response.status(503).json({ error: 'Role permissions could not be updated right now.' })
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

  if (!request.auth) {
    response.status(401).json({ error: 'Authentication is required.' })
    return
  }

  const client = await getDatabasePool().connect()
  let transactionStarted = false

  try {
    const passwordHash = await hashPassword(randomBytes(32).toString('base64url'))
    await client.query('BEGIN')
    transactionStarted = true
    const role = await client.query<{ staff_id_prefix: string }>(
      `SELECT staff_id_prefix
       FROM staff_roles
       WHERE role_key = $1
       FOR SHARE`,
      [parsed.data.roleKey],
    )

    if (!role.rows[0]) {
      await client.query('ROLLBACK')
      transactionStarted = false
      response.status(400).json({ error: 'Choose an existing system role.' })
      return
    }

    const number =
      role.rows[0].staff_id_prefix === 'USR'
        ? await client.query<{ number: string }>(
            `SELECT nextval('staff_number_seq')::text AS number`,
          )
        : await client.query<{ number: string }>(
            `UPDATE staff_role_counters
             SET next_number = next_number + 1
             WHERE role_key = $1
             RETURNING (next_number - 1)::text AS number`,
            [parsed.data.roleKey],
          )

    if (!number.rows[0]) {
      throw new Error(`No staff number counter exists for role ${parsed.data.roleKey}.`)
    }

    const result = await client.query<StaffAccountRow>(
      `INSERT INTO staff_accounts
         (id, full_name, email, phone, gender, role_key, staff_number, password_hash, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active')
       RETURNING ${staffAccountColumns}`,
      [
        randomUUID(),
        parsed.data.fullName,
        parsed.data.email.toLowerCase(),
        parsed.data.phone || null,
        parsed.data.gender || null,
        parsed.data.roleKey,
        `${role.rows[0].staff_id_prefix}-${String(number.rows[0].number).padStart(4, '0')}`,
        passwordHash,
      ],
    )

    await client.query('COMMIT')
    transactionStarted = false
    response.status(201).json({ staff: result.rows[0] })
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK')
      } catch (rollbackError) {
        console.error('Staff account creation rollback failed.', rollbackError)
      }
    }

    if (isUniqueViolation(error)) {
      response.status(409).json({ error: 'A staff account already uses that email address.' })
      return
    }

    console.error('Staff account creation failed.', error)
    response.status(503).json({ error: 'The staff account could not be created right now.' })
  } finally {
    client.release()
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

    if (roleChanged) {
      const role = await client.query<{ role_key: string }>(
        `SELECT role_key FROM staff_roles WHERE role_key = $1`,
        [nextRole],
      )

      if (!role.rows[0]) {
        await client.query('ROLLBACK')
        transactionStarted = false
        response.status(400).json({ error: 'Choose an existing system role.' })
        return
      }
    }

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
