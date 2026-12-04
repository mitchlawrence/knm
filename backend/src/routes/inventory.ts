import { randomUUID } from 'node:crypto'
import { Router, type ErrorRequestHandler, type NextFunction, type Request, type Response } from 'express'
import rateLimit from 'express-rate-limit'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { requireAccessToken } from '../auth/require-access-token.js'
import { getDatabasePool } from '../db/pool.js'

class InventoryRouteError extends Error {
  readonly statusCode: number

  constructor(
    message: string,
    statusCode = 400,
  ) {
    super(message)
    this.statusCode = statusCode
  }
}

const inventoryRouter = Router()
const businessTodaySql = "(now() AT TIME ZONE 'Asia/Manila')::date"
const inventoryRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 90,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})

const quantitySchema = z
  .number()
  .positive()
  .max(99_999_999.999)
  .refine((quantity) => Math.abs(quantity * 1000 - Math.round(quantity * 1000)) < 0.000001, {
    message: 'Quantities can have up to three decimal places.',
  })

const categorySchema = z
  .object({
    displayName: z.string().trim().min(2).max(80),
    description: z.string().trim().max(240),
    tracksExpiry: z.boolean(),
    expiryAlertDays: z.number().int().min(1).max(365).nullable(),
    active: z.boolean(),
  })
  .strict()
  .refine(
    (category) =>
      (category.tracksExpiry && category.expiryAlertDays !== null) ||
      (!category.tracksExpiry && category.expiryAlertDays === null),
    { path: ['expiryAlertDays'], message: 'Set an expiry alert window only when expiry is tracked.' },
  )

const unitSchema = z
  .object({
    displayName: z.string().trim().min(1).max(40),
    symbol: z.string().trim().min(1).max(16),
    measureType: z.enum(['weight', 'volume', 'count', 'other']),
    measureOtherDetail: z.string().trim().min(2).max(80).nullable(),
    active: z.boolean(),
  })
  .strict()
  .refine(
    (unit) =>
      (unit.measureType === 'other' &&
        unit.measureOtherDetail !== null &&
        unit.measureOtherDetail.length >= 2) ||
      (unit.measureType !== 'other' && unit.measureOtherDetail === null),
    { path: ['measureOtherDetail'], message: 'Describe the measurement when Other is selected.' },
  )

const itemSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    categoryKey: z.string().trim().min(2).max(40),
    categoryOtherDetail: z.string().trim().min(2).max(100).nullable(),
    unitKey: z.string().trim().min(2).max(40),
    reorderLevel: z.number().min(0).max(99_999_999.999),
    description: z.string().trim().max(1000),
    status: z.enum(['active', 'inactive']),
  })
  .strict()
  .refine(
    (item) =>
      (item.categoryKey === 'other_supplies' &&
        item.categoryOtherDetail !== null &&
        item.categoryOtherDetail.length >= 2) ||
      (item.categoryKey !== 'other_supplies' && item.categoryOtherDetail === null),
    { path: ['categoryOtherDetail'], message: 'Describe the supply when Other Supplies is selected.' },
  )
  .refine(
    (item) => Math.abs(item.reorderLevel * 1000 - Math.round(item.reorderLevel * 1000)) < 0.000001,
    { path: ['reorderLevel'], message: 'The reorder level can have up to three decimal places.' },
  )

