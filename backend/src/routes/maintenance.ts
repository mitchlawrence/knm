import { randomUUID } from 'node:crypto'
import {
  Router,
  type ErrorRequestHandler,
  type NextFunction,
  type Request,
  type Response,
} from 'express'
import rateLimit from 'express-rate-limit'
import type { PoolClient, QueryResultRow } from 'pg'
import { z } from 'zod'
import { requireAccessToken } from '../auth/require-access-token.js'
import { getDatabasePool } from '../db/pool.js'

interface GeneratedTaskRow extends QueryResultRow {
  id: string
  created_by: string
}

interface TaskRow extends QueryResultRow {
  id: string
  assigned_to: string | null
  created_by: string
  status: string
  asset_id: string | null
}

interface AssetStatusRow extends QueryResultRow {
  id: string
  status: string
}

class MaintenanceRouteError extends Error {
  readonly statusCode: number

  constructor(
    message: string,
    statusCode = 400,
  ) {
    super(message)
    this.statusCode = statusCode
  }
}

const maintenanceRouter = Router()
const businessTodaySql = "(now() AT TIME ZONE 'Asia/Manila')::date"
const maintenanceRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})

const taskTypes = [
  'bedding_change',
  'room_cleaning',
  'disinfection',
  'equipment_check',
  'equipment_repair',
  'plumbing',
  'electrical',
  'safety_check',
  'other',
] as const

const scheduleInputSchema = z
  .object({
    title: z.string().trim().min(2).max(160),
    taskType: z.enum(taskTypes),
    taskTypeOtherDetail: z.string().trim().min(2).max(100).nullable(),
    appliesTo: z.enum(['all_rooms', 'room', 'asset', 'facility']),
    roomId: z.uuid().nullable(),
    assetId: z.uuid().nullable(),
    recurrence: z.enum(['weekly', 'monthly', 'every_n_days']),
    weekday: z.number().int().min(0).max(6).nullable(),
    dayOfMonth: z.number().int().min(1).max(31).nullable(),
    intervalDays: z.number().int().min(1).max(365).nullable(),
    startsOn: z.iso.date(),
    endsOn: z.iso.date().nullable(),
    assignedTo: z.uuid().nullable(),
    instructions: z.string().trim().max(2000),
    active: z.boolean(),
  })
  .strict()
  .refine(
    (input) =>
      (input.appliesTo === 'all_rooms' && input.roomId === null && input.assetId === null) ||
      (input.appliesTo === 'room' && input.roomId !== null && input.assetId === null) ||
      (input.appliesTo === 'asset' && input.roomId === null && input.assetId !== null) ||
      (input.appliesTo === 'facility' && input.roomId === null && input.assetId === null),
    { path: ['appliesTo'], message: 'Choose a matching room or asset target.' },
  )
  .refine(
    (input) =>
      (input.recurrence === 'weekly' &&
        input.weekday !== null &&
        input.dayOfMonth === null &&
        input.intervalDays === null) ||
      (input.recurrence === 'monthly' &&
        input.dayOfMonth !== null &&
        input.weekday === null &&
        input.intervalDays === null) ||
      (input.recurrence === 'every_n_days' &&
        input.intervalDays !== null &&
        input.weekday === null &&
        input.dayOfMonth === null),
    { path: ['recurrence'], message: 'Provide only the repeat interval selected.' },
  )
  .refine(
    (input) =>
      (input.taskType === 'other' &&
        input.taskTypeOtherDetail !== null &&
        input.taskTypeOtherDetail.length >= 2) ||
      (input.taskType !== 'other' && input.taskTypeOtherDetail === null),
    { path: ['taskTypeOtherDetail'], message: 'Describe the task when Other is selected.' },
  )
  .refine(
    (input) => input.endsOn === null || input.endsOn >= input.startsOn,
    { path: ['endsOn'], message: 'The end date must be on or after the start date.' },
  )

const taskReportSchema = z
  .object({
    origin: z.enum(['issue_report', 'one_time']),
    title: z.string().trim().min(2).max(160),
    taskType: z.enum(taskTypes),
    taskTypeOtherDetail: z.string().trim().min(2).max(100).nullable(),
    roomId: z.uuid().nullable(),
    assetId: z.uuid().nullable(),
    priority: z.enum(['low', 'medium', 'high', 'urgent']),
    dueOn: z.iso.date(),
    assignedTo: z.uuid().nullable(),
    details: z.string().trim().min(2).max(4000),
  })
  .strict()
  .refine(
    (input) =>
      (input.taskType === 'other' &&
        input.taskTypeOtherDetail !== null &&
        input.taskTypeOtherDetail.length >= 2) ||
      (input.taskType !== 'other' && input.taskTypeOtherDetail === null),
    { path: ['taskTypeOtherDetail'], message: 'Describe the task when Other is selected.' },
  )

