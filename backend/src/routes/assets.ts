import { randomUUID } from 'node:crypto'
import { Router, type ErrorRequestHandler, type NextFunction, type Request, type Response } from 'express'
import rateLimit from 'express-rate-limit'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { requireAccessToken } from '../auth/require-access-token.js'
import { getDatabasePool } from '../db/pool.js'

class AssetRouteError extends Error {
  readonly statusCode: number

  constructor(
    message: string,
    statusCode = 400,
  ) {
    super(message)
    this.statusCode = statusCode
  }
}

const assetsRouter = Router()
const businessTodaySql = "(now() AT TIME ZONE 'Asia/Manila')::date"
const assetRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 90,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})

const assetInputSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    categoryKey: z.string().trim().min(2).max(40),
    categoryOtherDetail: z.string().trim().min(2).max(100).nullable(),
    serialNumber: z.string().trim().max(120).nullable(),
    brand: z.string().trim().max(100).nullable(),
    model: z.string().trim().max(100).nullable(),
    acquisitionMethod: z.enum(['purchased', 'donated', 'other']),
    acquisitionOtherDetail: z.string().trim().min(2).max(100).nullable(),
    acquiredOn: z.iso.date(),
    valuePhp: z.number().min(0).max(100_000_000).nullable(),
    warrantyUntil: z.iso.date().nullable(),
    roomId: z.uuid().nullable(),
    residentId: z.uuid().nullable(),
    otherLocation: z.string().trim().min(2).max(120).nullable(),
    condition: z.enum(['good', 'fair', 'poor']),
    notes: z.string().trim().max(2000).nullable(),
  })
  .strict()
  .refine(
    (input) =>
      (input.categoryKey === 'other' &&
        input.categoryOtherDetail !== null &&
        input.categoryOtherDetail.length >= 2) ||
      (input.categoryKey !== 'other' && input.categoryOtherDetail === null),
    { path: ['categoryOtherDetail'], message: 'Describe the asset category when Other is selected.' },
  )
  .refine(
    (input) =>
      (input.acquisitionMethod === 'other' &&
        input.acquisitionOtherDetail !== null &&
        input.acquisitionOtherDetail.length >= 2) ||
      (input.acquisitionMethod !== 'other' && input.acquisitionOtherDetail === null),
    { path: ['acquisitionOtherDetail'], message: 'Describe the acquisition source when Other is selected.' },
  )
  .refine(
    (input) =>
      (input.roomId !== null && input.otherLocation === null) ||
      (input.roomId === null && input.otherLocation !== null && input.otherLocation.length >= 2),
    { path: ['otherLocation'], message: 'Choose a room or specify another location.' },
  )
  .refine(
    (input) => input.warrantyUntil === null || input.warrantyUntil >= input.acquiredOn,
    { path: ['warrantyUntil'], message: 'Warranty cannot end before the acquisition date.' },
  )

const assetStatusSchema = z
  .object({
    status: z.enum(['in_service', 'out_of_service', 'disposed']),
    reason: z.string().trim().min(2).max(1000),
    confirmDisposal: z.boolean(),
  })
  .strict()
  .refine(
    (input) => input.status !== 'disposed' || input.confirmDisposal,
    { path: ['confirmDisposal'], message: 'Confirm disposal before changing this asset status.' },
  )

function requireRoles(...roles: string[]) {
  return (request: Request, response: Response, next: NextFunction) => {
    if (!request.auth || !roles.includes(request.auth.roleKey)) {
      response.status(403).json({ error: 'You do not have permission to access asset management.' })
      return
    }

    next()
  }
}

function validId(value: string) {
  return z.uuid().safeParse(value).success
}

function routeParam(value: string | string[] | undefined) {
  return typeof value === 'string' ? value : null
}

async function withTransaction<T>(work: (client: PoolClient) => Promise<T>) {
  const client = await getDatabasePool().connect()
  try {
    await client.query('BEGIN')
    try {
      const result = await work(client)
      await client.query('COMMIT')
      return result
    } catch (error) {
      try {
        await client.query('ROLLBACK')
      } catch (rollbackError) {
        console.error('Asset transaction rollback failed.', rollbackError)
      }
      throw error
    }
  } finally {
    client.release()
  }
}