const deliverySchema = z
  .object({
    receivedOn: z.iso.date(),
    source: z.enum(['purchased', 'donated', 'other']),
    sourceOtherDetail: z.string().trim().min(2).max(100).nullable(),
    supplierName: z.string().trim().min(2).max(160).nullable(),
    referenceNumber: z.string().trim().min(2).max(80).nullable(),
    receivedBy: z.uuid(),
    checkedBy: z.uuid(),
    notes: z.string().trim().max(1000),
    lines: z
      .array(
        z
          .object({
            itemId: z.uuid(),
            quantity: quantitySchema,
            expiresOn: z.iso.date().nullable(),
            batchNumber: z.string().trim().min(2).max(80).nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(60),
  })
  .strict()
  .refine(
    (delivery) =>
      (delivery.source === 'other' &&
        delivery.sourceOtherDetail !== null &&
        delivery.sourceOtherDetail.length >= 2) ||
      (delivery.source !== 'other' && delivery.sourceOtherDetail === null),
    { path: ['sourceOtherDetail'], message: 'Describe the delivery source when Other is selected.' },
  )
  .refine(
    (delivery) => new Set(delivery.lines.map((line) => line.itemId)).size === delivery.lines.length,
    { path: ['lines'], message: 'Each item may be listed once per delivery.' },
  )

const consumptionSchema = z
  .object({
    paperFormNumber: z.string().trim().min(2).max(80),
    issuedOn: z.iso.date(),
    department: z.enum([
      'kitchen',
      'nursing_station',
      'housekeeping',
      'laundry',
      'maintenance',
      'other',
    ]),
    departmentOtherDetail: z.string().trim().min(2).max(100).nullable(),
    requestedBy: z.uuid(),
    purpose: z.string().trim().max(240),
    lines: z
      .array(
        z
          .object({
            itemId: z.uuid(),
            quantity: quantitySchema,
          })
          .strict(),
      )
      .min(1)
      .max(60),
  })
  .strict()
  .refine(
    (consumption) =>
      (consumption.department === 'other' &&
        consumption.departmentOtherDetail !== null &&
        consumption.departmentOtherDetail.length >= 2) ||
      (consumption.department !== 'other' && consumption.departmentOtherDetail === null),
    { path: ['departmentOtherDetail'], message: 'Describe the department when Other is selected.' },
  )
  .refine(
    (consumption) =>
      new Set(consumption.lines.map((line) => line.itemId)).size === consumption.lines.length,
    { path: ['lines'], message: 'Each item may be listed once per consumption form.' },
  )

const goodsCheckSchema = z
  .object({
    batchId: z.uuid(),
    checkedBy: z.uuid(),
    condition: z.enum(['good', 'near_expiry', 'expired', 'damaged']),
    physicalCount: z.number().min(0).max(99_999_999.999),
    action: z.enum(['no_action', 'use_first', 'dispose']),
    remarks: z.string().trim().max(1000),
  })
  .strict()
  .refine(
    (check) => Math.abs(check.physicalCount * 1000 - Math.round(check.physicalCount * 1000)) < 0.000001,
    { path: ['physicalCount'], message: 'The physical count can have up to three decimal places.' },
  )
  .refine(
    (check) =>
      !['expired', 'damaged'].includes(check.condition) || check.action === 'dispose',
    { path: ['action'], message: 'Expired or damaged goods must be recorded for disposal.' },
  )

function requireRoles(...roles: string[]) {
  return (request: Request, response: Response, next: NextFunction) => {
    if (!request.auth || !roles.includes(request.auth.roleKey)) {
      response.status(403).json({ error: 'You do not have permission to access supply inventory.' })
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

function milliUnits(value: number | string) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 0
  return Math.round(parsed * 1000)
}

function fromMilliUnits(value: number) {
  return value / 1000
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
        console.error('Inventory transaction rollback failed.', rollbackError)
      }
      throw error
    }
  } finally {
    client.release()
  }
}

async function requireActiveStaff(client: PoolClient, id: string) {
  const result = await client.query(
    `SELECT id FROM staff_accounts WHERE id = $1 AND status = 'active'`,
    [id],
  )
  if (!result.rowCount) throw new InventoryRouteError('Choose an active staff member.')
}

async function validateItemReferences(
  client: PoolClient,
  input: z.infer<typeof itemSchema>,
) {
  const [category, unit] = await Promise.all([
    client.query(
      `SELECT category_key FROM inventory_supply_categories
       WHERE category_key = $1 AND active`,
      [input.categoryKey],
    ),
    client.query(
      'SELECT unit_key FROM inventory_units WHERE unit_key = $1 AND active',
      [input.unitKey],
    ),
  ])
  if (!category.rowCount) throw new InventoryRouteError('Choose an active supply category.')
  if (!unit.rowCount) throw new InventoryRouteError('Choose an active unit of measurement.')
}

const itemBalanceQuery = `
  WITH batch_balances AS (
    SELECT b.id AS batch_id, b.item_id, b.expires_on,
           COALESCE(sum(m.quantity_delta), 0)::numeric AS balance
    FROM inventory_batches AS b
    LEFT JOIN inventory_movements AS m ON m.batch_id = b.id
    GROUP BY b.id, b.item_id, b.expires_on
  ),
  item_balances AS (
    SELECT i.id,
           COALESCE(
             sum(GREATEST(bb.balance, 0))
               FILTER (WHERE bb.expires_on IS NULL OR bb.expires_on >= ${businessTodaySql}),
             0
           )::numeric AS usable_on_hand,
           min(bb.expires_on) FILTER (WHERE bb.balance > 0) AS nearest_expiry,
           count(bb.batch_id) FILTER (WHERE bb.balance > 0)::int AS batch_count
    FROM inventory_items AS i
    LEFT JOIN batch_balances AS bb ON bb.item_id = i.id
    GROUP BY i.id
  )
`

inventoryRouter.use(inventoryRateLimit, requireAccessToken)

inventoryRouter.get('/reference', requireRoles('admin', 'finance'), async (_request, response) => {
  const pool = getDatabasePool()
  const [categories, units, staff] = await Promise.all([
    pool.query(
      `SELECT category_key AS "categoryKey", display_name AS "displayName",
              description, tracks_expiry AS "tracksExpiry",
              expiry_alert_days AS "expiryAlertDays", active
       FROM inventory_supply_categories ORDER BY active DESC, display_name`,
    ),
    pool.query(
      `SELECT unit_key AS "unitKey", display_name AS "displayName", symbol,
              measure_type AS "measureType", measure_other_detail AS "measureOtherDetail", active
       FROM inventory_units ORDER BY active DESC, display_name`,
    ),
    pool.query(
      `SELECT id, full_name AS "fullName", role_key AS "roleKey"
       FROM staff_accounts WHERE status = 'active' ORDER BY full_name`,
    ),
  ])
  response.json({ categories: categories.rows, units: units.rows, staff: staff.rows })
})

inventoryRouter.get('/dashboard', requireRoles('admin', 'finance'), async (_request, response) => {
  const pool = getDatabasePool()
  const [items, expiry, deliveries, consumptions, categories] = await Promise.all([
    pool.query(
      `${itemBalanceQuery}
       SELECT i.id, i.item_code AS "itemCode", i.name, i.category_key AS "categoryKey",
              COALESCE(i.category_other_detail, c.display_name) AS category,
              i.reorder_level AS "reorderLevel", u.symbol AS "unitSymbol",
              ib.usable_on_hand AS "usableOnHand", ib.nearest_expiry AS "nearestExpiry",
              ib.batch_count AS "batchCount",
              CASE WHEN ib.usable_on_hand <= 0 THEN 'out_of_stock'
                   WHEN ib.usable_on_hand <= i.reorder_level THEN 'low'
                   ELSE 'normal' END AS "stockState"
       FROM inventory_items AS i
       JOIN inventory_supply_categories AS c ON c.category_key = i.category_key
       JOIN inventory_units AS u ON u.unit_key = i.unit_key
       JOIN item_balances AS ib ON ib.id = i.id
       WHERE i.status = 'active'
       ORDER BY CASE WHEN ib.usable_on_hand <= 0 THEN 0
                     WHEN ib.usable_on_hand <= i.reorder_level THEN 1 ELSE 2 END,
                i.name
       LIMIT 500`,
    ),
    pool.query(
      `SELECT count(*) FILTER (WHERE b.expires_on < ${businessTodaySql})::int AS expired,
              count(*) FILTER (
                WHERE b.expires_on >= ${businessTodaySql}
                  AND b.expires_on <= ${businessTodaySql} + c.expiry_alert_days
              )::int AS "expiringSoon"
       FROM inventory_batches AS b
       JOIN inventory_items AS i ON i.id = b.item_id AND i.status = 'active'
       JOIN inventory_supply_categories AS c ON c.category_key = i.category_key AND c.tracks_expiry
       WHERE (SELECT COALESCE(sum(m.quantity_delta), 0)
              FROM inventory_movements AS m WHERE m.batch_id = b.id) > 0`,
    ),
    pool.query(
      `SELECT d.id, d.delivery_code AS "deliveryCode", d.reference_number AS "referenceNumber",
              d.received_on AS "receivedOn", d.source, d.supplier_name AS "supplierName",
              staff.full_name AS "receivedBy",
              (SELECT count(*)::int FROM inventory_batches AS b WHERE b.delivery_id = d.id) AS "lineCount"
       FROM inventory_deliveries AS d
       JOIN staff_accounts AS staff ON staff.id = d.received_by
       ORDER BY d.created_at DESC LIMIT 6`,
    ),
    pool.query(
      `SELECT c.id, c.consumption_code AS "consumptionCode", c.paper_form_number AS "paperFormNumber",
              c.issued_on AS "issuedOn", c.department, c.department_other_detail AS "departmentOtherDetail",
              staff.full_name AS "requestedBy",
              (SELECT count(*)::int FROM inventory_consumption_lines AS l WHERE l.consumption_id = c.id) AS "lineCount"
       FROM inventory_consumptions AS c
       JOIN staff_accounts AS staff ON staff.id = c.requested_by
       ORDER BY c.created_at DESC LIMIT 6`,
    ),
    pool.query(
      `SELECT c.category_key AS "categoryKey", c.display_name AS category,
              count(i.id)::int AS "itemCount"
       FROM inventory_supply_categories AS c
       LEFT JOIN inventory_items AS i ON i.category_key = c.category_key AND i.status = 'active'
       WHERE c.active
       GROUP BY c.category_key, c.display_name
       ORDER BY c.display_name`,
    ),
  ])

  const summary = {
    activeItems: items.rowCount ?? 0,
    lowStock: items.rows.filter((item) => item.stockState === 'low').length,
    outOfStock: items.rows.filter((item) => item.stockState === 'out_of_stock').length,
    expiredBatches: expiry.rows[0]?.expired ?? 0,
    expiringSoon: expiry.rows[0]?.expiringSoon ?? 0,
  }

  response.json({
    summary,
    lowStockItems: items.rows.filter((item) => item.stockState !== 'normal').slice(0, 8),
    nearestExpiryItems: items.rows
      .filter((item) => item.nearestExpiry !== null)
      .sort((left, right) => String(left.nearestExpiry).localeCompare(String(right.nearestExpiry)))
      .slice(0, 8),
    recentDeliveries: deliveries.rows,
    recentConsumptions: consumptions.rows,
    categories: categories.rows,
  })
})

inventoryRouter.get('/items', requireRoles('admin', 'finance'), async (request, response) => {
  const parsed = z
    .object({
      category: z.string().trim().max(40).optional(),
      stock: z.enum(['low', 'out_of_stock']).optional(),
      q: z.string().trim().max(100).optional(),
      status: z.enum(['active', 'inactive', 'all']).optional(),
    })
    .safeParse(request.query)

  if (!parsed.success) {
    response.status(400).json({ error: 'The item filters are invalid.' })
    return
  }

  const values: string[] = []
  const clauses = ['true']
  if (parsed.data.status !== 'all') {
    values.push(parsed.data.status ?? 'active')
    clauses.push(`i.status = $${values.length}`)
  }
  if (parsed.data.category) {
    values.push(parsed.data.category)
    clauses.push(`i.category_key = $${values.length}`)
  }
  if (parsed.data.q) {
    values.push(`%${parsed.data.q}%`)
    clauses.push(`(i.name ILIKE $${values.length} OR i.item_code ILIKE $${values.length})`)
  }
  if (parsed.data.stock === 'low') {
    clauses.push('ib.usable_on_hand > 0 AND ib.usable_on_hand <= i.reorder_level')
  }
  if (parsed.data.stock === 'out_of_stock') {
    clauses.push('ib.usable_on_hand <= 0')
  }

  const [items, categories] = await Promise.all([
    getDatabasePool().query(
      `${itemBalanceQuery}
       SELECT i.id, i.item_code AS "itemCode", i.name, i.category_key AS "categoryKey",
              COALESCE(i.category_other_detail, c.display_name) AS category,
              i.category_other_detail AS "categoryOtherDetail", i.unit_key AS "unitKey",
              u.display_name AS "unitName", u.symbol AS "unitSymbol",
              i.reorder_level AS "reorderLevel", i.description, i.status,
              ib.usable_on_hand AS "usableOnHand", ib.nearest_expiry AS "nearestExpiry",
              ib.batch_count AS "batchCount",
              CASE WHEN ib.usable_on_hand <= 0 THEN 'out_of_stock'
                   WHEN ib.usable_on_hand <= i.reorder_level THEN 'low'
                   ELSE 'normal' END AS "stockState"
       FROM inventory_items AS i
       JOIN inventory_supply_categories AS c ON c.category_key = i.category_key
       JOIN inventory_units AS u ON u.unit_key = i.unit_key
       JOIN item_balances AS ib ON ib.id = i.id
       WHERE ${clauses.join(' AND ')}
       ORDER BY i.name
       LIMIT 500`,
      values,
    ),
    getDatabasePool().query(
      `SELECT c.category_key AS "categoryKey", c.display_name AS "displayName",
              c.description, c.tracks_expiry AS "tracksExpiry",
              c.expiry_alert_days AS "expiryAlertDays",
              count(i.id)::int AS "itemCount"
       FROM inventory_supply_categories AS c
       LEFT JOIN inventory_items AS i ON i.category_key = c.category_key AND i.status = 'active'
       WHERE c.active
       GROUP BY c.category_key, c.display_name, c.description, c.tracks_expiry, c.expiry_alert_days
       ORDER BY c.display_name`,
    ),
  ])
  response.json({ items: items.rows, categories: categories.rows })
})

inventoryRouter.post('/items', requireRoles('admin', 'finance'), async (request, response) => {
  const parsed = itemSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({ error: parsed.error.issues[0]?.message ?? 'The supply item is invalid.' })
    return
  }
  const input = parsed.data
  const item = await withTransaction(async (client) => {
    await validateItemReferences(client, input)
    const code = await client.query<{ itemCode: string }>(
      `SELECT 'ITM-' || lpad(nextval('inventory_item_code_seq')::text, 4, '0') AS "itemCode"`,
    )
    const result = await client.query(
      `INSERT INTO inventory_items (
         id, item_code, name, category_key, category_other_detail, unit_key,
         reorder_level, description, status, created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id, item_code AS "itemCode", name, status`,
      [
        randomUUID(),
        code.rows[0]?.itemCode,
        input.name,
        input.categoryKey,
        input.categoryOtherDetail,
        input.unitKey,
        input.reorderLevel,
        input.description,
        input.status,
        request.auth?.accountId,
      ],
    )
    return result.rows[0]
  })
  response.status(201).json({ item })
})

inventoryRouter.patch('/items/:itemId', requireRoles('admin', 'finance'), async (request, response) => {
  const itemId = routeParam(request.params.itemId)
  if (!itemId || !validId(itemId)) {
    response.status(400).json({ error: 'The item identifier is invalid.' })
    return
  }
  const parsed = itemSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({ error: parsed.error.issues[0]?.message ?? 'The supply item is invalid.' })
    return
  }
  const input = parsed.data
  const item = await withTransaction(async (client) => {
    const current = await client.query(
      'SELECT id FROM inventory_items WHERE id = $1 FOR UPDATE',
      [itemId],
    )
    if (!current.rowCount) throw new InventoryRouteError('The supply item could not be found.', 404)
    await validateItemReferences(client, input)
    const updated = await client.query(
      `UPDATE inventory_items
       SET name = $2, category_key = $3, category_other_detail = $4, unit_key = $5,
           reorder_level = $6, description = $7, status = $8, updated_at = now()
       WHERE id = $1
       RETURNING id, item_code AS "itemCode", name, status`,
      [
        itemId,
        input.name,
        input.categoryKey,
        input.categoryOtherDetail,
        input.unitKey,
        input.reorderLevel,
        input.description,
        input.status,
      ],
    )
    return updated.rows[0]
  })
  response.json({ item })
})

