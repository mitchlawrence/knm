import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { z } from 'zod'
import { requireAccessToken } from '../auth/require-access-token.js'
import { requirePermission } from '../auth/require-permission.js'
import { getDatabasePool } from '../db/pool.js'
import {
  createDatabaseBackup,
  getDatabaseBackup,
  listDatabaseBackups,
  restoreDatabaseBackup,
  verifyDatabaseBackup,
} from '../services/database-backups.js'

const databaseManagementRouter = Router()
function createDatabaseRateLimit(limit: number, error: string) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_request, response) => {
      response.status(429).json({ error })
    },
  })
}

const databaseReadRateLimit = createDatabaseRateLimit(
  300,
  'Too many database management requests. Please wait before trying again.',
)
const databaseWriteRateLimit = createDatabaseRateLimit(
  180,
  'Too many database management changes. Please wait before trying again.',
)
const backupCreateRateLimit = createDatabaseRateLimit(
  10,
  'Too many backup requests. Please wait before creating another backup.',
)
const backupDownloadRateLimit = createDatabaseRateLimit(
  30,
  'Too many backup downloads. Please wait before trying again.',
)
const backupRestoreRateLimit = createDatabaseRateLimit(
  3,
  'A restore was recently attempted. Please wait before trying again.',
)

const referenceListsForAdd = new Set([
  'conditions_allergies',
  'medicines',
  'referral_sources',
  'document_types',
  'departments',
  'income_categories',
  'outing_purposes',
])

const referenceCreateSchema = z
  .object({
    valueKey: z.string().trim().regex(/^[a-z0-9][a-z0-9_]{0,63}$/),
    label: z.string().trim().min(2).max(120),
    description: z.string().trim().max(500).optional(),
  })
  .strict()

const referenceUpdateSchema = z
  .object({
    label: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((entry) => entry !== undefined), {
    message: 'Provide at least one reference value field to update.',
  })

const settingsUpdateSchema = z
  .object({
    settings: z
      .array(
        z
          .object({
            settingKey: z.string().trim().min(3).max(60),
            numericValue: z.number().int().min(0).max(100_000),
          })
          .strict(),
      )
      .min(1)
      .max(30)
      .refine(
        (settings) => new Set(settings.map((setting) => setting.settingKey)).size === settings.length,
        'Settings must be unique.',
      ),
  })
  .strict()

const restoreSchema = z
  .object({
    confirmation: z.string().trim().min(8).max(40),
  })
  .strict()

function parseUuid(value: string | string[]) {
  return z.string().uuid().safeParse(value)
}

databaseManagementRouter.use(requireAccessToken, requirePermission('system.database.manage'))

databaseManagementRouter.get('/references', databaseReadRateLimit, async (_request, response) => {
  try {
    const result = await getDatabasePool().query(
      `SELECT list_key AS "listKey", value_key AS "valueKey", label,
              description, active, fixed, updated_at AS "updatedAt"
       FROM system_reference_values
       ORDER BY list_key, label`,
    )
    response.status(200).json({ references: result.rows })
  } catch (error) {
    console.error('Reference list request failed.', error)
    response.status(503).json({ error: 'Reference lists are temporarily unavailable.' })
  }
})

databaseManagementRouter.post('/references/:listKey', databaseWriteRateLimit, async (request, response) => {
  const listKey = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/).safeParse(request.params.listKey)
  const parsed = referenceCreateSchema.safeParse(request.body)

  if (!listKey.success || !parsed.success) {
    response.status(400).json({
      error: 'Check the reference value and try again.',
      fields: parsed.success ? undefined : parsed.error.flatten().fieldErrors,
    })
    return
  }

  if (!referenceListsForAdd.has(listKey.data)) {
    response.status(409).json({ error: 'This reference list does not allow new values.' })
    return
  }

  try {
    const result = await getDatabasePool().query(
      `INSERT INTO system_reference_values (list_key, value_key, label, description)
       VALUES ($1, $2, $3, $4)
       RETURNING list_key AS "listKey", value_key AS "valueKey", label,
                 description, active, fixed, updated_at AS "updatedAt"`,
      [listKey.data, parsed.data.valueKey, parsed.data.label, parsed.data.description || null],
    )
    response.status(201).json({ reference: result.rows[0] })
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '23505'
    ) {
      response.status(409).json({ error: 'That reference value already exists in this list.' })
      return
    }

    console.error('Reference value creation failed.', error)
    response.status(503).json({ error: 'The reference value could not be saved right now.' })
  }
})