async function validateAssetReferences(
  client: PoolClient,
  input: z.infer<typeof assetInputSchema>,
) {
  const category = await client.query(
    'SELECT category_key FROM asset_categories WHERE category_key = $1 AND active',
    [input.categoryKey],
  )
  if (!category.rowCount) throw new AssetRouteError('Choose an active asset category.')

  if (input.roomId) {
    const room = await client.query('SELECT id FROM rooms WHERE id = $1 AND active', [input.roomId])
    if (!room.rowCount) throw new AssetRouteError('Choose an active room.')
  }

  if (input.residentId) {
    const resident = await client.query(
      `SELECT r.id
       FROM residents AS r
       WHERE r.id = $1 AND r.status = 'active'`,
      [input.residentId],
    )
    if (!resident.rowCount) throw new AssetRouteError('Choose an active resident.')
  }

  const acquired = await client.query<{ valid: boolean }>(
    `SELECT $1::date <= ${businessTodaySql} AS valid`,
    [input.acquiredOn],
  )
  if (!acquired.rows[0]?.valid) {
    throw new AssetRouteError('The acquisition date cannot be in the future.')
  }
}

assetsRouter.use(assetRateLimit, requireAccessToken)

assetsRouter.get('/categories', requireRoles('admin', 'finance', 'maintenance'), async (_request, response) => {
  const result = await getDatabasePool().query(
    `SELECT category_key AS "categoryKey", display_name AS "displayName"
     FROM asset_categories WHERE active ORDER BY display_name`,
  )
  response.json({ categories: result.rows })
})

assetsRouter.get('/reference', requireRoles('admin', 'finance'), async (_request, response) => {
  const pool = getDatabasePool()
  const [categories, rooms, residents] = await Promise.all([
    pool.query(
      `SELECT category_key AS "categoryKey", display_name AS "displayName"
       FROM asset_categories WHERE active ORDER BY display_name`,
    ),
    pool.query(
      `SELECT id, room_code AS "roomCode", location
       FROM rooms WHERE active ORDER BY room_code`,
    ),
    pool.query(
      `SELECT id, full_name AS "fullName"
       FROM residents WHERE status = 'active' ORDER BY full_name`,
    ),
  ])
  response.json({ categories: categories.rows, rooms: rooms.rows, residents: residents.rows })
})

assetsRouter.get('/', requireRoles('admin', 'finance', 'maintenance'), async (request, response) => {
  const parsed = z
    .object({
      q: z.string().trim().max(100).optional(),
      status: z.enum(['in_service', 'under_maintenance', 'out_of_service', 'disposed']).optional(),
      category: z.string().trim().max(40).optional(),
    })
    .safeParse(request.query)

  if (!parsed.success) {
    response.status(400).json({ error: 'The asset filters are invalid.' })
    return
  }

  const values: string[] = []
  const clauses = ['true']
  if (parsed.data.q) {
    values.push(`%${parsed.data.q}%`)
    clauses.push(`(a.asset_tag ILIKE $${values.length} OR a.name ILIKE $${values.length} OR a.serial_number ILIKE $${values.length})`)
  }
  if (parsed.data.status) {
    values.push(parsed.data.status)
    clauses.push(`a.status = $${values.length}`)
  }
  if (parsed.data.category) {
    values.push(parsed.data.category)
    clauses.push(`a.category_key = $${values.length}`)
  }

  const [assets, summary, categorySummary] = await Promise.all([
    getDatabasePool().query(
      `SELECT a.id, a.asset_tag AS "assetTag", a.name, a.category_key AS "categoryKey",
              COALESCE(a.category_other_detail, c.display_name) AS category,
              a.category_other_detail AS "categoryOtherDetail", a.serial_number AS "serialNumber",
              a.brand, a.model, a.acquisition_method AS "acquisitionMethod",
              a.acquisition_other_detail AS "acquisitionOtherDetail",
              a.acquired_on AS "acquiredOn", a.value_php AS "valuePhp",
              a.warranty_until AS "warrantyUntil",
              a.room_id AS "roomId", r.room_code AS "roomCode",
              a.other_location AS "otherLocation", a.resident_id AS "residentId",
              resident.full_name AS "residentName", a.condition, a.status, a.notes,
              a.created_at AS "createdAt"
       FROM assets AS a
       JOIN asset_categories AS c ON c.category_key = a.category_key
       LEFT JOIN rooms AS r ON r.id = a.room_id
       LEFT JOIN residents AS resident ON resident.id = a.resident_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY a.asset_tag DESC
       LIMIT 250`,
      values,
    ),
    getDatabasePool().query(
      `SELECT
         count(*) FILTER (WHERE status <> 'disposed')::int AS "assetsInUse",
         count(*) FILTER (WHERE status = 'in_service')::int AS "inService",
         count(*) FILTER (WHERE status = 'under_maintenance')::int AS "underMaintenance",
         count(*) FILTER (WHERE status = 'out_of_service')::int AS "outOfService",
         count(*) FILTER (WHERE status = 'disposed')::int AS disposed
       FROM assets`,
    ),
    getDatabasePool().query(
      `SELECT c.category_key AS "categoryKey", c.display_name AS category,
              count(a.id)::int AS count
       FROM asset_categories AS c
       LEFT JOIN assets AS a ON a.category_key = c.category_key AND a.status <> 'disposed'
       WHERE c.active
       GROUP BY c.category_key, c.display_name
       ORDER BY count DESC, c.display_name`,
    ),
  ])

  response.json({
    assets: assets.rows,
    summary: summary.rows[0],
    categories: categorySummary.rows,
  })
})