inventoryRouter.get('/catalog', requireRoles('admin', 'finance'), async (_request, response) => {
  const pool = getDatabasePool()
  const [categories, units] = await Promise.all([
    pool.query(
      `SELECT c.category_key AS "categoryKey", c.display_name AS "displayName",
              c.description, c.tracks_expiry AS "tracksExpiry",
              c.expiry_alert_days AS "expiryAlertDays", c.active,
              count(i.id)::int AS "itemCount"
       FROM inventory_supply_categories AS c
       LEFT JOIN inventory_items AS i ON i.category_key = c.category_key AND i.status = 'active'
       GROUP BY c.category_key, c.display_name, c.description, c.tracks_expiry,
                c.expiry_alert_days, c.active
       ORDER BY c.active DESC, c.display_name`,
    ),
    pool.query(
      `SELECT unit_key AS "unitKey", display_name AS "displayName", symbol,
              measure_type AS "measureType", measure_other_detail AS "measureOtherDetail",
              active, (SELECT count(*)::int FROM inventory_items AS i WHERE i.unit_key = u.unit_key
                        AND i.status = 'active') AS "itemCount"
       FROM inventory_units AS u
       ORDER BY active DESC, display_name`,
    ),
  ])
  response.json({ categories: categories.rows, units: units.rows })
})