const taskStatusSchema = z
  .object({
    status: z.enum(['in_progress', 'completed', 'cancelled']),
    note: z.string().trim().min(2).max(2000).nullable(),
  })
  .strict()
  .refine(
    (input) => input.status !== 'completed' || Boolean(input.note && input.note.length >= 2),
    { path: ['note'], message: 'Add a completion note before completing this task.' },
  )
  .refine(
    (input) => input.status !== 'cancelled' || Boolean(input.note && input.note.length >= 2),
    { path: ['note'], message: 'Explain why this task is being cancelled.' },
  )

function requireRoles(..._roles: string[]) {
  return (request: Request, response: Response, next: NextFunction) => {
    if (!request.auth) {
      response.status(401).json({ error: 'Authentication is required.' })
      return
    }

    next()
  }
}

async function hasMaintenanceManagerPermission(request: Request) {
  const roleKey = request.auth?.roleKey
  if (!roleKey) return false
  if (roleKey === 'admin') return true

  const result = await getDatabasePool().query<{ allowed: boolean }>(
    `SELECT allowed
     FROM staff_role_permissions
     WHERE role_key = $1 AND permission_key = 'maintenance.manage'`,
    [roleKey],
  )

  return result.rows[0]?.allowed === true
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
        console.error('Maintenance transaction rollback failed.', rollbackError)
      }

      throw error
    }
  } finally {
    client.release()
  }
}

async function generateScheduledTasks(client: PoolClient) {
  const result = await client.query<GeneratedTaskRow>(`
    WITH active_schedules AS (
      SELECT *
      FROM maintenance_schedules
      WHERE active
        AND starts_on <= ${businessTodaySql} + 13
        AND (ends_on IS NULL OR ends_on >= ${businessTodaySql})
    ),
    due_dates AS (
      SELECT s.*, candidate.due_on
      FROM active_schedules AS s
      CROSS JOIN LATERAL generate_series(
        GREATEST(s.starts_on, ${businessTodaySql})::timestamp,
        LEAST(COALESCE(s.ends_on, ${businessTodaySql} + 13), ${businessTodaySql} + 13)::timestamp,
        interval '1 day'
      ) AS candidate(due_on)
      WHERE
        (s.recurrence = 'weekly' AND EXTRACT(DOW FROM candidate.due_on) = s.weekday)
        OR (s.recurrence = 'monthly' AND EXTRACT(DAY FROM candidate.due_on) = s.day_of_month)
        OR (
          s.recurrence = 'every_n_days'
          AND MOD(candidate.due_on::date - s.starts_on, s.interval_days) = 0
        )
    ),
    targets AS (
      SELECT d.*, r.id AS target_room_id, NULL::uuid AS target_asset_id
      FROM due_dates AS d
      JOIN rooms AS r ON r.active
      WHERE d.applies_to = 'all_rooms'
      UNION ALL
      SELECT d.*, d.room_id, NULL::uuid
      FROM due_dates AS d
      JOIN rooms AS r ON r.id = d.room_id AND r.active
      WHERE d.applies_to = 'room'
      UNION ALL
      SELECT d.*, NULL::uuid, a.id
      FROM due_dates AS d
      JOIN assets AS a ON a.id = d.asset_id AND a.status <> 'disposed'
      WHERE d.applies_to = 'asset'
      UNION ALL
      SELECT d.*, NULL::uuid, NULL::uuid
      FROM due_dates AS d
      WHERE d.applies_to = 'facility'
    ),
    inserted AS (
      INSERT INTO maintenance_tasks (
        id, task_code, title, task_type, task_type_other_detail, origin, schedule_id,
        room_id, asset_id, due_on, assigned_to, details, created_by
      )
      SELECT
        gen_random_uuid(),
        'MT-' || lpad(nextval('maintenance_task_code_seq')::text, 4, '0'),
        title,
        task_type,
        task_type_other_detail,
        'scheduled',
        id,
        target_room_id,
        target_asset_id,
        due_on::date,
        assigned_to,
        COALESCE(NULLIF(instructions, ''), title),
        created_by
      FROM targets
      ON CONFLICT DO NOTHING
      RETURNING id, created_by
    )
    INSERT INTO maintenance_task_history (id, task_id, event_type, new_status, changed_by)
    SELECT gen_random_uuid(), id, 'created', 'open', created_by
    FROM inserted
    RETURNING task_id AS id, changed_by AS created_by
  `)

  return result.rowCount ?? 0
}