databaseManagementRouter.patch('/references/:listKey/:valueKey', databaseWriteRateLimit, async (request, response) => {
  const listKey = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/).safeParse(request.params.listKey)
  const valueKey = z.string().regex(/^[a-z0-9][a-z0-9_]{0,63}$/).safeParse(request.params.valueKey)
  const parsed = referenceUpdateSchema.safeParse(request.body)

  if (!listKey.success || !valueKey.success || !parsed.success) {
    response.status(400).json({
      error: 'Check the reference value and try again.',
      fields: parsed.success ? undefined : parsed.error.flatten().fieldErrors,
    })
    return
  }

  try {
    const result = await getDatabasePool().query(
      `UPDATE system_reference_values
       SET label = COALESCE($1, label),
           description = CASE WHEN $2::boolean THEN $3 ELSE description END,
           active = COALESCE($4, active),
           updated_at = now()
       WHERE list_key = $5
         AND value_key = $6
         AND fixed = false
       RETURNING list_key AS "listKey", value_key AS "valueKey", label,
                 description, active, fixed, updated_at AS "updatedAt"`,
      [
        parsed.data.label ?? null,
        parsed.data.description !== undefined,
        parsed.data.description ?? null,
        parsed.data.active ?? null,
        listKey.data,
        valueKey.data,
      ],
    )

    if (!result.rows[0]) {
      const current = await getDatabasePool().query<{ fixed: boolean }>(
        `SELECT fixed FROM system_reference_values WHERE list_key = $1 AND value_key = $2`,
        [listKey.data, valueKey.data],
      )

      if (!current.rows[0]) {
        response.status(404).json({ error: 'Reference value not found.' })
        return
      }

      response.status(409).json({ error: 'Fixed reference values cannot be changed.' })
      return
    }

    response.status(200).json({ reference: result.rows[0] })
  } catch (error) {
    console.error('Reference value update failed.', error)
    response.status(503).json({ error: 'The reference value could not be updated right now.' })
  }
})

databaseManagementRouter.get('/settings', databaseReadRateLimit, async (_request, response) => {
  try {
    const result = await getDatabasePool().query(
      `SELECT setting_key AS "settingKey", display_name AS "displayName",
              description, numeric_value AS "numericValue",
              minimum_value AS "minimumValue", maximum_value AS "maximumValue",
              updated_at AS "updatedAt"
       FROM system_settings
       ORDER BY setting_key`,
    )
    response.status(200).json({ settings: result.rows })
  } catch (error) {
    console.error('System settings request failed.', error)
    response.status(503).json({ error: 'System settings are temporarily unavailable.' })
  }
})

databaseManagementRouter.patch('/settings', databaseWriteRateLimit, async (request, response) => {
  const parsed = settingsUpdateSchema.safeParse(request.body)

  if (!parsed.success || !request.auth) {
    response.status(400).json({
      error: 'Check the setting values and try again.',
      fields: parsed.success ? undefined : parsed.error.flatten().fieldErrors,
    })
    return
  }

  const client = await getDatabasePool().connect()
  let transactionStarted = false

  try {
    await client.query('BEGIN')
    transactionStarted = true
    const existing = await client.query<{
      setting_key: string
      numeric_value: number
      minimum_value: number
      maximum_value: number
    }>(
      `SELECT setting_key, numeric_value, minimum_value, maximum_value
       FROM system_settings
       FOR UPDATE`,
    )
    const values = new Map(
      existing.rows.map((setting) => [setting.setting_key, setting.numeric_value]),
    )

    for (const setting of parsed.data.settings) {
      const current = existing.rows.find((row) => row.setting_key === setting.settingKey)

      if (!current) {
        await client.query('ROLLBACK')
        transactionStarted = false
        response.status(400).json({ error: `Unknown setting: ${setting.settingKey}.` })
        return
      }

      if (
        setting.numericValue < current.minimum_value ||
        setting.numericValue > current.maximum_value
      ) {
        await client.query('ROLLBACK')
        transactionStarted = false
        response.status(400).json({
          error: `${setting.settingKey} must be between ${current.minimum_value} and ${current.maximum_value}.`,
        })
        return
      }

      values.set(setting.settingKey, setting.numericValue)
    }

    if (
      (values.get('face_match_retry_percent') ?? 0) >=
      (values.get('face_match_accept_percent') ?? 0)
    ) {
      await client.query('ROLLBACK')
      transactionStarted = false
      response.status(400).json({
        error: 'The retry confidence threshold must stay below the acceptance threshold.',
      })
      return
    }

    if (
      (values.get('manual_search_failure_threshold') ?? 0) >
      (values.get('identification_max_failures') ?? 0)
    ) {
      await client.query('ROLLBACK')
      transactionStarted = false
      response.status(400).json({
        error: 'The manual-search threshold cannot exceed the maximum identification failures.',
      })
      return
    }

    for (const setting of parsed.data.settings) {
      await client.query(
        `UPDATE system_settings
         SET numeric_value = $1, updated_by = $2, updated_at = now()
         WHERE setting_key = $3`,
        [setting.numericValue, request.auth.accountId, setting.settingKey],
      )
    }

    const result = await client.query(
      `SELECT setting_key AS "settingKey", display_name AS "displayName",
              description, numeric_value AS "numericValue",
              minimum_value AS "minimumValue", maximum_value AS "maximumValue",
              updated_at AS "updatedAt"
       FROM system_settings
       ORDER BY setting_key`,
    )
    await client.query('COMMIT')
    transactionStarted = false
    response.status(200).json({ settings: result.rows })
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK')
      } catch (rollbackError) {
        console.error('System settings update rollback failed.', rollbackError)
      }
    }

    console.error('System settings update failed.', error)
    response.status(503).json({ error: 'System settings could not be saved right now.' })
  } finally {
    client.release()
  }
})

