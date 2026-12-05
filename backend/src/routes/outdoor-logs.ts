import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { requireAccessToken } from '../auth/require-access-token.js'
import { requirePermission } from '../auth/require-permission.js'
import { getDatabasePool } from '../db/pool.js'
import { isValidDateOnly } from '../utils/date.js'

const outdoorLogsRouter = Router()
const outdoorRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})

outdoorLogsRouter.use(outdoorRateLimit, requireAccessToken, requirePermission('outdoor.view'))

outdoorLogsRouter.get('/status', async (_request, response) => {
  try {
    const [active, recent, gracePeriod] = await Promise.all([
      getDatabasePool().query(
        `SELECT visit.id, visit.visit_number AS "visitNumber",
                resident.resident_number AS "residentNumber",
                resident.full_name AS "residentName",
                visit.purpose_key AS "purposeKey",
                visit.purpose_other_detail AS "purposeOtherDetail",
                visit.destination, visit.accompanying_staff AS "accompanyingStaff",
                visit.checked_out_at AS "checkedOutAt",
                visit.expected_return_at AS "expectedReturnAt",
                visit.status,
                (visit.expected_return_at + make_interval(mins => settings.numeric_value) < now())
                  AS overdue
         FROM outdoor_visits AS visit
         JOIN residents AS resident ON resident.id = visit.resident_id
         CROSS JOIN system_settings AS settings
         WHERE settings.setting_key = 'outdoor_overdue_minutes'
           AND visit.status = 'outside'
         ORDER BY visit.expected_return_at`,
      ),
      getDatabasePool().query(
        `SELECT event.id, visit.visit_number AS "visitNumber",
                resident.resident_number AS "residentNumber",
                resident.full_name AS "residentName",
                event.movement_type AS direction,
                event.identification_method AS "identificationMethod",
                event.confidence_percent AS "confidencePercent",
                event.occurred_at AS "occurredAt",
                staff.full_name AS "recordedBy"
         FROM outdoor_movement_events AS event
         JOIN outdoor_visits AS visit ON visit.id = event.visit_id
         JOIN residents AS resident ON resident.id = visit.resident_id
         JOIN staff_accounts AS staff ON staff.id = event.recorded_by
         ORDER BY event.occurred_at DESC
         LIMIT 12`,
      ),
      getDatabasePool().query<{ numeric_value: number }>(
        `SELECT numeric_value
         FROM system_settings
         WHERE setting_key = 'outdoor_overdue_minutes'`,
      ),
    ])

    response.status(200).json({
      outside: active.rows,
      recentMovements: recent.rows,
      overdueGracePeriodMinutes: gracePeriod.rows[0]?.numeric_value ?? 15,
    })
  } catch (error) {
    console.error('Outdoor status request failed.', error)
    response.status(503).json({ error: 'Outdoor movement status is temporarily unavailable.' })
  }
})

outdoorLogsRouter.get('/movements', async (request, response) => {
  const search = String(request.query.search ?? '').trim().slice(0, 100)
  const direction = String(request.query.direction ?? '')
  const method = String(request.query.method ?? '')
  const from = String(request.query.from ?? '')
  const to = String(request.query.to ?? '')

  if (
    (direction && !['in', 'out'].includes(direction)) ||
    (method && !['face', 'qr', 'manual'].includes(method)) ||
    (from && !isValidDateOnly(from)) ||
    (to && !isValidDateOnly(to))
  ) {
    response.status(400).json({ error: 'Choose valid outdoor movement filters.' })
    return
  }

  try {
    const result = await getDatabasePool().query(
      `SELECT event.id, visit.visit_number AS "visitNumber",
              resident.resident_number AS "residentNumber",
              resident.full_name AS "residentName",
              visit.purpose_key AS "purposeKey",
              visit.purpose_other_detail AS "purposeOtherDetail",
              visit.destination, visit.accompanying_staff AS "accompanyingStaff",
              event.movement_type AS direction,
              event.identification_method AS "identificationMethod",
              event.confidence_percent AS "confidencePercent",
              event.occurred_at AS "occurredAt",
              staff.full_name AS "recordedBy"
       FROM outdoor_movement_events AS event
       JOIN outdoor_visits AS visit ON visit.id = event.visit_id
       JOIN residents AS resident ON resident.id = visit.resident_id
       JOIN staff_accounts AS staff ON staff.id = event.recorded_by
       WHERE ($1 = '' OR resident.full_name ILIKE '%' || $1 || '%'
              OR resident.resident_number ILIKE '%' || $1 || '%'
              OR visit.visit_number ILIKE '%' || $1 || '%')
         AND ($2 = '' OR event.movement_type = $2)
         AND ($3 = '' OR event.identification_method = $3)
         AND ($4 = '' OR event.occurred_at::date >= $4::date)
         AND ($5 = '' OR event.occurred_at::date <= $5::date)
       ORDER BY event.occurred_at DESC
       LIMIT 1000`,
      [search, direction, method, from, to],
    )

    response.status(200).json({ movements: result.rows })
  } catch (error) {
    console.error('Outdoor movement history request failed.', error)
    response.status(503).json({ error: 'Outdoor movement history is temporarily unavailable.' })
  }
})

outdoorLogsRouter.get('/performance', async (request, response) => {
  const from = String(request.query.from ?? '')
  const to = String(request.query.to ?? '')

  if (
    (from && !isValidDateOnly(from)) ||
    (to && !isValidDateOnly(to))
  ) {
    response.status(400).json({ error: 'Choose a valid performance reporting period.' })
    return
  }

  try {
    const [methods, daily] = await Promise.all([
      getDatabasePool().query(
        `SELECT method, count(*) AS attempts,
                count(*) FILTER (WHERE successful) AS successful,
                count(*) FILTER (WHERE NOT successful) AS failed,
                CASE WHEN count(*) = 0 THEN 0
                     ELSE round(100.0 * count(*) FILTER (WHERE successful) / count(*), 2)
                END AS "successRatePercent"
         FROM outdoor_identification_attempts
         WHERE ($1 = '' OR attempted_at::date >= $1::date)
           AND ($2 = '' OR attempted_at::date <= $2::date)
         GROUP BY method
         ORDER BY CASE method WHEN 'face' THEN 1 WHEN 'qr' THEN 2 ELSE 3 END`,
        [from, to],
      ),
      getDatabasePool().query(
        `SELECT attempted_at::date AS date, method,
                count(*) AS attempts,
                count(*) FILTER (WHERE successful) AS successful,
                count(*) FILTER (WHERE NOT successful) AS failed
         FROM outdoor_identification_attempts
         WHERE attempted_at >= now() - interval '30 days'
           AND ($1 = '' OR attempted_at::date >= $1::date)
           AND ($2 = '' OR attempted_at::date <= $2::date)
         GROUP BY attempted_at::date, method
         ORDER BY date, method`,
        [from, to],
      ),
    ])

    response.status(200).json({
      methods: methods.rows,
      daily: daily.rows,
      period: { from: from || null, to: to || null },
    })
  } catch (error) {
    console.error('Outdoor performance request failed.', error)
    response.status(503).json({ error: 'Outdoor identification performance is temporarily unavailable.' })
  }
})

export default outdoorLogsRouter