inventoryRouter.post('/categories', requireRoles('admin', 'finance'), async (request, response) => {
  const parsed = categorySchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({ error: parsed.error.issues[0]?.message ?? 'The supply category is invalid.' })
    return
  }
  const input = parsed.data
  const category = await getDatabasePool().query(
    `INSERT INTO inventory_supply_categories
       (category_key, display_name, description, tracks_expiry, expiry_alert_days, active)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING category_key AS "categoryKey", display_name AS "displayName"`,
    [
      `cat_${randomUUID().replaceAll('-', '')}`,
      input.displayName,
      input.description,
      input.tracksExpiry,
      input.expiryAlertDays,
      input.active,
    ],
  )
  response.status(201).json({ category: category.rows[0] })
})

inventoryRouter.patch('/categories/:categoryKey', requireRoles('admin', 'finance'), async (request, response) => {
  const categoryKey = routeParam(request.params.categoryKey)
  if (!categoryKey || !/^[a-z0-9_]{2,40}$/.test(categoryKey)) {
    response.status(400).json({ error: 'The category identifier is invalid.' })
    return
  }
  const parsed = categorySchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({ error: parsed.error.issues[0]?.message ?? 'The supply category is invalid.' })
    return
  }
  const input = parsed.data
  const category = await withTransaction(async (client) => {
    const current = await client.query(
      'SELECT category_key FROM inventory_supply_categories WHERE category_key = $1 FOR UPDATE',
      [categoryKey],
    )
    if (!current.rowCount) throw new InventoryRouteError('The supply category could not be found.', 404)
    if (!input.active) {
      const activeItems = await client.query(
        `SELECT id FROM inventory_items
         WHERE category_key = $1 AND status = 'active' LIMIT 1`,
        [categoryKey],
      )
      if (activeItems.rowCount) {
        throw new InventoryRouteError('Move or deactivate active items before deactivating this category.', 409)
      }
    }
    if (input.tracksExpiry) {
      const missingExpiry = await client.query(
        `SELECT b.id
         FROM inventory_batches AS b
         JOIN inventory_items AS i ON i.id = b.item_id
         WHERE i.category_key = $1 AND b.expires_on IS NULL
           AND (SELECT COALESCE(sum(m.quantity_delta), 0)
                FROM inventory_movements AS m WHERE m.batch_id = b.id) > 0
         LIMIT 1`,
        [categoryKey],
      )
      if (missingExpiry.rowCount) {
        throw new InventoryRouteError('Record expiry dates for existing batches before enabling expiry tracking.', 409)
      }
    }
    const updated = await client.query(
      `UPDATE inventory_supply_categories
       SET display_name = $2, description = $3, tracks_expiry = $4,
           expiry_alert_days = $5, active = $6
       WHERE category_key = $1
       RETURNING category_key AS "categoryKey", display_name AS "displayName"`,
      [
        categoryKey,
        input.displayName,
        input.description,
        input.tracksExpiry,
        input.expiryAlertDays,
        input.active,
      ],
    )
    return updated.rows[0]
  })
  response.json({ category })
})

