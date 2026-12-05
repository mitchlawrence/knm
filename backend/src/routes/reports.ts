import { Router, type Request, type Response } from 'express'
import rateLimit from 'express-rate-limit'
import { requireAccessToken } from '../auth/require-access-token.js'
import { getDatabasePool } from '../db/pool.js'
import { describeActivity } from '../services/activity-logging.js'

interface ReportDefinition {
  title: string
  permissionKey: string
  columns: Array<{ key: string; label: string }>
  sql: string
}

const reports: Record<string, ReportDefinition> = {
  residents: {
    title: 'Resident Register',
    permissionKey: 'reports.residents',
    columns: [
      { key: 'residentNumber', label: 'Resident ID' },
      { key: 'fullName', label: 'Name' },
      { key: 'sex', label: 'Sex' },
      { key: 'caseType', label: 'Case type' },
      { key: 'careLevel', label: 'Care level' },
      { key: 'status', label: 'Status' },
      { key: 'admissionDate', label: 'Admission date' },
    ],
    sql: `SELECT resident_number AS "residentNumber", full_name AS "fullName",
                 sex, case_type AS "caseType", care_level AS "careLevel",
                 status, admission_date AS "admissionDate"
          FROM residents
          WHERE ($1 = '' OR created_at::date >= $1::date)
            AND ($2 = '' OR created_at::date <= $2::date)
            AND ($3 = '' OR full_name ILIKE '%' || $3 || '%' OR resident_number ILIKE '%' || $3 || '%')
          ORDER BY full_name
          LIMIT 1000`,
  },
  admissions: {
    title: 'Admissions',
    permissionKey: 'reports.residents',
    columns: [
      { key: 'admissionNumber', label: 'Admission ID' },
      { key: 'applicantName', label: 'Applicant' },
      { key: 'referralSource', label: 'Referral source' },
      { key: 'referralDate', label: 'Referral date' },
      { key: 'status', label: 'Status' },
      { key: 'admittedAt', label: 'Admitted at' },
    ],
    sql: `SELECT admission_number AS "admissionNumber", applicant_name AS "applicantName",
                 referral_source AS "referralSource", referral_date AS "referralDate",
                 status, admitted_at AS "admittedAt"
          FROM admissions
          WHERE ($1 = '' OR referral_date >= $1::date)
            AND ($2 = '' OR referral_date <= $2::date)
            AND ($3 = '' OR applicant_name ILIKE '%' || $3 || '%'
                 OR admission_number ILIKE '%' || $3 || '%')
          ORDER BY referral_date DESC
          LIMIT 1000`,
  },
  health: {
    title: 'Resident Health Assessments',
    permissionKey: 'reports.health',
    columns: [
      { key: 'residentNumber', label: 'Resident ID' },
      { key: 'residentName', label: 'Resident' },
      { key: 'assessedAt', label: 'Assessment date' },
      { key: 'assessedBy', label: 'Assessed by' },
      { key: 'bloodPressure', label: 'Blood pressure' },
      { key: 'temperatureC', label: 'Temperature °C' },
      { key: 'pulseBpm', label: 'Pulse' },
      { key: 'oxygenSaturation', label: 'Oxygen saturation' },
      { key: 'allergies', label: 'Allergies' },
      { key: 'medicalHistory', label: 'Medical history' },
    ],
    sql: `SELECT resident.resident_number AS "residentNumber",
                 resident.full_name AS "residentName",
                 assessment.assessed_at AS "assessedAt", staff.full_name AS "assessedBy",
                 assessment.blood_pressure AS "bloodPressure",
                 assessment.temperature_c AS "temperatureC",
                 assessment.pulse_bpm AS "pulseBpm",
                 assessment.oxygen_saturation AS "oxygenSaturation",
                 assessment.allergies, assessment.medical_history AS "medicalHistory"
          FROM health_assessments AS assessment
          JOIN residents AS resident ON resident.id = assessment.resident_id
          JOIN staff_accounts AS staff ON staff.id = assessment.assessed_by
          WHERE assessment.resident_id IS NOT NULL
            AND ($1 = '' OR assessment.assessed_at::date >= $1::date)
            AND ($2 = '' OR assessment.assessed_at::date <= $2::date)
            AND ($3 = '' OR resident.full_name ILIKE '%' || $3 || '%'
                 OR resident.resident_number ILIKE '%' || $3 || '%')
          ORDER BY assessment.assessed_at DESC
          LIMIT 1000`,
  },
  rooms: {
    title: 'Room Occupancy',
    permissionKey: 'reports.rooms',
    columns: [
      { key: 'roomCode', label: 'Room' },
      { key: 'location', label: 'Location' },
      { key: 'capacity', label: 'Capacity' },
      { key: 'occupied', label: 'Occupied' },
      { key: 'available', label: 'Available' },
      { key: 'active', label: 'Status' },
    ],
    sql: `SELECT room.room_code AS "roomCode", room.location, room.capacity,
                 count(assignment.id)::integer AS occupied,
                 greatest(room.capacity - count(assignment.id)::integer, 0) AS available,
                 room.active
          FROM rooms AS room
          LEFT JOIN room_assignments AS assignment
            ON assignment.room_id = room.id AND assignment.released_at IS NULL
          WHERE ($1 = '' OR room.created_at::date >= $1::date)
            AND ($2 = '' OR room.created_at::date <= $2::date)
            AND ($3 = '' OR room.room_code ILIKE '%' || $3 || '%'
                 OR room.location ILIKE '%' || $3 || '%')
          GROUP BY room.id
          ORDER BY room.room_code
          LIMIT 1000`,
  },
  maintenance: {
    title: 'Maintenance Tasks',
    permissionKey: 'reports.maintenance',
    columns: [
      { key: 'taskCode', label: 'Task ID' },
      { key: 'title', label: 'Task' },
      { key: 'taskType', label: 'Type' },
      { key: 'priority', label: 'Priority' },
      { key: 'dueOn', label: 'Due date' },
      { key: 'status', label: 'Status' },
      { key: 'assignedTo', label: 'Assigned to' },
    ],
    sql: `SELECT task.task_code AS "taskCode", task.title, task.task_type AS "taskType",
                 task.priority, task.due_on AS "dueOn", task.status,
                 staff.full_name AS "assignedTo"
          FROM maintenance_tasks AS task
          LEFT JOIN staff_accounts AS staff ON staff.id = task.assigned_to
          WHERE ($1 = '' OR task.created_at::date >= $1::date)
            AND ($2 = '' OR task.created_at::date <= $2::date)
            AND ($3 = '' OR task.title ILIKE '%' || $3 || '%'
                 OR task.task_code ILIKE '%' || $3 || '%')
          ORDER BY task.due_on DESC
          LIMIT 1000`,
  },
  inventory: {
    title: 'Supply Inventory',
    permissionKey: 'reports.inventory',
    columns: [
      { key: 'itemCode', label: 'Item code' },
      { key: 'name', label: 'Item' },
      { key: 'category', label: 'Category' },
      { key: 'unit', label: 'Unit' },
      { key: 'quantityOnHand', label: 'On hand' },
      { key: 'reorderLevel', label: 'Reorder level' },
      { key: 'status', label: 'Status' },
    ],
    sql: `WITH item_stock AS (
            SELECT item.id, COALESCE(sum(movement.quantity_delta), 0) AS quantity
            FROM inventory_items AS item
            LEFT JOIN inventory_batches AS batch ON batch.item_id = item.id
            LEFT JOIN inventory_movements AS movement ON movement.batch_id = batch.id
            GROUP BY item.id
          )
          SELECT item.item_code AS "itemCode", item.name,
                 category.display_name AS category, unit.display_name AS unit,
                 stock.quantity AS "quantityOnHand", item.reorder_level AS "reorderLevel",
                 item.status
          FROM inventory_items AS item
          JOIN inventory_supply_categories AS category ON category.category_key = item.category_key
          JOIN inventory_units AS unit ON unit.unit_key = item.unit_key
          JOIN item_stock AS stock ON stock.id = item.id
          WHERE ($1 = '' OR item.created_at::date >= $1::date)
            AND ($2 = '' OR item.created_at::date <= $2::date)
            AND ($3 = '' OR item.name ILIKE '%' || $3 || '%'
                 OR item.item_code ILIKE '%' || $3 || '%')
          ORDER BY category.display_name, item.name
          LIMIT 1000`,
  },
  donations: {
    title: 'Donations and Income',
    permissionKey: 'reports.donations',
    columns: [
      { key: 'recordNumber', label: 'Record ID' },
      { key: 'receivedOn', label: 'Date' },
      { key: 'recordType', label: 'Record type' },
      { key: 'category', label: 'Category' },
      { key: 'source', label: 'Donor or source' },
      { key: 'amountPhp', label: 'Amount (PHP)' },
      { key: 'status', label: 'Status' },
    ],
    sql: `SELECT record_number AS "recordNumber", received_on AS "receivedOn",
                 record_type AS "recordType", category, source, amount_php::text AS "amountPhp",
                 status
          FROM (
            SELECT donation.donation_number AS record_number,
                   donation.received_at::date AS received_on, 'donation' AS record_type,
                   donation.donation_type AS category, donation.donor_name_snapshot AS source,
                   donation.amount_php, donation.status
            FROM donations AS donation
            UNION ALL
            SELECT income.income_number, income.received_on, 'other_income',
                   category.label, COALESCE(income.source_name, ''),
                   income.amount_php, income.status
            FROM other_income AS income
            JOIN system_reference_values AS category
              ON category.list_key = 'income_categories'
             AND category.value_key = income.category_key
          ) AS financial_records
          WHERE ($1 = '' OR received_on >= $1::date)
            AND ($2 = '' OR received_on <= $2::date)
            AND ($3 = '' OR record_number ILIKE '%' || $3 || '%'
                 OR COALESCE(source, '') ILIKE '%' || $3 || '%')
          ORDER BY received_on DESC
          LIMIT 1000`,
  },
  outdoor: {
    title: 'Outdoor Movements',
    permissionKey: 'reports.outdoor',
    columns: [
      { key: 'visitNumber', label: 'Visit ID' },
      { key: 'residentNumber', label: 'Resident ID' },
      { key: 'residentName', label: 'Resident' },
      { key: 'direction', label: 'Direction' },
      { key: 'method', label: 'Identification' },
      { key: 'occurredAt', label: 'Date and time' },
      { key: 'recordedBy', label: 'Recorded by' },
    ],
    sql: `SELECT visit.visit_number AS "visitNumber",
                 resident.resident_number AS "residentNumber",
                 resident.full_name AS "residentName",
                 event.movement_type AS direction,
                 event.identification_method AS method,
                 event.occurred_at AS "occurredAt",
                 staff.full_name AS "recordedBy"
          FROM outdoor_movement_events AS event
          JOIN outdoor_visits AS visit ON visit.id = event.visit_id
          JOIN residents AS resident ON resident.id = visit.resident_id
          JOIN staff_accounts AS staff ON staff.id = event.recorded_by
          WHERE ($1 = '' OR event.occurred_at::date >= $1::date)
            AND ($2 = '' OR event.occurred_at::date <= $2::date)
            AND ($3 = '' OR resident.full_name ILIKE '%' || $3 || '%'
                 OR resident.resident_number ILIKE '%' || $3 || '%')
          ORDER BY event.occurred_at DESC
          LIMIT 1000`,
  },
  activity: {
    title: 'System Activity',
    permissionKey: 'reports.activity',
    columns: [
      { key: 'createdAt', label: 'Timestamp' },
      { key: 'staffName', label: 'Staff member' },
      { key: 'staffRole', label: 'Role' },
      { key: 'moduleKey', label: 'Module' },
      { key: 'actionKey', label: 'Action' },
      { key: 'description', label: 'Description' },
    ],
    sql: `SELECT created_at AS "createdAt", staff_name_snapshot AS "staffName",
                 staff_role_snapshot AS "staffRole", module_key AS "moduleKey",
                 action_key AS "actionKey", description
          FROM system_activity_logs
          WHERE ($1 = '' OR created_at::date >= $1::date)
            AND ($2 = '' OR created_at::date <= $2::date)
            AND ($3 = '' OR staff_name_snapshot ILIKE '%' || $3 || '%'
                 OR description ILIKE '%' || $3 || '%')
          ORDER BY created_at DESC
          LIMIT 1000`,
  },
}