maintenanceRouter.use(maintenanceRateLimit, requireAccessToken)

maintenanceRouter.get('/reference', async (_request, response) => {
  const [rooms, assets, staff] = await Promise.all([
    getDatabasePool().query(
      `SELECT id, room_code AS "roomCode", location
       FROM rooms WHERE active ORDER BY room_code`,
    ),
    getDatabasePool().query(
      `SELECT id, asset_tag AS "assetTag", name, status
       FROM assets WHERE status <> 'disposed' ORDER BY name`,
    ),
    getDatabasePool().query(
      `SELECT id, full_name AS "fullName", role_key AS "roleKey"
       FROM staff_accounts WHERE status = 'active' ORDER BY full_name`,
    ),
  ])

  response.json({
    rooms: rooms.rows,
    assets: assets.rows,
    staff: staff.rows,
  })
})

maintenanceRouter.get('/overview', async (request, response) => {
  const pool = getDatabasePool()
  const isManager = await hasMaintenanceManagerPermission(request)

  await withTransaction((client) => generateScheduledTasks(client))

  const visibilitySql = isManager
    ? ''
    : 'AND (t.assigned_to = $1 OR t.created_by = $1)'
  const parameters = isManager ? [] : [request.auth?.accountId]
  const summary = await pool.query(
    `SELECT
       count(*) FILTER (WHERE t.due_on = ${businessTodaySql} AND t.status IN ('open', 'in_progress'))::int AS "dueToday",
       count(*) FILTER (WHERE t.due_on < ${businessTodaySql} AND t.status IN ('open', 'in_progress'))::int AS overdue,
       count(*) FILTER (WHERE t.origin = 'issue_report' AND t.status IN ('open', 'in_progress'))::int AS "openIssues",
       count(*) FILTER (
         WHERE t.status = 'completed'
           AND t.completed_at >= (
             date_trunc('week', now() AT TIME ZONE 'Asia/Manila') AT TIME ZONE 'Asia/Manila'
           )
       )::int AS "completedThisWeek",
       count(*) FILTER (
         WHERE t.due_on BETWEEN ${businessTodaySql} AND ${businessTodaySql} + 6
           AND t.status IN ('open', 'in_progress')
           AND t.origin = 'scheduled'
       )::int AS "scheduledThisWeek"
     FROM maintenance_tasks AS t
     WHERE true ${visibilitySql}`,
    parameters,
  )
  const [week, overdue, issues] = await Promise.all([
    pool.query(
      `SELECT t.id, t.task_code AS "taskCode", t.title, t.task_type AS "taskType",
              t.due_on AS "dueOn", t.status, t.assigned_to AS "assignedTo", r.room_code AS "roomCode",
              a.asset_tag AS "assetTag", a.name AS "assetName"
       FROM maintenance_tasks AS t
       LEFT JOIN rooms AS r ON r.id = t.room_id
       LEFT JOIN assets AS a ON a.id = t.asset_id
       WHERE t.due_on BETWEEN ${businessTodaySql} AND ${businessTodaySql} + 6
         AND t.status IN ('open', 'in_progress') ${visibilitySql}
       ORDER BY t.due_on, t.priority DESC, t.task_code
       LIMIT 60`,
      parameters,
    ),
    pool.query(
      `SELECT t.id, t.task_code AS "taskCode", t.title, t.task_type AS "taskType",
              t.due_on AS "dueOn", t.status, t.assigned_to AS "assignedTo",
              s.full_name AS "assignedName", r.room_code AS "roomCode",
              a.asset_tag AS "assetTag", a.name AS "assetName"
       FROM maintenance_tasks AS t
       LEFT JOIN staff_accounts AS s ON s.id = t.assigned_to
       LEFT JOIN rooms AS r ON r.id = t.room_id
       LEFT JOIN assets AS a ON a.id = t.asset_id
       WHERE t.due_on < ${businessTodaySql} AND t.status IN ('open', 'in_progress') ${visibilitySql}
       ORDER BY t.due_on, t.priority DESC
       LIMIT 10`,
      parameters,
    ),
    pool.query(
      `SELECT t.id, t.task_code AS "taskCode", t.title, t.priority, t.status,
              t.assigned_to AS "assignedTo", t.due_on AS "dueOn",
              t.details, t.created_at AS "createdAt", s.full_name AS "assignedName",
              r.room_code AS "roomCode", a.asset_tag AS "assetTag", a.name AS "assetName"
       FROM maintenance_tasks AS t
       LEFT JOIN staff_accounts AS s ON s.id = t.assigned_to
       LEFT JOIN rooms AS r ON r.id = t.room_id
       LEFT JOIN assets AS a ON a.id = t.asset_id
       WHERE t.origin = 'issue_report' AND t.status IN ('open', 'in_progress') ${visibilitySql}
       ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                t.created_at DESC
       LIMIT 10`,
      parameters,
    ),
  ])

  response.json({
    summary: summary.rows[0],
    week: week.rows,
    overdue: overdue.rows,
    issues: issues.rows,
  })
})