inventoryRouter.post('/units', requireRoles('admin', 'finance'), async (request, response) => {
  const parsed = unitSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({ error: parsed.error.issues[0]?.message ?? 'The unit is invalid.' })
    return
  }
  const input = parsed.data
  const unit = await getDatabasePool().query(
    `INSERT INTO inventory_units
       (unit_key, display_name, symbol, measure_type, measure_other_detail, active)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING unit_key AS "unitKey", display_name AS "displayName", symbol`,
    [
      `unit_${randomUUID().replaceAll('-', '')}`,
      input.displayName,
      input.symbol,
      input.measureType,
      input.measureOtherDetail,
      input.active,
    ],
  )
  response.status(201).json({ unit: unit.rows[0] })
})

inventoryRouter.patch('/units/:unitKey', requireRoles('admin', 'finance'), async (request, response) => {
  const unitKey = routeParam(request.params.unitKey)
  if (!unitKey || !/^[a-z0-9_]{2,40}$/.test(unitKey)) {
    response.status(400).json({ error: 'The unit identifier is invalid.' })
    return
  }
  const parsed = unitSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({ error: parsed.error.issues[0]?.message ?? 'The unit is invalid.' })
    return
  }
  const input = parsed.data
  const unit = await withTransaction(async (client) => {
    const current = await client.query(
      'SELECT unit_key FROM inventory_units WHERE unit_key = $1 FOR UPDATE',
      [unitKey],
    )
    if (!current.rowCount) throw new InventoryRouteError('The unit of measurement could not be found.', 404)
    if (!input.active) {
      const activeItems = await client.query(
        `SELECT id FROM inventory_items
         WHERE unit_key = $1 AND status = 'active' LIMIT 1`,
        [unitKey],
      )
      if (activeItems.rowCount) {
        throw new InventoryRouteError('Move or deactivate active items before deactivating this unit.', 409)
      }
    }
    const updated = await client.query(
      `UPDATE inventory_units
       SET display_name = $2, symbol = $3, measure_type = $4,
           measure_other_detail = $5, active = $6
       WHERE unit_key = $1
       RETURNING unit_key AS "unitKey", display_name AS "displayName", symbol`,
      [
        unitKey,
        input.displayName,
        input.symbol,
        input.measureType,
        input.measureOtherDetail,
        input.active,
      ],
    )
    return updated.rows[0]
  })
  response.json({ unit })
})

inventoryRouter.get('/deliveries', requireRoles('admin', 'finance'), async (_request, response) => {
  const result = await getDatabasePool().query(
    `SELECT d.id, d.delivery_code AS "deliveryCode", d.reference_number AS "referenceNumber",
            d.received_on AS "receivedOn", d.source, d.source_other_detail AS "sourceOtherDetail",
            d.supplier_name AS "supplierName", d.notes,
            received.full_name AS "receivedBy", checked.full_name AS "checkedBy",
            encoded.full_name AS "encodedBy",
            count(b.id)::int AS "lineCount"
     FROM inventory_deliveries AS d
     JOIN staff_accounts AS received ON received.id = d.received_by
     JOIN staff_accounts AS checked ON checked.id = d.checked_by
     JOIN staff_accounts AS encoded ON encoded.id = d.created_by
     LEFT JOIN inventory_batches AS b ON b.delivery_id = d.id
     GROUP BY d.id, received.full_name, checked.full_name, encoded.full_name
     ORDER BY d.created_at DESC
     LIMIT 200`,
  )
  response.json({ deliveries: result.rows })
})