assetsRouter.get('/:assetId', requireRoles('admin', 'finance', 'maintenance'), async (request, response) => {
  const assetId = routeParam(request.params.assetId)
  if (!assetId || !validId(assetId)) {
    response.status(400).json({ error: 'The asset identifier is invalid.' })
    return
  }

  const pool = getDatabasePool()
  const [asset, tasks, history] = await Promise.all([
    pool.query(
      `SELECT a.id, a.asset_tag AS "assetTag", a.name, a.category_key AS "categoryKey",
              COALESCE(a.category_other_detail, c.display_name) AS category,
              a.category_other_detail AS "categoryOtherDetail", a.serial_number AS "serialNumber",
              a.brand, a.model, a.acquisition_method AS "acquisitionMethod",
              a.acquisition_other_detail AS "acquisitionOtherDetail",
              a.acquired_on AS "acquiredOn", a.value_php AS "valuePhp",
              a.warranty_until AS "warrantyUntil", a.room_id AS "roomId",
              r.room_code AS "roomCode", a.resident_id AS "residentId",
              resident.full_name AS "residentName", a.other_location AS "otherLocation",
              a.condition, a.status, a.notes, a.created_at AS "createdAt"
       FROM assets AS a
       JOIN asset_categories AS c ON c.category_key = a.category_key
       LEFT JOIN rooms AS r ON r.id = a.room_id
       LEFT JOIN residents AS resident ON resident.id = a.resident_id
       WHERE a.id = $1`,
      [assetId],
    ),
    pool.query(
      `SELECT t.id, t.task_code AS "taskCode", t.title, t.task_type AS "taskType",
              t.origin, t.priority, t.due_on AS "dueOn", t.status, t.details,
              t.completion_note AS "completionNote", t.completed_at AS "completedAt",
              staff.full_name AS "assignedName"
       FROM maintenance_tasks AS t
       LEFT JOIN staff_accounts AS staff ON staff.id = t.assigned_to
       WHERE t.asset_id = $1
       ORDER BY t.created_at DESC
       LIMIT 50`,
      [assetId],
    ),
    pool.query(
      `SELECT h.previous_status AS "previousStatus", h.new_status AS "newStatus",
              h.note, h.created_at AS "createdAt", staff.full_name AS "changedBy"
       FROM asset_status_history AS h
       JOIN staff_accounts AS staff ON staff.id = h.changed_by
       WHERE h.asset_id = $1
       ORDER BY h.created_at DESC
       LIMIT 50`,
      [assetId],
    ),
  ])

  if (!asset.rowCount) {
    response.status(404).json({ error: 'The asset could not be found.' })
    return
  }

  response.json({ asset: asset.rows[0], tasks: tasks.rows, history: history.rows })
})

assetsRouter.post('/', requireRoles('admin', 'finance'), async (request, response) => {
  const parsed = assetInputSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({ error: parsed.error.issues[0]?.message ?? 'The asset record is invalid.' })
    return
  }

  const input = parsed.data
  const asset = await withTransaction(async (client) => {
    await validateAssetReferences(client, input)
    const code = await client.query<{ assetTag: string }>(
      `SELECT 'AST-' || lpad(nextval('asset_tag_seq')::text, 4, '0') AS "assetTag"`,
    )
    const id = randomUUID()
    const result = await client.query(
      `INSERT INTO assets (
         id, asset_tag, name, category_key, category_other_detail, serial_number,
         brand, model, acquisition_method, acquisition_other_detail, acquired_on,
         value_php, warranty_until, room_id, resident_id, other_location, condition,
         notes, created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
       RETURNING id, asset_tag AS "assetTag", name, status`,
      [
        id,
        code.rows[0]?.assetTag,
        input.name,
        input.categoryKey,
        input.categoryOtherDetail,
        input.serialNumber || null,
        input.brand || null,
        input.model || null,
        input.acquisitionMethod,
        input.acquisitionOtherDetail,
        input.acquiredOn,
        input.valuePhp,
        input.warrantyUntil,
        input.roomId,
        input.residentId,
        input.otherLocation || null,
        input.condition,
        input.notes || null,
        request.auth?.accountId,
      ],
    )
    await client.query(
      `INSERT INTO asset_status_history (id, asset_id, new_status, note, changed_by)
       VALUES ($1, $2, 'in_service', 'Asset registered.', $3)`,
      [randomUUID(), id, request.auth?.accountId],
    )
    return result.rows[0]
  })

  response.status(201).json({ asset })
})

