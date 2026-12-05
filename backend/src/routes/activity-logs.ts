import { Router, type Request } from 'express'
import rateLimit from 'express-rate-limit'
import { z } from 'zod'
import { requireAccessToken } from '../auth/require-access-token.js'
import { requirePermission } from '../auth/require-permission.js'
import { getDatabasePool } from '../db/pool.js'
import { describeActivity } from '../services/activity-logging.js'

const activityLogsRouter = Router()
function createActivityRateLimit(limit: number, error: string) {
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

const activityListRateLimit = createActivityRateLimit(
  600,
  'Too many activity log requests. Please wait before trying again.',
)
const activityExportRateLimit = createActivityRateLimit(
  120,
  'Too many activity log exports. Please wait before exporting again.',
)

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false
  }

  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function csvCell(value: unknown) {
  let text = value === null || value === undefined ? '' : String(value)

  if (/^[\s]*[=+\-@]/.test(text)) {
    text = `'${text}`
  }

  return `"${text.replaceAll('"', '""')}"`
}

function filters(request: Request) {
  const search = String(request.query.search ?? '').trim().slice(0, 100)
  const moduleKey = String(request.query.module ?? '')
  const actionKey = String(request.query.action ?? '')
  const from = String(request.query.from ?? '')
  const to = String(request.query.to ?? '')

  if (
    (moduleKey && !/^[a-z][a-z0-9_]{1,39}$/.test(moduleKey)) ||
    (actionKey && !['create', 'update', 'status', 'backup', 'sign_in', 'export', 'restore'].includes(actionKey)) ||
    (from && !validDate(from)) ||
    (to && !validDate(to))
  ) {
    return null
  }

  return { search, moduleKey, actionKey, from, to }
}

activityLogsRouter.use(requireAccessToken, requirePermission('system.activity.view'))

activityLogsRouter.get('/export', activityExportRateLimit, async (request, response) => {
  const parsedFilters = filters(request)

  if (!parsedFilters) {
    response.status(400).json({ error: 'Choose valid activity log filters.' })
    return
  }

  try {
    const result = await getDatabasePool().query(
      `SELECT log.created_at AS "createdAt",
              log.staff_name_snapshot AS "staffName",
              log.staff_role_snapshot AS "staffRole",
              log.module_key AS "moduleKey",
              log.action_key AS "actionKey",
              log.description
       FROM system_activity_logs AS log
       WHERE ($1 = '' OR log.staff_name_snapshot ILIKE '%' || $1 || '%'
              OR log.description ILIKE '%' || $1 || '%')
         AND ($2 = '' OR log.module_key = $2)
         AND ($3 = '' OR log.action_key = $3)
         AND ($4 = '' OR log.created_at::date >= $4::date)
         AND ($5 = '' OR log.created_at::date <= $5::date)
       ORDER BY log.created_at DESC
       LIMIT 10000`,
      [
        parsedFilters.search,
        parsedFilters.moduleKey,
        parsedFilters.actionKey,
        parsedFilters.from,
        parsedFilters.to,
      ],
    )
    const headers = ['Timestamp', 'Staff member', 'Role', 'Module', 'Action', 'Description']
    const rows = result.rows.map((row) => {
      const description = describeActivity(String(row.moduleKey), String(row.actionKey))
      return [
        row.createdAt,
        row.staffName,
        row.staffRole,
        row.moduleKey,
        row.actionKey,
        description,
      ]
        .map(csvCell)
        .join(',')
    })

    response
      .status(200)
      .type('text/csv')
      .attachment('knm-activity-logs.csv')
      .send([headers.map(csvCell).join(','), ...rows].join('\r\n'))
  } catch (error) {
    console.error('Activity log export failed.', error)
    response.status(503).json({ error: 'Activity logs could not be exported right now.' })
  }
})

activityLogsRouter.get('/', activityListRateLimit, async (request, response) => {
  const parsedFilters = filters(request)
  const page = z.coerce.number().int().min(1).max(10_000).safeParse(request.query.page ?? '1')

  if (!parsedFilters || !page.success) {
    response.status(400).json({ error: 'Choose valid activity log filters.' })
    return
  }

  const pageSize = 50
  const offset = (page.data - 1) * pageSize

  try {
    const [logs, count] = await Promise.all([
      getDatabasePool().query(
        `SELECT log.id, log.created_at AS "createdAt",
                log.staff_name_snapshot AS "staffName",
                log.staff_role_snapshot AS "staffRole",
                log.module_key AS "moduleKey",
                log.action_key AS "actionKey",
                log.description
         FROM system_activity_logs AS log
         WHERE ($1 = '' OR log.staff_name_snapshot ILIKE '%' || $1 || '%'
                OR log.description ILIKE '%' || $1 || '%')
           AND ($2 = '' OR log.module_key = $2)
           AND ($3 = '' OR log.action_key = $3)
           AND ($4 = '' OR log.created_at::date >= $4::date)
           AND ($5 = '' OR log.created_at::date <= $5::date)
         ORDER BY log.created_at DESC
         LIMIT $6 OFFSET $7`,
        [
          parsedFilters.search,
          parsedFilters.moduleKey,
          parsedFilters.actionKey,
          parsedFilters.from,
          parsedFilters.to,
          pageSize,
          offset,
        ],
      ),
      getDatabasePool().query<{ count: string }>(
        `SELECT count(*)::text AS count
         FROM system_activity_logs AS log
         WHERE ($1 = '' OR log.staff_name_snapshot ILIKE '%' || $1 || '%'
                OR log.description ILIKE '%' || $1 || '%')
           AND ($2 = '' OR log.module_key = $2)
           AND ($3 = '' OR log.action_key = $3)
           AND ($4 = '' OR log.created_at::date >= $4::date)
           AND ($5 = '' OR log.created_at::date <= $5::date)`,
        [
          parsedFilters.search,
          parsedFilters.moduleKey,
          parsedFilters.actionKey,
          parsedFilters.from,
          parsedFilters.to,
        ],
      ),
    ])

    response.status(200).json({
      logs: logs.rows.map((log) => ({
        ...log,
        description: describeActivity(String(log.moduleKey), String(log.actionKey)),
      })),
      page: page.data,
      pageSize,
      total: Number(count.rows[0]?.count ?? 0),
    })
  } catch (error) {
    console.error('Activity log list request failed.', error)
    response.status(503).json({ error: 'Activity logs are temporarily unavailable.' })
  }
})

export default activityLogsRouter