inventoryRouter.post('/deliveries', requireRoles('admin', 'finance'), async (request, response) => {
  const parsed = deliverySchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({ error: parsed.error.issues[0]?.message ?? 'The delivery record is invalid.' })
    return
  }
  const input = parsed.data
  const delivery = await withTransaction(async (client) => {
    const dateCheck = await client.query<{ valid: boolean }>(
      `SELECT $1::date <= ${businessTodaySql} AS valid`,
      [input.receivedOn],
    )
    if (!dateCheck.rows[0]?.valid) {
      throw new InventoryRouteError('The received date cannot be in the future.')
    }
    await requireActiveStaff(client, input.receivedBy)
    await requireActiveStaff(client, input.checkedBy)

    const orderedLines = [...input.lines].sort((left, right) => left.itemId.localeCompare(right.itemId))
    for (const line of orderedLines) {
      const item = await client.query<{ id: string; category_key: string; tracks_expiry: boolean }>(
        `SELECT i.id, i.category_key, c.tracks_expiry
         FROM inventory_items AS i
         JOIN inventory_supply_categories AS c ON c.category_key = i.category_key
         WHERE i.id = $1 AND i.status = 'active'
         FOR UPDATE OF i`,
        [line.itemId],
      )
      const itemRow = item.rows[0]
      if (!itemRow) throw new InventoryRouteError('A selected supply item is inactive or unavailable.')
      if (itemRow.tracks_expiry && !line.expiresOn) {
        throw new InventoryRouteError('An expiry date is required for this supply category.')
      }
      if (!itemRow.tracks_expiry && line.expiresOn) {
        throw new InventoryRouteError('This supply category does not track expiry dates.')
      }
      if (line.expiresOn && line.expiresOn < input.receivedOn) {
        throw new InventoryRouteError('A batch expiry date cannot be before its received date.')
      }
    }

    const code = await client.query<{ deliveryCode: string }>(
      `SELECT 'DEL-' || lpad(nextval('inventory_delivery_code_seq')::text, 4, '0') AS "deliveryCode"`,
    )
    const deliveryId = randomUUID()
    const inserted = await client.query(
      `INSERT INTO inventory_deliveries (
         id, delivery_code, reference_number, received_on, source, source_other_detail,
         supplier_name, received_by, checked_by, notes, created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id, delivery_code AS "deliveryCode"`,
      [
        deliveryId,
        code.rows[0]?.deliveryCode,
        input.referenceNumber,
        input.receivedOn,
        input.source,
        input.sourceOtherDetail,
        input.supplierName,
        input.receivedBy,
        input.checkedBy,
        input.notes,
        request.auth?.accountId,
      ],
    )

    for (const [index, line] of input.lines.entries()) {
      const batchId = randomUUID()
      await client.query(
        `INSERT INTO inventory_batches (id, delivery_id, item_id, batch_number, expires_on)
         VALUES ($1, $2, $3, $4, $5)`,
        [batchId, deliveryId, line.itemId, line.batchNumber, line.expiresOn],
      )
      await client.query(
        `INSERT INTO inventory_movements
           (id, batch_id, movement_type, quantity_delta, source_type, source_id, note, created_by)
         VALUES ($1, $2, 'stock_in', $3, 'delivery', $4, $5, $6)`,
        [
          randomUUID(),
          batchId,
          line.quantity,
          deliveryId,
          `Delivery ${code.rows[0]?.deliveryCode}; line ${index + 1}`,
          request.auth?.accountId,
        ],
      )
    }

    return inserted.rows[0]
  })
  response.status(201).json({ delivery })
})

inventoryRouter.get('/consumptions', requireRoles('admin', 'finance'), async (request, response) => {
  const department = z
    .enum(['kitchen', 'nursing_station', 'housekeeping', 'laundry', 'maintenance', 'other'])
    .safeParse(request.query.department)
  if (request.query.department !== undefined && !department.success) {
    response.status(400).json({ error: 'The department filter is invalid.' })
    return
  }

  const values: string[] = []
  const where = department.success && request.query.department
    ? `WHERE c.department = $${values.push(department.data)}`
    : ''
  const result = await getDatabasePool().query(
    `SELECT c.id, c.consumption_code AS "consumptionCode",
            c.paper_form_number AS "paperFormNumber", c.issued_on AS "issuedOn",
            c.department, c.department_other_detail AS "departmentOtherDetail",
            c.purpose, requested.full_name AS "requestedBy",
            encoded.full_name AS "encodedBy", c.created_at AS "createdAt",
            count(l.id)::int AS "lineCount"
     FROM inventory_consumptions AS c
     JOIN staff_accounts AS requested ON requested.id = c.requested_by
     JOIN staff_accounts AS encoded ON encoded.id = c.encoded_by
     LEFT JOIN inventory_consumption_lines AS l ON l.consumption_id = c.id
     ${where}
     GROUP BY c.id, requested.full_name, encoded.full_name
     ORDER BY c.issued_on DESC, c.created_at DESC
     LIMIT 200`,
    values,
  )
  response.json({ consumptions: result.rows })
})