databaseManagementRouter.get('/backups', databaseReadRateLimit, async (_request, response) => {
  try {
    const backups = await listDatabaseBackups()
    response.status(200).json({ backups })
  } catch (error) {
    console.error('Database backup list request failed.', error)
    response.status(503).json({ error: 'Database backups are temporarily unavailable.' })
  }
})

databaseManagementRouter.post('/backups', backupCreateRateLimit, async (request, response) => {
  if (!request.auth) {
    response.status(401).json({ error: 'Authentication is required.' })
    return
  }

  try {
    const backup = await createDatabaseBackup(request.auth.accountId)
    response.status(201).json({ backup })
  } catch (error) {
    console.error('Manual database backup failed.', error)
    response.status(503).json({
      error: error instanceof Error ? error.message : 'The database backup could not be created.',
    })
  }
})

databaseManagementRouter.get('/backups/:backupId/download', backupDownloadRateLimit, async (request, response) => {
  const backupId = parseUuid(request.params.backupId)

  if (!backupId.success) {
    response.status(400).json({ error: 'Choose a valid database backup.' })
    return
  }

  try {
    const backup = await getDatabaseBackup(backupId.data)

    if (!backup) {
      response.status(404).json({ error: 'Database backup not found.' })
      return
    }

    if (!(await verifyDatabaseBackup(backup))) {
      response.status(409).json({ error: 'The backup file is missing or failed its integrity check.' })
      return
    }

    response.download(backup.filePath, backup.filename, (error) => {
      if (error) {
        console.error('Database backup download failed.', error)
      }
    })
  } catch (error) {
    console.error('Database backup download request failed.', error)
    response.status(503).json({ error: 'The database backup could not be downloaded right now.' })
  }
})

databaseManagementRouter.post('/backups/:backupId/restore', backupRestoreRateLimit, async (request, response) => {
  const backupId = parseUuid(request.params.backupId)
  const parsed = restoreSchema.safeParse(request.body)

  if (!backupId.success || !parsed.success || !request.auth) {
    response.status(400).json({
      error: 'Enter the requested restore confirmation.',
      fields: parsed.success ? undefined : parsed.error.flatten().fieldErrors,
    })
    return
  }

  if (parsed.data.confirmation !== `RESTORE ${backupId.data.slice(0, 8)}`) {
    response.status(400).json({
      error: `Type RESTORE ${backupId.data.slice(0, 8)} to confirm this operation.`,
    })
    return
  }

  try {
    const backup = await getDatabaseBackup(backupId.data)

    if (!backup) {
      response.status(404).json({ error: 'Database backup not found.' })
      return
    }

    if (!(await verifyDatabaseBackup(backup))) {
      response.status(409).json({ error: 'The backup file is missing or failed its integrity check.' })
      return
    }

    const safetyBackup = await createDatabaseBackup(request.auth.accountId)

    try {
      await restoreDatabaseBackup(backup.filePath)
      response.status(200).json({
        message: 'The database restore completed.',
        safetyBackupId: safetyBackup.id,
      })
    } catch (error) {
      console.error('Database restore failed after safety backup.', error)
      response.status(503).json({
        error: 'The restore did not complete. A pre-restore safety backup is available.',
        safetyBackupId: safetyBackup.id,
      })
    }
  } catch (error) {
    console.error('Database restore request failed.', error)
    response.status(503).json({
      error: error instanceof Error ? error.message : 'The database could not be restored.',
    })
  }
})

export default databaseManagementRouter