maintenanceRouter.get('/tasks', async (request, response) => {
  const isManager = await hasMaintenanceManagerPermission(request)
  await withTransaction((client) => generateScheduledTasks(client))

  const query = z
    .object({
      view: z.enum(['open', 'assigned', 'today', 'overdue', 'completed', 'all']).optional(),
      origin: z.enum(['scheduled', 'issue_report', 'one_time']).optional(),
      search: z.string().trim().max(100).optional(),
    })
    .safeParse(request.query)

  if (!query.success) {
    response.status(400).json({ error: 'The task filters are invalid.' })
    return
  }

  const clauses = ['true']
  const values: Array<string | undefined> = []
  const addFilter = (sql: string, value: string) => {
    values.push(value)
    clauses.push(sql.replace('?', `$${values.length}`))
  }

  if (!isManager) {
    addFilter('(t.assigned_to = ? OR t.created_by = ?)', request.auth?.accountId ?? '')
    values.push(request.auth?.accountId)
    clauses[clauses.length - 1] = `(t.assigned_to = $${values.length - 1} OR t.created_by = $${values.length})`
  }

  const view = query.data.view ?? 'open'
  if (view === 'open') clauses.push("t.status IN ('open', 'in_progress')")
  if (view === 'assigned') addFilter('t.assigned_to = ?', request.auth?.accountId ?? '')
  if (view === 'today') clauses.push(`t.due_on = ${businessTodaySql} AND t.status IN ('open', 'in_progress')`)
  if (view === 'overdue') clauses.push(`t.due_on < ${businessTodaySql} AND t.status IN ('open', 'in_progress')`)
  if (view === 'completed') clauses.push("t.status = 'completed'")
  if (query.data.origin) addFilter('t.origin = ?', query.data.origin)
  if (query.data.search) {
    values.push(`%${query.data.search}%`)
    const index = values.length
    clauses.push(`(t.task_code ILIKE $${index} OR t.title ILIKE $${index} OR r.room_code ILIKE $${index} OR a.name ILIKE $${index})`)
  }

  const result = await getDatabasePool().query(
    `SELECT t.id, t.task_code AS "taskCode", t.title, t.task_type AS "taskType",
            t.task_type_other_detail AS "taskTypeOtherDetail", t.origin, t.priority,
            t.due_on AS "dueOn", t.status, t.details, t.assigned_to AS "assignedTo",
            s.full_name AS "assignedName", t.created_by AS "createdBy",
            t.room_id AS "roomId", r.room_code AS "roomCode",
            t.asset_id AS "assetId", a.asset_tag AS "assetTag", a.name AS "assetName",
            t.completion_note AS "completionNote", t.completed_at AS "completedAt",
            t.created_at AS "createdAt"
     FROM maintenance_tasks AS t
     LEFT JOIN staff_accounts AS s ON s.id = t.assigned_to
     LEFT JOIN rooms AS r ON r.id = t.room_id
     LEFT JOIN assets AS a ON a.id = t.asset_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY CASE WHEN t.status IN ('open', 'in_progress') AND t.due_on < ${businessTodaySql} THEN 0 ELSE 1 END,
              t.due_on, CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
              t.created_at DESC
     LIMIT 250`,
    values,
  )

  response.json({ tasks: result.rows })
})