inventoryRouter.post('/consumptions', requireRoles('admin', 'finance'), async (request, response) => {
  const parsed = consumptionSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({ error: parsed.error.issues[0]?.message ?? 'The consumption form is invalid.' })
    return
  }
  const input = parsed.data
  const consumption = await withTransaction(async (client) => {
    const dateCheck = await client.query<{ valid: boolean }>(
      `SELECT $1::date <= ${businessTodaySql} AS valid`,
      [input.issuedOn],
    )
    if (!dateCheck.rows[0]?.valid) {
      throw new InventoryRouteError('The issue date cannot be in the future.')
    }
    await requireActiveStaff(client, input.requestedBy)

    const sortedLines = [...input.lines].sort((left, right) => left.itemId.localeCompare(right.itemId))
    for (const line of sortedLines) {
      const item = await client.query(
        `SELECT id FROM inventory_items
         WHERE id = $1 AND status = 'active'
         FOR UPDATE`,
        [line.itemId],
      )
      if (!item.rowCount) throw new InventoryRouteError('A selected supply item is inactive or unavailable.')
    }

    const code = await client.query<{ consumptionCode: string }>(
      `SELECT 'CN-' || lpad(nextval('inventory_consumption_code_seq')::text, 4, '0') AS "consumptionCode"`,
    )
    const consumptionId = randomUUID()
    const inserted = await client.query(
      `INSERT INTO inventory_consumptions (
         id, consumption_code, paper_form_number, issued_on, department,
         department_other_detail, requested_by, purpose, encoded_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, consumption_code AS "consumptionCode", paper_form_number AS "paperFormNumber"`,
      [
        consumptionId,
        code.rows[0]?.consumptionCode,
        input.paperFormNumber,
        input.issuedOn,
        input.department,
        input.departmentOtherDetail,
        input.requestedBy,
        input.purpose,
        request.auth?.accountId,
      ],
    )

    for (const line of sortedLines) {
      const batches = await client.query<{
        id: string
        balance: string
      }>(
        `SELECT b.id, balance.quantity::text AS balance
         FROM inventory_batches AS b
         CROSS JOIN LATERAL (
           SELECT COALESCE(sum(m.quantity_delta), 0)::numeric AS quantity
           FROM inventory_movements AS m
           WHERE m.batch_id = b.id
         ) AS balance
         WHERE b.item_id = $1
           AND (b.expires_on IS NULL OR b.expires_on >= $2::date)
           AND balance.quantity > 0
         ORDER BY b.expires_on ASC NULLS LAST, b.created_at
         FOR UPDATE OF b`,
        [line.itemId, input.issuedOn],
      )
      const requestedMilli = milliUnits(line.quantity)
      const availableMilli = batches.rows.reduce(
        (total, batch) => total + milliUnits(batch.balance),
        0,
      )
      if (availableMilli < requestedMilli) {
        throw new InventoryRouteError(
          'There is not enough unexpired stock to encode this consumption.',
          409,
        )
      }

      const lineId = randomUUID()
      await client.query(
        `INSERT INTO inventory_consumption_lines (id, consumption_id, item_id, quantity)
         VALUES ($1, $2, $3, $4)`,
        [lineId, consumptionId, line.itemId, line.quantity],
      )

      let remainingMilli = requestedMilli
      for (const batch of batches.rows) {
        if (remainingMilli <= 0) break
        const batchMilli = milliUnits(batch.balance)
        const allocatedMilli = Math.min(remainingMilli, batchMilli)
        await client.query(
          `INSERT INTO inventory_movements
             (id, batch_id, movement_type, quantity_delta, source_type, source_id, note, created_by)
           VALUES ($1, $2, 'consumption', $3, 'consumption_line', $4, $5, $6)`,
          [
            randomUUID(),
            batch.id,
            -fromMilliUnits(allocatedMilli),
            lineId,
            `Supply request ${code.rows[0]?.consumptionCode}`,
            request.auth?.accountId,
          ],
        )
        remainingMilli -= allocatedMilli
      }
    }

    return inserted.rows[0]
  })
  response.status(201).json({ consumption })
})

inventoryRouter.get('/expiry', requireRoles('admin', 'finance'), async (request, response) => {
  const parsed = z
    .object({
      view: z.enum(['needs_attention', 'expired', 'expiring_soon', 'valid', 'all']).optional(),
    })
    .safeParse(request.query)
  if (!parsed.success) {
    response.status(400).json({ error: 'The expiry filter is invalid.' })
    return
  }
  const view = parsed.data.view ?? 'needs_attention'
  const conditions = [
    'c.tracks_expiry',
    'balance.quantity > 0',
  ]
  if (view === 'expired') conditions.push(`b.expires_on < ${businessTodaySql}`)
  if (view === 'expiring_soon') {
    conditions.push(`b.expires_on >= ${businessTodaySql} AND b.expires_on <= ${businessTodaySql} + c.expiry_alert_days`)
  }
  if (view === 'valid') {
    conditions.push(`b.expires_on > ${businessTodaySql} + c.expiry_alert_days`)
  }
  if (view === 'needs_attention') {
    conditions.push(
      `(b.expires_on < ${businessTodaySql} OR b.expires_on <= ${businessTodaySql} + c.expiry_alert_days)`,
    )
  }
  const batches = await getDatabasePool().query(
    `SELECT b.id AS "batchId", i.id AS "itemId", i.item_code AS "itemCode",
            i.name AS "itemName", c.display_name AS category, u.symbol AS "unitSymbol",
            b.batch_number AS "batchNumber", b.expires_on AS "expiresOn",
            b.created_at AS "receivedAt", balance.quantity AS "onHand",
            c.expiry_alert_days AS "expiryAlertDays",
            CASE WHEN b.expires_on < ${businessTodaySql} THEN 'expired'
                 WHEN b.expires_on <= ${businessTodaySql} + c.expiry_alert_days THEN 'expiring_soon'
                 ELSE 'valid' END AS status,
            checks.checked_at AS "lastCheckedAt", checks.condition AS "lastCondition",
            checks.checked_by_name AS "lastCheckedBy"
     FROM inventory_batches AS b
     JOIN inventory_items AS i ON i.id = b.item_id AND i.status = 'active'
     JOIN inventory_supply_categories AS c ON c.category_key = i.category_key
     JOIN inventory_units AS u ON u.unit_key = i.unit_key
     CROSS JOIN LATERAL (
       SELECT COALESCE(sum(m.quantity_delta), 0)::numeric AS quantity
       FROM inventory_movements AS m WHERE m.batch_id = b.id
     ) AS balance
     LEFT JOIN LATERAL (
       SELECT g.created_at AS checked_at, g.condition,
              staff.full_name AS checked_by_name
       FROM inventory_goods_checks AS g
       JOIN staff_accounts AS staff ON staff.id = g.checked_by
       WHERE g.batch_id = b.id
       ORDER BY g.created_at DESC
       LIMIT 1
     ) AS checks ON true
     WHERE ${conditions.join(' AND ')}
     ORDER BY b.expires_on, i.name
     LIMIT 500`,
  )
  const log = await getDatabasePool().query(
    `SELECT g.id, g.created_at AS "checkedAt", i.name AS "itemName",
            b.batch_number AS "batchNumber", b.expires_on AS "expiresOn",
            g.condition, g.physical_count AS "physicalCount", u.symbol AS "unitSymbol",
            g.action, checked.full_name AS "checkedBy", encoded.full_name AS "encodedBy",
            g.remarks
     FROM inventory_goods_checks AS g
     JOIN inventory_batches AS b ON b.id = g.batch_id
     JOIN inventory_items AS i ON i.id = b.item_id
     JOIN inventory_units AS u ON u.unit_key = i.unit_key
     JOIN staff_accounts AS checked ON checked.id = g.checked_by
     JOIN staff_accounts AS encoded ON encoded.id = g.encoded_by
     ORDER BY g.created_at DESC
     LIMIT 50`,
  )
  response.json({ batches: batches.rows, checks: log.rows })
})