const reportsRouter = Router()
function createReportsRateLimit(limit: number, error: string) {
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

const reportQueryRateLimit = createReportsRateLimit(
  600,
  'Too many report requests. Please wait before generating another report.',
)
const reportExportRateLimit = createReportsRateLimit(
  120,
  'Too many report exports. Please wait before exporting another report.',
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

function getReportRequest(request: Request) {
  const reportKey = String(request.params.reportKey ?? '')
  const report = reports[reportKey]
  const from = String(request.query.from ?? '')
  const to = String(request.query.to ?? '')
  const search = String(request.query.search ?? '').trim().slice(0, 100)

  if (!report || (from && !validDate(from)) || (to && !validDate(to))) {
    return null
  }

  return { report, reportKey, from, to, search }
}

async function permitted(request: Request, response: Response, permissionKey: string) {
  if (!request.auth) {
    response.status(401).json({ error: 'Authentication is required.' })
    return false
  }

  if (request.auth.roleKey === 'admin') {
    return true
  }

  const result = await getDatabasePool().query<{ allowed: boolean }>(
    `SELECT allowed FROM staff_role_permissions
     WHERE role_key = $1 AND permission_key = $2`,
    [request.auth.roleKey, permissionKey],
  )

  if (!result.rows[0]?.allowed) {
    response.status(403).json({ error: 'You do not have permission to generate this report.' })
    return false
  }

  return true
}

async function runReport(report: ReportDefinition, from: string, to: string, search: string) {
  return getDatabasePool().query(report.sql, [from, to, search])
}

reportsRouter.use(requireAccessToken)

reportsRouter.get('/:reportKey/export', reportExportRateLimit, async (request, response) => {
  const input = getReportRequest(request)

  if (!input) {
    response.status(400).json({ error: 'Choose a valid report and reporting period.' })
    return
  }

  if (!(await permitted(request, response, input.report.permissionKey))) {
    return
  }

  try {
    const result = await runReport(input.report, input.from, input.to, input.search)
    const header = input.report.columns.map((column) => column.label).map(csvCell).join(',')
    const reportRows =
      input.reportKey === 'activity'
        ? result.rows.map((row) => ({
            ...row,
            description: describeActivity(String(row.moduleKey), String(row.actionKey)),
          }))
        : result.rows
    const rows = reportRows.map((row) =>
      input.report.columns.map((column) => csvCell(row[column.key])).join(','),
    )

    response
      .status(200)
      .type('text/csv')
      .attachment(`knm-${input.reportKey}-report.csv`)
      .send([header, ...rows].join('\r\n'))
  } catch (error) {
    console.error(`Report export failed for ${input.reportKey}.`, error)
    response.status(503).json({ error: 'The report could not be exported right now.' })
  }
})

reportsRouter.get('/:reportKey', reportQueryRateLimit, async (request, response) => {
  const input = getReportRequest(request)

  if (!input) {
    response.status(400).json({ error: 'Choose a valid report and reporting period.' })
    return
  }

  if (!(await permitted(request, response, input.report.permissionKey))) {
    return
  }

  try {
    const result = await runReport(input.report, input.from, input.to, input.search)
    const rows =
      input.reportKey === 'activity'
        ? result.rows.map((row) => ({
            ...row,
            description: describeActivity(String(row.moduleKey), String(row.actionKey)),
          }))
        : result.rows
    response.status(200).json({
      reportKey: input.reportKey,
      title: input.report.title,
      columns: input.report.columns,
      rows,
      period: { from: input.from || null, to: input.to || null },
    })
  } catch (error) {
    console.error(`Report generation failed for ${input.reportKey}.`, error)
    response.status(503).json({ error: 'The report could not be generated right now.' })
  }
})

export default reportsRouter