maintenanceRouter.get('/schedules', requireRoles('admin', 'maintenance'), async (_request, response) => {
  await withTransaction((client) => generateScheduledTasks(client))
  const result = await getDatabasePool().query(
    `SELECT s.id, s.schedule_code AS "scheduleCode", s.title, s.task_type AS "taskType",
            s.task_type_other_detail AS "taskTypeOtherDetail", s.applies_to AS "appliesTo",
            s.room_id AS "roomId", r.room_code AS "roomCode", s.asset_id AS "assetId",
            a.asset_tag AS "assetTag", a.name AS "assetName", s.recurrence, s.weekday,
            s.day_of_month AS "dayOfMonth", s.interval_days AS "intervalDays",
            s.starts_on AS "startsOn", s.ends_on AS "endsOn",
            s.assigned_to AS "assignedTo", staff.full_name AS "assignedName",
            s.instructions, s.active,
            (SELECT min(t.due_on) FROM maintenance_tasks AS t
             WHERE t.schedule_id = s.id AND t.status IN ('open', 'in_progress')
               AND t.due_on >= ${businessTodaySql}) AS "nextDue"
     FROM maintenance_schedules AS s
     LEFT JOIN rooms AS r ON r.id = s.room_id
     LEFT JOIN assets AS a ON a.id = s.asset_id
     LEFT JOIN staff_accounts AS staff ON staff.id = s.assigned_to
     ORDER BY s.active DESC, s.schedule_code`,
  )

  response.json({ schedules: result.rows })
})

maintenanceRouter.post('/schedules', requireRoles('admin', 'maintenance'), async (request, response) => {
  const parsed = scheduleInputSchema.safeParse(request.body)

  if (!parsed.success) {
    response.status(400).json({ error: parsed.error.issues[0]?.message ?? 'The schedule is invalid.' })
    return
  }

  const input = parsed.data
  const schedule = await withTransaction(async (client) => {
    if (input.roomId) {
      const room = await client.query('SELECT id FROM rooms WHERE id = $1 AND active', [input.roomId])
      if (!room.rowCount) throw new MaintenanceRouteError('The selected room is not active.')
    }

    if (input.assetId) {
      const asset = await client.query(
        "SELECT id FROM assets WHERE id = $1 AND status <> 'disposed'",
        [input.assetId],
      )
      if (!asset.rowCount) throw new MaintenanceRouteError('The selected asset is unavailable.')
    }

    if (input.assignedTo) {
      const assignee = await client.query(
        `SELECT id FROM staff_accounts
         WHERE id = $1 AND status = 'active'
           AND role_key IN ('maintenance', 'caregiver')`,
        [input.assignedTo],
      )
      if (!assignee.rowCount) throw new MaintenanceRouteError('Choose an active maintenance worker or caregiver.')
    }

    const code = await client.query<{ code: string }>(
      `SELECT 'SCH-' || lpad(nextval('maintenance_schedule_code_seq')::text, 3, '0') AS code`,
    )
    const id = randomUUID()
    const created = await client.query(
      `INSERT INTO maintenance_schedules (
         id, schedule_code, title, task_type, task_type_other_detail, applies_to,
         room_id, asset_id, recurrence, weekday, day_of_month, interval_days,
         starts_on, ends_on, assigned_to, instructions, active, created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
       RETURNING id, schedule_code AS "scheduleCode", title`,
      [
        id,
        code.rows[0]?.code,
        input.title,
        input.taskType,
        input.taskTypeOtherDetail,
        input.appliesTo,
        input.roomId,
        input.assetId,
        input.recurrence,
        input.weekday,
        input.dayOfMonth,
        input.intervalDays,
        input.startsOn,
        input.endsOn,
        input.assignedTo,
        input.instructions,
        input.active,
        request.auth?.accountId,
      ],
    )

    await generateScheduledTasks(client)
    return created.rows[0]
  })

  response.status(201).json({ schedule })
})