assetsRouter.patch('/:assetId', requireRoles('admin', 'finance'), async (request, response) => {
  const assetId = routeParam(request.params.assetId)
  if (!assetId || !validId(assetId)) {
    response.status(400).json({ error: 'The asset identifier is invalid.' })
    return
  }
  const parsed = assetInputSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({ error: parsed.error.issues[0]?.message ?? 'The asset record is invalid.' })
    return
  }

  const input = parsed.data
  const asset = await withTransaction(async (client) => {
    const current = await client.query(
      "SELECT id, status FROM assets WHERE id = $1 FOR UPDATE",
      [assetId],
    )
    if (!current.rowCount) throw new AssetRouteError('The asset could not be found.', 404)
    if (current.rows[0]?.status === 'disposed') {
      throw new AssetRouteError('Disposed assets are retained as read-only records.', 409)
    }
    await validateAssetReferences(client, input)
    const updated = await client.query(
      `UPDATE assets
       SET name = $2, category_key = $3, category_other_detail = $4, serial_number = $5,
           brand = $6, model = $7, acquisition_method = $8, acquisition_other_detail = $9,
           acquired_on = $10, value_php = $11, warranty_until = $12, room_id = $13,
           resident_id = $14, other_location = $15, condition = $16, notes = $17,
           updated_at = now()
       WHERE id = $1
       RETURNING id, asset_tag AS "assetTag", name, status`,
      [
        assetId,
        input.name,
        input.categoryKey,
        input.categoryOtherDetail,
        input.serialNumber || null,
        input.brand || null,
        input.model || null,
        input.acquisitionMethod,
        input.acquisitionOtherDetail,
        input.acquiredOn,
        input.valuePhp,
        input.warrantyUntil,
        input.roomId,
        input.residentId,
        input.otherLocation || null,
        input.condition,
        input.notes || null,
      ],
    )
    return updated.rows[0]
  })

  response.json({ asset })
})

assetsRouter.patch('/:assetId/status', requireRoles('admin', 'finance'), async (request, response) => {
  const assetId = routeParam(request.params.assetId)
  if (!assetId || !validId(assetId)) {
    response.status(400).json({ error: 'The asset identifier is invalid.' })
    return
  }
  const parsed = assetStatusSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({ error: parsed.error.issues[0]?.message ?? 'The asset status change is invalid.' })
    return
  }

  const { status, reason } = parsed.data
  const asset = await withTransaction(async (client) => {
    const current = await client.query<{ id: string; status: string }>(
      'SELECT id, status FROM assets WHERE id = $1 FOR UPDATE',
      [assetId],
    )
    const record = current.rows[0]
    if (!record) throw new AssetRouteError('The asset could not be found.', 404)
    if (record.status === 'disposed') {
      throw new AssetRouteError('A disposed asset cannot be reactivated.', 409)
    }
    if (record.status === status) {
      throw new AssetRouteError('The asset already has this status.', 409)
    }
    if (status === 'in_service' && record.status === 'under_maintenance') {
      throw new AssetRouteError('Complete the linked maintenance task before returning this asset to service.', 409)
    }
    if (status === 'disposed') {
      const openTasks = await client.query(
        `SELECT id FROM maintenance_tasks
         WHERE asset_id = $1 AND status IN ('open', 'in_progress')
         LIMIT 1`,
        [record.id],
      )
      if (openTasks.rowCount) {
        throw new AssetRouteError('Resolve open maintenance tasks before disposing this asset.', 409)
      }
    }
    await client.query('UPDATE assets SET status = $2, updated_at = now() WHERE id = $1', [
      record.id,
      status,
    ])
    await client.query(
      `INSERT INTO asset_status_history
         (id, asset_id, previous_status, new_status, note, changed_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [randomUUID(), record.id, record.status, status, reason, request.auth?.accountId],
    )
    return { id: record.id, status }
  })

  response.json({ asset })
})

const assetErrorHandler: ErrorRequestHandler = (error, _request, response, next) => {
  if (error instanceof AssetRouteError) {
    response.status(error.statusCode).json({ error: error.message })
    return
  }
  next(error)
}

assetsRouter.use(assetErrorHandler)

export default assetsRouter