inventoryRouter.post('/goods-checks', requireRoles('admin', 'finance'), async (request, response) => {
  const parsed = goodsCheckSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({ error: parsed.error.issues[0]?.message ?? 'The goods check is invalid.' })
    return
  }
  const input = parsed.data
  const check = await withTransaction(async (client) => {
    await requireActiveStaff(client, input.checkedBy)
    const batchItem = await client.query<{ item_id: string }>(
      `SELECT b.item_id
       FROM inventory_batches AS b
       JOIN inventory_items AS i ON i.id = b.item_id AND i.status = 'active'
       WHERE b.id = $1`,
      [input.batchId],
    )
    const itemId = batchItem.rows[0]?.item_id
    if (!itemId) throw new InventoryRouteError('The supply batch is inactive or unavailable.', 404)

    const itemLock = await client.query(
      'SELECT id FROM inventory_items WHERE id = $1 AND status = \'active\' FOR UPDATE',
      [itemId],
    )
    if (!itemLock.rowCount) throw new InventoryRouteError('The supply item is unavailable.', 404)

    const batch = await client.query<{ id: string; item_id: string; balance: string }>(
      `SELECT b.id, b.item_id, balance.quantity::text AS balance
       FROM inventory_batches AS b
       JOIN inventory_items AS i ON i.id = b.item_id AND i.status = 'active'
       CROSS JOIN LATERAL (
         SELECT COALESCE(sum(m.quantity_delta), 0)::numeric AS quantity
         FROM inventory_movements AS m WHERE m.batch_id = b.id
       ) AS balance
       WHERE b.id = $1
       FOR UPDATE OF b`,
      [input.batchId],
    )
    const batchRow = batch.rows[0]
    if (!batchRow) throw new InventoryRouteError('The supply batch is inactive or unavailable.', 404)
    if (milliUnits(batchRow.balance) <= 0) {
      throw new InventoryRouteError('A goods check can only be recorded for a batch with stock.', 409)
    }

    const checkId = randomUUID()
    const inserted = await client.query(
      `INSERT INTO inventory_goods_checks
         (id, batch_id, checked_by, condition, physical_count, action, remarks, encoded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, condition, physical_count AS "physicalCount", action`,
      [
        checkId,
        input.batchId,
        input.checkedBy,
        input.condition,
        input.physicalCount,
        input.action,
        input.remarks,
        request.auth?.accountId,
      ],
    )

    const systemCountMilli = milliUnits(batchRow.balance)
    const physicalCountMilli = milliUnits(input.physicalCount)
    const adjustmentMilli = physicalCountMilli - systemCountMilli
    if (adjustmentMilli !== 0) {
      await client.query(
        `INSERT INTO inventory_movements
           (id, batch_id, movement_type, quantity_delta, source_type, source_id, note, created_by)
         VALUES ($1, $2, 'adjustment', $3, 'goods_check', $4, $5, $6)`,
        [
          randomUUID(),
          input.batchId,
          fromMilliUnits(adjustmentMilli),
          checkId,
          'Physical count reconciliation.',
          request.auth?.accountId,
        ],
      )
    }
    if (input.action === 'dispose' && physicalCountMilli > 0) {
      await client.query(
        `INSERT INTO inventory_movements
           (id, batch_id, movement_type, quantity_delta, source_type, source_id, note, created_by)
         VALUES ($1, $2, 'disposal', $3, 'goods_check', $4, $5, $6)`,
        [
          randomUUID(),
          input.batchId,
          -fromMilliUnits(physicalCountMilli),
          checkId,
          `Disposed after a ${input.condition.replaceAll('_', ' ')} goods check.`,
          request.auth?.accountId,
        ],
      )
    }
    return inserted.rows[0]
  })
  response.status(201).json({ check })
})

const inventoryErrorHandler: ErrorRequestHandler = (error, _request, response, next) => {
  if (error instanceof InventoryRouteError) {
    response.status(error.statusCode).json({ error: error.message })
    return
  }
  if (error instanceof Error && 'code' in error && error.code === '23505') {
    response.status(409).json({ error: 'A record with the same unique value already exists.' })
    return
  }
  next(error)
}

inventoryRouter.use(inventoryErrorHandler)

export default inventoryRouter