maintenanceRouter.patch('/schedules/:scheduleId', requireRoles('admin', 'maintenance'), async (request, response) => {
  const scheduleId = routeParam(request.params.scheduleId)
  if (!scheduleId || !validId(scheduleId)) {
    response.status(400).json({ error: 'The schedule identifier is invalid.' })
    return
  }

  const parsed = scheduleInputSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({ error: parsed.error.issues[0]?.message ?? 'The schedule is invalid.' })
    return
  }

  const input = parsed.data
  await withTransaction(async (client) => {
    const current = await client.query(
      'SELECT id FROM maintenance_schedules WHERE id = $1 FOR UPDATE',
      [scheduleId],
    )
    if (!current.rowCount) throw new MaintenanceRouteError('The schedule could not be found.', 404)

    if (input.roomId) {
      const room = await client.query('SELECT id FROM rooms WHERE id = $1 AND active', [input.roomId])
      if (!room.rowCount) throw new MaintenanceRouteError('The selected room is not active.')
    }
    if (input.assetId) {
      const asset = await client.query(
        "SELECT id FROM assets WHERE id = $1 AND status <> 'disposed'",
        [input.assetId],
      )
      if (!asset.rowCount) throw new MaintenanceRouteError('The selected asset is unavailable.')
    }
    if (input.assignedTo) {
      const assignee = await client.query(
        `SELECT id FROM staff_accounts
         WHERE id = $1 AND status = 'active'
           AND role_key IN ('maintenance', 'caregiver')`,
        [input.assignedTo],
      )
      if (!assignee.rowCount) throw new MaintenanceRouteError('Choose an active maintenance worker or caregiver.')
    }

    await client.query(
      `UPDATE maintenance_schedules
       SET title = $2, task_type = $3, task_type_other_detail = $4, applies_to = $5,
           room_id = $6, asset_id = $7, recurrence = $8, weekday = $9,
           day_of_month = $10, interval_days = $11, starts_on = $12, ends_on = $13,
           assigned_to = $14, instructions = $15, active = $16, updated_at = now()
       WHERE id = $1`,
      [
        scheduleId,
        input.title,
        input.taskType,
        input.taskTypeOtherDetail,
        input.appliesTo,
        input.roomId,
        input.assetId,
        input.recurrence,
        input.weekday,
        input.dayOfMonth,
        input.intervalDays,
        input.startsOn,
        input.endsOn,
        input.assignedTo,
        input.instructions,
        input.active,
      ],
    )

    await generateScheduledTasks(client)
  })

  response.json({ message: 'The recurring schedule was updated.' })
})

maintenanceRouter.post('/reports', async (request, response) => {
  const parsed = taskReportSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({ error: parsed.error.issues[0]?.message ?? 'The maintenance report is invalid.' })
    return
  }

  const input = parsed.data
  const task = await withTransaction(async (client) => {
    if (input.roomId) {
      const room = await client.query('SELECT id FROM rooms WHERE id = $1 AND active', [input.roomId])
      if (!room.rowCount) throw new MaintenanceRouteError('The selected room is not active.')
    }

    if (input.assetId) {
      const asset = await client.query<AssetStatusRow>(
        "SELECT id, status FROM assets WHERE id = $1 AND status <> 'disposed' FOR UPDATE",
        [input.assetId],
      )
      if (!asset.rowCount) throw new MaintenanceRouteError('The selected asset is unavailable.')
    }

    if (input.assignedTo) {
      const assignee = await client.query(
        `SELECT id FROM staff_accounts
         WHERE id = $1 AND status = 'active'
           AND role_key IN ('maintenance', 'caregiver')`,
        [input.assignedTo],
      )
      if (!assignee.rowCount) throw new MaintenanceRouteError('Choose an active maintenance worker or caregiver.')
    }

    const code = await client.query<{ code: string }>(
      `SELECT 'MT-' || lpad(nextval('maintenance_task_code_seq')::text, 3, '0') AS code`,
    )
    const id = randomUUID()
    const inserted = await client.query(
      `INSERT INTO maintenance_tasks (
         id, task_code, title, task_type, task_type_other_detail, origin, room_id,
         asset_id, priority, due_on, assigned_to, details, created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING id, task_code AS "taskCode", title, status`,
      [
        id,
        code.rows[0]?.code,
        input.title,
        input.taskType,
        input.taskTypeOtherDetail,
        input.origin,
        input.roomId,
        input.assetId,
        input.priority,
        input.dueOn,
        input.assignedTo,
        input.details,
        request.auth?.accountId,
      ],
    )

    await client.query(
      `INSERT INTO maintenance_task_history (id, task_id, event_type, new_status, note, changed_by)
       VALUES ($1, $2, 'created', 'open', $3, $4)`,
      [randomUUID(), id, input.details, request.auth?.accountId],
    )

    const asset = input.assetId ? await client.query<AssetStatusRow>(
      'SELECT id, status FROM assets WHERE id = $1 FOR UPDATE',
      [input.assetId],
    ) : null
    const assetStatus = asset?.rows[0]
    if (assetStatus && input.priority !== 'low' && assetStatus.status === 'in_service') {
      await client.query("UPDATE assets SET status = 'under_maintenance', updated_at = now() WHERE id = $1", [input.assetId])
      await client.query(
        `INSERT INTO asset_status_history (id, asset_id, previous_status, new_status, note, changed_by)
         VALUES ($1, $2, 'in_service', 'under_maintenance', $3, $4)`,
        [randomUUID(), input.assetId, `Linked to ${code.rows[0]?.code}`, request.auth?.accountId],
      )
    }

    return inserted.rows[0]
  })

  response.status(201).json({ task })
})

maintenanceRouter.patch('/tasks/:taskId/status', async (request, response) => {
  const taskId = routeParam(request.params.taskId)
  if (!taskId || !validId(taskId)) {
    response.status(400).json({ error: 'The task identifier is invalid.' })
    return
  }

  const parsed = taskStatusSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({ error: parsed.error.issues[0]?.message ?? 'The task update is invalid.' })
    return
  }

  const input = parsed.data
  const isManager = await hasMaintenanceManagerPermission(request)
  const task = await withTransaction(async (client) => {
    const result = await client.query<TaskRow>(
      `SELECT id, assigned_to, created_by, status, asset_id
       FROM maintenance_tasks WHERE id = $1 FOR UPDATE`,
      [taskId],
    )
    const current = result.rows[0]
    if (!current) throw new MaintenanceRouteError('The maintenance task could not be found.', 404)

    if (!isManager && current.assigned_to !== request.auth?.accountId) {
      throw new MaintenanceRouteError('Only the assigned worker can update this task.', 403)
    }

    const validTransition =
      (current.status === 'open' && ['in_progress', 'cancelled'].includes(input.status)) ||
      (current.status === 'in_progress' && ['completed', 'cancelled'].includes(input.status))
    if (!validTransition) {
      throw new MaintenanceRouteError(
        'This task cannot move from its current status to the selected status.',
        409,
      )
    }

    const completed = input.status === 'completed'
    const updated = await client.query(
      `UPDATE maintenance_tasks
       SET status = $2,
           completed_by = CASE WHEN $2 = 'completed' THEN $3 ELSE NULL END,
           completed_at = CASE WHEN $2 = 'completed' THEN now() ELSE NULL END,
           completion_note = CASE WHEN $2 = 'completed' THEN $4 ELSE NULL END,
           updated_at = now()
       WHERE id = $1
       RETURNING id, task_code AS "taskCode", status`,
      [current.id, input.status, completed ? request.auth?.accountId : null, completed ? input.note : null],
    )

    const eventType = input.status === 'in_progress' ? 'started' : input.status
    await client.query(
      `INSERT INTO maintenance_task_history
         (id, task_id, event_type, previous_status, new_status, note, changed_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [randomUUID(), current.id, eventType, current.status, input.status, input.note, request.auth?.accountId],
    )

    if (current.asset_id) {
      const assetResult = await client.query<AssetStatusRow>(
        'SELECT id, status FROM assets WHERE id = $1 FOR UPDATE',
        [current.asset_id],
      )
      const asset = assetResult.rows[0]
      if (asset?.status === 'under_maintenance' && input.status === 'completed') {
        await client.query("UPDATE assets SET status = 'in_service', updated_at = now() WHERE id = $1", [asset.id])
        await client.query(
          `INSERT INTO asset_status_history (id, asset_id, previous_status, new_status, note, changed_by)
           VALUES ($1, $2, 'under_maintenance', 'in_service', $3, $4)`,
          [randomUUID(), asset.id, `Completed ${updated.rows[0]?.taskCode}`, request.auth?.accountId],
        )
      }
    }

    return updated.rows[0]
  })

  response.json({ task })
})

const maintenanceErrorHandler: ErrorRequestHandler = (error, _request, response, next) => {
  if (error instanceof MaintenanceRouteError) {
    response.status(error.statusCode).json({ error: error.message })
    return
  }

  next(error)
}

maintenanceRouter.use(maintenanceErrorHandler)

export default maintenanceRouter
