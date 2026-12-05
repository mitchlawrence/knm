import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { Router, type NextFunction, type Request, type Response } from 'express'
import rateLimit from 'express-rate-limit'
import type { PoolClient, QueryResultRow } from 'pg'
import { z } from 'zod'
import { requireAccessToken } from '../auth/require-access-token.js'
import { getDatabasePool } from '../db/pool.js'

interface RoomRow extends QueryResultRow {
  id: string
  roomCode: string
  location: string
  capacity: number
  residentSex: 'female' | 'male' | 'any'
  active: boolean
  occupied: number
  reserved?: number
  notes?: string | null
}

interface RoomAssignmentSummaryRow extends QueryResultRow {
  roomId: string
  assignmentId: string
  assignedAt: string
  residentId: string | null
  residentNumber: string | null
  fullName: string | null
  careLevel: string | null
  admissionId: string | null
  admissionNumber: string | null
  applicantName: string | null
}

interface RoomHistoryRow extends QueryResultRow {
  id: string
  residentId: string
  residentNumber: string
  fullName: string
  careLevel: string
  assignedAt: string
  releasedAt: string
  releaseReason: string | null
}

interface RoomResidentRow extends QueryResultRow {
  id: string
  residentNumber: string
  fullName: string
  sex: 'female' | 'male'
  careLevel: string
  roomId: string | null
  roomCode: string | null
}

interface HealthInput {
  bloodPressure: string | null
  temperatureC: number | null
  pulseBpm: number | null
  oxygenSaturation: number | null
  medicalHistory: string
  allergies: string
  currentMedications: string
  mobilityNotes: string
  assessmentNotes: string
}

const workflowRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 400,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})

const roomInputSchema = z
  .object({
    roomCode: z.string().trim().min(1).max(40),
    location: z.string().trim().min(1).max(120),
    capacity: z.number().int().min(1).max(20),
    residentSex: z.enum(['female', 'male', 'any']),
    active: z.boolean(),
    notes: z.string().trim().min(2).max(2000).nullable().transform((value) => value || null),
  })
  .strict()

const roomStatusSchema = z.object({ active: z.boolean() }).strict()

const roomAssignmentSchema = z
  .object({
    roomId: z.string().uuid(),
    reason: z.enum(['placement', 'transfer', 'medical_need', 'room_maintenance', 'other']).optional(),
    reasonOtherDetail: z.string().trim().max(160).nullable().optional(),
    effectiveDate: z.iso.date().optional(),
  })
  .strict()
  .refine(
    (assignment) =>
      assignment.reason !== 'other' ||
      Boolean(assignment.reasonOtherDetail && assignment.reasonOtherDetail.length >= 2),
    {
      path: ['reasonOtherDetail'],
      message: 'Describe the reason when Other is selected.',
    },
  )
  .refine(
    (assignment) =>
      assignment.reasonOtherDetail === undefined ||
      assignment.reason === 'other',
    {
      path: ['reason'],
      message: 'Choose Other when providing a custom assignment reason.',
    },
  )

const healthInputSchema = z
  .object({
    bloodPressure: z.string().trim().min(2).max(20),
    temperatureC: z.number().min(25).max(45),
    pulseBpm: z.number().int().min(20).max(250),
    oxygenSaturation: z.number().int().min(50).max(100),
    medicalHistory: z.string().trim().min(2).max(4000),
    allergies: z.string().trim().min(2).max(2000),
    currentMedications: z.string().trim().min(2).max(2000),
    mobilityNotes: z.string().trim().min(2).max(2000),
    assessmentNotes: z.string().trim().min(2).max(4000),
  })
  .strict()

const caseRecordSchema = z
  .object({
    category: z.enum(['intake', 'investigation', 'follow_up', 'discharge', 'other']),
    categoryOtherDetail: z.string().trim().max(160).nullable(),
    details: z.string().trim().min(2).max(4000),
    outcome: z.string().trim().max(1000).nullable(),
  })
  .strict()
  .refine(
    (record) =>
      record.category !== 'other' ||
      Boolean(record.categoryOtherDetail && record.categoryOtherDetail.length >= 2),
    {
      path: ['categoryOtherDetail'],
      message: 'Describe the case record category when Other is selected.',
    },
  )

const caseManagementUpdateSchema = z
  .object({
    status: z.enum(['open', 'in_progress', 'completed', 'closed']).optional(),
    assignedTo: z.string().uuid().optional(),
    caseType: z.enum([
      'abandoned',
      'neglected',
      'homeless',
      'found_wandering',
      'indigent',
      'family_referred',
      'other',
    ]).optional(),
    otherCaseTypeDetail: z.string().trim().max(160).nullable().optional(),
    familyTracingDate: z.iso.date().nullable().optional(),
    livingSituation: z.string().trim().max(2000).nullable().optional(),
    placeFound: z.string().trim().max(500).nullable().optional(),
    circumstances: z.string().trim().max(4000).nullable().optional(),
    findings: z.string().trim().max(4000).nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one case detail to update.',
  })
  .refine(
    (value) =>
      value.caseType !== 'other' ||
      Boolean(value.otherCaseTypeDetail && value.otherCaseTypeDetail.length >= 2),
    {
      path: ['otherCaseTypeDetail'],
      message: 'Describe the case type when Other is selected.',
    },
  )
  .refine(
    (value) =>
      value.otherCaseTypeDetail === undefined ||
      value.caseType !== undefined,
    {
      path: ['caseType'],
      message: 'Choose a case type when updating its Other detail.',
    },
  )

const caseRelativeSchema = z
  .object({
    fullName: z.string().trim().min(2).max(160),
    relationship: z.string().trim().min(2).max(120),
    contactNumber: z.string().trim().max(40).nullable(),
    address: z.string().trim().max(2000).nullable(),
    contactStatus: z.enum(['not_contacted', 'contacted', 'unreachable', 'declined']),
    lastContactDate: z.iso.date().nullable(),
    notes: z.string().trim().max(2000).nullable(),
  })
  .strict()

const caseRelativeStatusSchema = z
  .object({
    contactStatus: z.enum(['not_contacted', 'contacted', 'unreachable', 'declined']),
    lastContactDate: z.iso.date().nullable(),
  })
  .strict()

const relativeSchema = z
  .object({
    fullName: z.string().trim().min(2).max(160),
    relationship: z.string().trim().min(2).max(120),
    contactNumber: z.string().trim().max(40).nullable(),
    address: z.string().trim().max(500).nullable(),
    isEmergencyContact: z.boolean(),
    notes: z.string().trim().max(1000).nullable(),
  })
  .strict()

const dischargeSchema = z
  .object({ reason: z.string().trim().min(2).max(2000) })
  .strict()

const outdoorEventSchema = z
  .object({
    eventType: z.enum(['out', 'in']),
    notes: z.string().trim().max(500).nullable(),
  })
  .strict()

const prescriptionSchema = z
  .object({
    medicationName: z.string().trim().min(2).max(160),
    dosage: z.string().trim().min(1).max(120),
    frequency: z.string().trim().min(1).max(120),
    instructions: z.string().trim().max(2000),
    startsOn: z.iso.date(),
    endsOn: z.iso.date().nullable(),
  })
  .strict()
  .refine(
    (prescription) => !prescription.endsOn || prescription.endsOn >= prescription.startsOn,
    {
      path: ['endsOn'],
      message: 'The end date must be on or after the start date.',
    },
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

function parseUuid(value: string | string[]) {
  return z.string().uuid().safeParse(value)
}

async function transaction<T>(callback: (client: PoolClient) => Promise<T>) {
  const client = await getDatabasePool().connect()

  try {
    await client.query('BEGIN')
    const result = await callback(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

const router = Router()
router.use(workflowRateLimit, requireAccessToken)

router.get('/resident-management/overview', requireRoles('admin', 'social_worker'), async (request, response) => {
  try {
    if (!request.auth) {
      response.status(401).json({ error: 'Authentication is required.' })
      return
    }

    const grantedPermissions = await getDatabasePool().query<{ permission_key: string }>(
      `SELECT permission_key
       FROM staff_role_permissions
       WHERE role_key = $1 AND allowed = true`,
      [request.auth.roleKey],
    )
    const permissions = new Set(grantedPermissions.rows.map((permission) => permission.permission_key))
    const canViewAdmissions = permissions.has('admissions.view')
    const canViewHealth = permissions.has('health.view')
    const canViewRooms = permissions.has('rooms.view')
    const [stats, recentAdmissions, roomOccupancy, healthDue, careLevelDistribution] = await Promise.all([
      getDatabasePool().query(
        `SELECT
           (SELECT count(*)::int FROM residents WHERE status = 'active') AS "activeResidents",
           (SELECT count(*)::int FROM residents WHERE status = 'discharged') AS "dischargedResidents",
           CASE WHEN $1::boolean
             THEN (SELECT count(*)::int FROM admissions WHERE status = 'in_progress')
             ELSE 0
           END AS "pendingAdmissions",
           CASE WHEN $2::boolean THEN (SELECT count(*)::int
            FROM residents r
            LEFT JOIN LATERAL (
              SELECT assessed_at
              FROM health_assessments h
              WHERE h.resident_id = r.id
              ORDER BY assessed_at DESC
              LIMIT 1
            ) latest ON true
            WHERE r.status = 'active'
              AND (latest.assessed_at IS NULL OR latest.assessed_at < now() - interval '30 days')
           ) ELSE 0 END AS "healthAssessmentsDue"`,
        [canViewAdmissions, canViewHealth],
      ),
      canViewAdmissions ? getDatabasePool().query(
        `SELECT r.id, r.resident_number AS "residentNumber", r.full_name AS "fullName",
                a.admitted_at AS "admittedAt",
                CASE WHEN $1::boolean THEN rm.room_code ELSE NULL END AS "roomCode"
         FROM residents r
         LEFT JOIN admissions a ON a.resident_id = r.id
         LEFT JOIN LATERAL (
           SELECT rooms.room_code
           FROM room_assignments ra
           JOIN rooms ON rooms.id = ra.room_id
           WHERE ra.resident_id = r.id AND ra.released_at IS NULL
           ORDER BY ra.assigned_at DESC
           LIMIT 1
         ) rm ON true
         WHERE r.status = 'active'
         ORDER BY a.admitted_at DESC NULLS LAST, r.created_at DESC
         LIMIT 6`,
        [canViewRooms],
      ) : Promise.resolve({ rows: [] }),
      canViewRooms ? getDatabasePool().query(
        `SELECT r.id, r.room_code AS "roomCode", r.location, r.capacity,
                r.capacity - count(a.id)::int AS available,
                count(a.id)::int AS occupied
         FROM rooms r
         LEFT JOIN room_assignments a
           ON a.room_id = r.id AND a.released_at IS NULL
         WHERE r.active
         GROUP BY r.id
         ORDER BY r.room_code`,
      ) : Promise.resolve({ rows: [] }),
      canViewHealth ? getDatabasePool().query(
        `SELECT r.id, r.resident_number AS "residentNumber", r.full_name AS "fullName",
                latest.assessed_at AS "lastAssessmentAt"
         FROM residents r
         LEFT JOIN LATERAL (
           SELECT assessed_at
           FROM health_assessments h
           WHERE h.resident_id = r.id
           ORDER BY assessed_at DESC
           LIMIT 1
         ) latest ON true
         WHERE r.status = 'active'
           AND (latest.assessed_at IS NULL OR latest.assessed_at < now() - interval '30 days')
         ORDER BY latest.assessed_at NULLS FIRST, r.full_name
         LIMIT 6`,
      ) : Promise.resolve({ rows: [] }),
      getDatabasePool().query(
        `SELECT care_level AS "careLevel", count(*)::int AS "residentCount"
         FROM residents
         WHERE status = 'active'
         GROUP BY care_level
         ORDER BY CASE care_level
           WHEN 'independent' THEN 1
           WHEN 'needs_assistance' THEN 2
           WHEN 'wheelchair' THEN 3
           WHEN 'bedridden' THEN 4
         END`,
      ),
    ])

    response.status(200).json({
      stats: stats.rows[0],
      careLevelDistribution: careLevelDistribution.rows,
      recentAdmissions: recentAdmissions.rows,
      roomOccupancy: roomOccupancy.rows,
      healthDue: healthDue.rows,
    })
  } catch (error) {
    console.error('Resident management overview request failed.', error)
    response.status(503).json({ error: 'Resident management overview is temporarily unavailable.' })
  }
})

router.get('/health-records', requireRoles('admin', 'nurse'), async (_request, response) => {
  try {
    const [residents, pendingAdmissionChecks, stats] = await Promise.all([
      getDatabasePool().query(
        `SELECT r.id, r.resident_number AS "residentNumber", r.full_name AS "fullName",
                r.status, latest.assessed_at AS "lastAssessmentAt",
                latest.blood_pressure AS "bloodPressure", latest.allergies,
                latest.current_medications AS "currentMedications",
                (latest.assessed_at IS NULL OR latest.assessed_at < now() - interval '30 days') AS "assessmentDue",
                count(p.id) FILTER (
                  WHERE p.starts_on <= current_date AND (p.ends_on IS NULL OR p.ends_on >= current_date)
                )::int AS "activePrescriptions"
         FROM residents r
         LEFT JOIN LATERAL (
           SELECT assessed_at, blood_pressure, allergies, current_medications
           FROM health_assessments h
           WHERE h.resident_id = r.id
           ORDER BY assessed_at DESC
           LIMIT 1
         ) latest ON true
         LEFT JOIN resident_prescriptions p ON p.resident_id = r.id
         GROUP BY r.id, latest.assessed_at, latest.blood_pressure,
                  latest.allergies, latest.current_medications
         ORDER BY CASE r.status WHEN 'active' THEN 0 ELSE 1 END, r.full_name`,
      ),
      getDatabasePool().query(
        `SELECT a.id AS "admissionId", a.admission_number AS "admissionNumber",
                a.applicant_name AS "applicantName", a.referral_date AS "referralDate",
                a.created_at AS "createdAt", s.full_name AS "assignedWorker"
         FROM admissions a
         JOIN resident_cases c ON c.admission_id = a.id
         JOIN staff_accounts s ON s.id = c.assigned_to
         LEFT JOIN health_assessments h ON h.admission_id = a.id
         WHERE a.status = 'in_progress' AND h.id IS NULL
         ORDER BY a.referral_date, a.created_at`,
      ),
      getDatabasePool().query(
        `SELECT
           count(*) FILTER (WHERE r.status = 'active')::int AS "activeResidents",
           count(*) FILTER (
             WHERE r.status = 'active'
               AND (latest.assessed_at IS NULL OR latest.assessed_at < now() - interval '30 days')
           )::int AS "assessmentsDue",
           (SELECT count(*)::int FROM resident_prescriptions
            WHERE starts_on <= current_date AND (ends_on IS NULL OR ends_on >= current_date)) AS "activePrescriptions",
           count(*) FILTER (WHERE r.status = 'active' AND coalesce(latest.allergies, '') <> '')::int AS "residentsWithAllergies"
         FROM residents r
         LEFT JOIN LATERAL (
           SELECT assessed_at, allergies
           FROM health_assessments h
           WHERE h.resident_id = r.id
           ORDER BY assessed_at DESC
           LIMIT 1
         ) latest ON true`,
      ),
    ])

    response.status(200).json({
      residents: residents.rows,
      pendingAdmissionChecks: pendingAdmissionChecks.rows,
      stats: stats.rows[0],
    })
  } catch (error) {
    console.error('Health records register request failed.', error)
    response.status(503).json({ error: 'Health records are temporarily unavailable.' })
  }
})

router.get('/admissions/:admissionId/progress', requireRoles('admin', 'social_worker', 'nurse'), async (request, response) => {
  const admissionId = parseUuid(request.params.admissionId)

  if (!admissionId.success) {
    response.status(400).json({ error: 'Choose a valid admission application.' })
    return
  }

  try {
    const result = await getDatabasePool().query(
      `SELECT a.id,
              (a.applicant_name <> '' AND a.sex <> 'unknown') AS "personalInformationComplete",
              (a.case_type IS NOT NULL AND a.care_level IS NOT NULL) AS "caseInformationComplete",
              EXISTS (SELECT 1 FROM health_assessments h WHERE h.admission_id = a.id) AS "healthAssessmentComplete",
              (SELECT ra.room_id FROM room_assignments ra
               WHERE ra.admission_id = a.id AND ra.released_at IS NULL
               LIMIT 1) AS "roomId",
              EXISTS (SELECT 1 FROM room_assignments ra
               WHERE ra.admission_id = a.id AND ra.released_at IS NULL) AS "roomAssigned",
              EXISTS (SELECT 1 FROM resident_face_enrollments f
               WHERE f.admission_id = a.id AND f.revoked_at IS NULL) AS "faceRegistered"
       FROM admissions a
       WHERE a.id = $1`,
      [admissionId.data],
    )

    if (!result.rows[0]) {
      response.status(404).json({ error: 'Admission application not found.' })
      return
    }

    response.status(200).json({ progress: result.rows[0] })
  } catch (error) {
    console.error('Admission progress request failed.', error)
    response.status(503).json({ error: 'Admission progress is temporarily unavailable.' })
  }
})

router.get('/case-records', requireRoles('admin', 'social_worker'), async (_request, response) => {
  try {
    const result = await getDatabasePool().query(
      `SELECT c.id, c.case_number AS "caseNumber", c.status,
              c.assigned_at AS "assignedAt", c.family_tracing_date AS "familyTracingDate",
              c.completed_at AS "completedAt", c.findings,
              greatest(
                0,
                coalesce(c.completed_at::date,
                  CASE WHEN c.status = 'closed' THEN c.updated_at::date ELSE current_date END)
                  - c.assigned_at::date
              )::int AS "daysOpen",
              a.id AS "admissionId", a.admission_number AS "admissionNumber",
              a.status AS "admissionStatus", coalesce(a.case_type, r.case_type) AS "caseType",
              coalesce(a.other_case_type_detail, r.other_case_type_detail) AS "otherCaseTypeDetail",
              coalesce(r.full_name, a.applicant_name) AS "residentName",
              coalesce(a.resident_id, c.resident_id) AS "residentId",
              r.resident_number AS "residentNumber",
              s.id AS "assignedTo", s.full_name AS "assignedWorker",
              (SELECT count(*)::int FROM resident_case_relatives rel WHERE rel.case_id = c.id) AS "relativeCount",
              (SELECT max(recorded_at) FROM resident_case_records cr WHERE cr.case_id = c.id) AS "lastActivityAt"
       FROM resident_cases c
       LEFT JOIN admissions a ON a.id = c.admission_id
       LEFT JOIN residents r ON r.id = coalesce(a.resident_id, c.resident_id)
       JOIN staff_accounts s ON s.id = c.assigned_to
       ORDER BY CASE c.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END,
                c.updated_at DESC, c.case_number DESC`,
    )
    response.status(200).json({ cases: result.rows })
  } catch (error) {
    console.error('Case records register request failed.', error)
    response.status(503).json({ error: 'Case records are temporarily unavailable.' })
  }
})

router.get('/case-records/assignees', requireRoles('admin', 'social_worker'), async (_request, response) => {
  try {
    const result = await getDatabasePool().query(
      `SELECT id, full_name AS "fullName"
       FROM staff_accounts
       WHERE role_key IN ('social_worker', 'admin') AND status = 'active'
       ORDER BY full_name`,
    )
    response.status(200).json({ assignees: result.rows })
  } catch (error) {
    console.error('Case assignee list request failed.', error)
    response.status(503).json({ error: 'The social worker list is temporarily unavailable.' })
  }
})

router.get('/case-records/:caseId', requireRoles('admin', 'social_worker'), async (request, response) => {
  const caseId = parseUuid(request.params.caseId)

  if (!caseId.success) {
    response.status(400).json({ error: 'Choose a valid case record.' })
    return
  }

  try {
    const [caseResult, relatives, history, changes] = await Promise.all([
      getDatabasePool().query(
        `SELECT c.id, c.case_number AS "caseNumber", c.status,
                c.assigned_to AS "assignedTo", s.full_name AS "assignedWorker",
                c.assigned_at AS "assignedAt", c.family_tracing_date AS "familyTracingDate",
                c.completed_at AS "completedAt", c.living_situation AS "livingSituation",
                c.place_found AS "placeFound", c.circumstances, c.findings,
                a.id AS "admissionId", a.admission_number AS "admissionNumber",
                coalesce(a.applicant_name, r.full_name) AS "applicantName",
                coalesce(a.name_status, r.name_status) AS "nameStatus",
                coalesce(a.sex, r.sex) AS sex,
                coalesce(a.birth_date, r.birth_date)::text AS "birthDate",
                coalesce(a.estimated_age, r.estimated_age) AS "estimatedAge",
                coalesce(r.home_address, a.home_address) AS "homeAddress",
                r.status AS "residentStatus",
                (SELECT rm.room_code
                 FROM room_assignments ra
                 JOIN rooms rm ON rm.id = ra.room_id
                 WHERE ra.released_at IS NULL
                   AND (
                     (c.admission_id IS NOT NULL AND ra.admission_id = c.admission_id)
                     OR (
                       coalesce(a.resident_id, c.resident_id) IS NOT NULL
                       AND ra.resident_id = coalesce(a.resident_id, c.resident_id)
                     )
                   )
                 ORDER BY ra.assigned_at DESC
                 LIMIT 1) AS "roomCode",
                coalesce(a.referral_source, 'not_recorded') AS "referralSource",
                a.referral_source_other_detail AS "referralSourceOtherDetail",
                a.referred_by AS "referredBy",
                coalesce(a.referral_date::text, r.admission_date::text, c.created_at::date::text) AS "referralDate",
                coalesce(a.admitted_at::date, r.admission_date, a.referral_date, c.created_at::date)::text AS "admissionDate",
                coalesce(a.reason, c.circumstances, '') AS reason,
                coalesce(a.case_type, r.case_type) AS "caseType",
                coalesce(a.other_case_type_detail, r.other_case_type_detail) AS "otherCaseTypeDetail",
                coalesce(a.care_level, r.care_level) AS "careLevel",
                a.status AS "admissionStatus",
                coalesce(a.resident_id, c.resident_id) AS "residentId",
                r.resident_number AS "residentNumber",
                coalesce(r.full_name, a.applicant_name) AS "residentName"
         FROM resident_cases c
         LEFT JOIN admissions a ON a.id = c.admission_id
         LEFT JOIN residents r ON r.id = coalesce(a.resident_id, c.resident_id)
         JOIN staff_accounts s ON s.id = c.assigned_to
         WHERE c.id = $1`,
        [caseId.data],
      ),
      getDatabasePool().query(
        `SELECT id, full_name AS "fullName", relationship,
                contact_number AS "contactNumber", address, contact_status AS "contactStatus",
                last_contact_at AS "lastContactAt", notes
         FROM resident_case_relatives
         WHERE case_id = $1
         ORDER BY created_at, full_name`,
        [caseId.data],
      ),
      getDatabasePool().query(
        `SELECT cr.id, cr.category, cr.category_other_detail AS "categoryOtherDetail",
                cr.details, cr.outcome, cr.recorded_at AS "recordedAt",
                s.full_name AS "recordedBy"
         FROM resident_case_records cr
         JOIN staff_accounts s ON s.id = cr.recorded_by
         WHERE cr.case_id = $1
         ORDER BY cr.recorded_at DESC`,
        [caseId.data],
      ),
      getDatabasePool().query(
        `SELECT cc.id, cc.summary, cc.changed_fields AS "changedFields",
                cc.changed_at AS "changedAt", s.full_name AS "changedBy"
         FROM resident_case_changes cc
         JOIN staff_accounts s ON s.id = cc.changed_by
         WHERE cc.case_id = $1
         ORDER BY cc.changed_at DESC`,
        [caseId.data],
      ),
    ])

    if (!caseResult.rows[0]) {
      response.status(404).json({ error: 'Case record not found.' })
      return
    }

    response.status(200).json({
      caseRecord: caseResult.rows[0],
      relatives: relatives.rows,
      history: history.rows,
      changes: changes.rows,
    })
  } catch (error) {
    console.error('Case record detail request failed.', error)
    response.status(503).json({ error: 'The case record is temporarily unavailable.' })
  }
})

router.patch('/case-records/:caseId', requireRoles('admin', 'social_worker'), async (request, response) => {
  const caseId = parseUuid(request.params.caseId)
  const parsed = caseManagementUpdateSchema.safeParse(request.body)

  if (!caseId.success || !parsed.success) {
    response.status(400).json({
      error: 'Check the case details and try again.',
      fields: parsed.success ? undefined : parsed.error.flatten().fieldErrors,
    })
    return
  }

  if (!request.auth) {
    response.status(401).json({ error: 'Authentication is required.' })
    return
  }

  const client = await getDatabasePool().connect()
  let transactionOpen = false

  try {
    const values = parsed.data
    await client.query('BEGIN')
    transactionOpen = true

    const currentResult = await client.query(
      `SELECT c.id, c.admission_id AS "admissionId", c.resident_id AS "residentId",
              c.status, c.assigned_to AS "assignedTo",
              c.family_tracing_date::text AS "familyTracingDate",
              c.living_situation AS "livingSituation", c.place_found AS "placeFound",
              c.circumstances, c.findings,
              coalesce(a.case_type, r.case_type) AS "caseType",
              coalesce(a.other_case_type_detail, r.other_case_type_detail) AS "otherCaseTypeDetail"
       FROM resident_cases c
       LEFT JOIN admissions a ON a.id = c.admission_id
       LEFT JOIN residents r ON r.id = coalesce(a.resident_id, c.resident_id)
       WHERE c.id = $1
       FOR UPDATE OF c`,
      [caseId.data],
    )

    const current = currentResult.rows[0]
    if (!current) {
      await client.query('ROLLBACK')
      transactionOpen = false
      response.status(404).json({ error: 'Case record not found.' })
      return
    }

    if (values.assignedTo) {
      const assignee = await client.query(
        `SELECT id FROM staff_accounts
         WHERE id = $1 AND role_key IN ('social_worker', 'admin') AND status = 'active'`,
        [values.assignedTo],
      )
      if (!assignee.rows[0]) {
        await client.query('ROLLBACK')
        transactionOpen = false
        response.status(400).json({ error: 'Choose an active case manager for this record.' })
        return
      }
    }

    if (values.caseType !== undefined) {
      const otherDetail = values.caseType === 'other' ? values.otherCaseTypeDetail : null
      if (current.admissionId) {
        await client.query(
          `UPDATE admissions
           SET case_type = $2, other_case_type_detail = $3
           WHERE id = $1`,
          [current.admissionId, values.caseType, otherDetail],
        )
      }

      const residentId = current.residentId
      if (residentId) {
        await client.query(
          `UPDATE residents
           SET case_type = $2, other_case_type_detail = $3, updated_at = now()
           WHERE id = $1`,
          [residentId, values.caseType, otherDetail],
        )
      }
    }

    const result = await client.query(
      `UPDATE resident_cases
       SET status = coalesce($2, status),
           assigned_to = coalesce($3, assigned_to),
           assigned_at = CASE WHEN $3::uuid IS NULL THEN assigned_at ELSE now() END,
           family_tracing_date = CASE WHEN $4::boolean THEN $5::date ELSE family_tracing_date END,
           living_situation = CASE WHEN $6::boolean THEN $7::text ELSE living_situation END,
           place_found = CASE WHEN $8::boolean THEN $9::text ELSE place_found END,
           circumstances = CASE WHEN $10::boolean THEN $11::text ELSE circumstances END,
           findings = CASE WHEN $12::boolean THEN $13::text ELSE findings END,
           completed_at = CASE
             WHEN coalesce($2, status) = 'completed' THEN coalesce(completed_at, now())
             ELSE NULL
           END,
           updated_at = now()
       WHERE id = $1
       RETURNING id, status, assigned_to AS "assignedTo", assigned_at AS "assignedAt",
                 family_tracing_date AS "familyTracingDate", completed_at AS "completedAt",
                 living_situation AS "livingSituation", place_found AS "placeFound",
                 circumstances, findings`,
      [
        caseId.data,
        values.status ?? null,
        values.assignedTo ?? null,
        Object.hasOwn(values, 'familyTracingDate'),
        values.familyTracingDate ?? null,
        Object.hasOwn(values, 'livingSituation'),
        values.livingSituation ?? null,
        Object.hasOwn(values, 'placeFound'),
        values.placeFound ?? null,
        Object.hasOwn(values, 'circumstances'),
        values.circumstances ?? null,
        Object.hasOwn(values, 'findings'),
        values.findings ?? null,
      ],
    )

    if (!result.rows[0]) {
      await client.query('ROLLBACK')
      transactionOpen = false
      response.status(404).json({ error: 'Case record not found.' })
      return
    }

    const changedFields: string[] = []
    const fieldChanges: Array<[keyof typeof values, string, string | null]> = [
      ['status', 'Status', current.status],
      ['assignedTo', 'Assigned social worker', current.assignedTo],
      ['caseType', 'Case type', current.caseType],
      ['familyTracingDate', 'Family tracing date', current.familyTracingDate],
      ['livingSituation', 'Living situation', current.livingSituation],
      ['placeFound', 'Place found', current.placeFound],
      ['circumstances', 'Circumstances', current.circumstances],
      ['findings', 'Social worker findings', current.findings],
    ]

    for (const [field, label, previousValue] of fieldChanges) {
      const nextValue = values[field]
      if (nextValue !== undefined && String(nextValue ?? '') !== String(previousValue ?? '')) {
        changedFields.push(label)
      }
    }

    if (
      values.caseType === 'other' &&
      String(values.otherCaseTypeDetail ?? '') !== String(current.otherCaseTypeDetail ?? '')
    ) {
      changedFields.push('Other case type detail')
    }

    if (changedFields.length > 0) {
      const summary =
        values.status === 'completed' && current.status !== 'completed'
          ? 'Case marked as completed'
          : `Updated ${changedFields.join(', ').toLocaleLowerCase()}`
      await client.query(
        `INSERT INTO resident_case_changes (id, case_id, changed_by, summary, changed_fields)
         VALUES ($1, $2, $3, $4, $5)`,
        [randomUUID(), caseId.data, request.auth.accountId, summary, changedFields],
      )
    }

    await client.query('COMMIT')
    transactionOpen = false
    response.status(200).json({ caseRecord: result.rows[0] })
  } catch (error) {
    if (transactionOpen) {
      await client.query('ROLLBACK')
    }
    console.error('Case record update failed.', error)
    response.status(503).json({ error: 'The case record could not be updated right now.' })
  } finally {
    client.release()
  }
})

router.post('/case-records/:caseId/relatives', requireRoles('admin', 'social_worker'), async (request, response) => {
  const caseId = parseUuid(request.params.caseId)
  const parsed = caseRelativeSchema.safeParse(request.body)

  if (!caseId.success || !parsed.success || !request.auth) {
    response.status(400).json({
      error: 'Check the relative details and try again.',
      fields: parsed.success ? undefined : parsed.error.flatten().fieldErrors,
    })
    return
  }

  try {
    const result = await getDatabasePool().query(
      `INSERT INTO resident_case_relatives (
         id, case_id, full_name, relationship, contact_number, address,
         contact_status, last_contact_at, notes, created_by
       )
       SELECT $1, c.id, $3, $4, $5, $6, $7, $8::date, $9, $10
       FROM resident_cases c
       WHERE c.id = $2
       RETURNING id, full_name AS "fullName", relationship,
                 contact_number AS "contactNumber", address,
                 contact_status AS "contactStatus",
                 last_contact_at AS "lastContactAt", notes`,
      [
        randomUUID(),
        caseId.data,
        parsed.data.fullName,
        parsed.data.relationship,
        parsed.data.contactNumber,
        parsed.data.address,
        parsed.data.contactStatus,
        parsed.data.lastContactDate,
        parsed.data.notes,
        request.auth.accountId,
      ],
    )

    if (!result.rows[0]) {
      response.status(404).json({ error: 'Case record not found.' })
      return
    }
    response.status(201).json({ relative: result.rows[0] })
  } catch (error) {
    console.error('Case relative creation failed.', error)
    response.status(503).json({ error: 'The relative could not be added right now.' })
  }
})

router.patch('/case-records/:caseId/relatives/:relativeId', requireRoles('admin', 'social_worker'), async (request, response) => {
  const caseId = parseUuid(request.params.caseId)
  const relativeId = parseUuid(request.params.relativeId)
  const parsed = caseRelativeStatusSchema.safeParse(request.body)

  if (!caseId.success || !relativeId.success || !parsed.success) {
    response.status(400).json({ error: 'Check the relative contact status and try again.' })
    return
  }

  try {
    const result = await getDatabasePool().query(
      `UPDATE resident_case_relatives
       SET contact_status = $3, last_contact_at = $4::date
       WHERE id = $1 AND case_id = $2
       RETURNING id, contact_status AS "contactStatus", last_contact_at AS "lastContactAt"`,
      [relativeId.data, caseId.data, parsed.data.contactStatus, parsed.data.lastContactDate],
    )
    if (!result.rows[0]) {
      response.status(404).json({ error: 'Case relative not found.' })
      return
    }
    response.status(200).json({ relative: result.rows[0] })
  } catch (error) {
    console.error('Case relative update failed.', error)
    response.status(503).json({ error: 'The relative contact status could not be updated.' })
  }
})

router.post('/case-records/:caseId/history', requireRoles('admin', 'social_worker'), async (request, response) => {
  const caseId = parseUuid(request.params.caseId)
  const parsed = caseRecordSchema.safeParse(request.body)

  if (!caseId.success || !parsed.success || !request.auth) {
    response.status(400).json({
      error: 'Check the case history entry and try again.',
      fields: parsed.success ? undefined : parsed.error.flatten().fieldErrors,
    })
    return
  }

  try {
    const result = await getDatabasePool().query(
      `INSERT INTO resident_case_records (
         id, resident_id, admission_id, case_id, category, category_other_detail,
         details, outcome, recorded_by
       )
       SELECT $1, coalesce(a.resident_id, c.resident_id), c.admission_id, c.id, $3, $4, $5, $6, $7
       FROM resident_cases c
       LEFT JOIN admissions a ON a.id = c.admission_id
       WHERE c.id = $2
       RETURNING id, category, category_other_detail AS "categoryOtherDetail",
                 details, outcome, recorded_at AS "recordedAt"`,
      [
        randomUUID(),
        caseId.data,
        parsed.data.category,
        parsed.data.categoryOtherDetail,
        parsed.data.details,
        parsed.data.outcome,
        request.auth.accountId,
      ],
    )

    if (!result.rows[0]) {
      response.status(404).json({ error: 'Case record not found.' })
      return
    }
    response.status(201).json({ historyEntry: result.rows[0] })
  } catch (error) {
    console.error('Case history entry creation failed.', error)
    response.status(503).json({ error: 'The case history entry could not be saved.' })
  }
})

router.get('/rooms', requireRoles('admin', 'social_worker', 'nurse'), async (_request, response) => {
  try {
    const [roomsResult, assignmentResult] = await Promise.all([
      getDatabasePool().query<RoomRow>(
      `SELECT r.id, r.room_code AS "roomCode", r.location, r.capacity,
              r.resident_sex AS "residentSex", r.active, r.notes,
              count(a.id) FILTER (WHERE a.resident_id IS NOT NULL)::int AS occupied,
              count(a.id) FILTER (WHERE a.admission_id IS NOT NULL)::int AS reserved
       FROM rooms r
       LEFT JOIN room_assignments a
         ON a.room_id = r.id AND a.released_at IS NULL
       GROUP BY r.id
       ORDER BY r.room_code`,
      ),
      getDatabasePool().query<RoomAssignmentSummaryRow>(
        `SELECT a.room_id AS "roomId", a.id AS "assignmentId",
                a.assigned_at AS "assignedAt",
                r.id AS "residentId", r.resident_number AS "residentNumber",
                r.full_name AS "fullName", r.care_level AS "careLevel",
                ad.id AS "admissionId", ad.admission_number AS "admissionNumber",
                ad.applicant_name AS "applicantName"
         FROM room_assignments a
         LEFT JOIN residents r ON r.id = a.resident_id
         LEFT JOIN admissions ad ON ad.id = a.admission_id
         WHERE a.released_at IS NULL
         ORDER BY a.assigned_at, coalesce(r.full_name, ad.applicant_name)`,
      ),
    ])

    response.status(200).json({
      rooms: roomsResult.rows.map((room) => {
        const assignments = assignmentResult.rows.filter((assignment) => assignment.roomId === room.id)
        const occupants = assignments
          .filter((assignment) => assignment.residentId !== null)
          .map((assignment) => ({
            id: assignment.assignmentId,
            residentId: assignment.residentId,
            residentNumber: assignment.residentNumber,
            fullName: assignment.fullName,
            careLevel: assignment.careLevel,
            assignedAt: assignment.assignedAt,
          }))
        const reservations = assignments
          .filter((assignment) => assignment.admissionId !== null)
          .map((assignment) => ({
            id: assignment.assignmentId,
            admissionId: assignment.admissionId,
            admissionNumber: assignment.admissionNumber,
            applicantName: assignment.applicantName,
          }))

        return {
          ...room,
          occupants,
          reservations,
          available: room.active
            ? Math.max(0, room.capacity - room.occupied - (room.reserved ?? 0))
            : 0,
        }
      }),
    })
  } catch (error) {
    console.error('Room directory request failed.', error)
    response.status(503).json({ error: 'Room availability is temporarily unavailable.' })
  }
})

router.get('/rooms/eligible-residents', requireRoles('admin', 'social_worker'), async (_request, response) => {
  try {
    const result = await getDatabasePool().query<RoomResidentRow>(
      `SELECT r.id, r.resident_number AS "residentNumber", r.full_name AS "fullName",
              r.sex, r.care_level AS "careLevel",
              assignment.room_id AS "roomId", room.room_code AS "roomCode"
       FROM residents r
       LEFT JOIN LATERAL (
         SELECT room_id
         FROM room_assignments
         WHERE resident_id = r.id AND released_at IS NULL
         ORDER BY assigned_at DESC
         LIMIT 1
       ) assignment ON true
       LEFT JOIN rooms room ON room.id = assignment.room_id
       WHERE r.status = 'active'
       ORDER BY r.full_name`,
    )
    response.status(200).json({ residents: result.rows })
  } catch (error) {
    console.error('Room assignment resident list request failed.', error)
    response.status(503).json({ error: 'Resident placement options are temporarily unavailable.' })
  }
})

router.get('/rooms/:roomId', requireRoles('admin', 'social_worker', 'nurse'), async (request, response) => {
  const roomId = parseUuid(request.params.roomId)

  if (!roomId.success) {
    response.status(400).json({ error: 'Choose a valid room.' })
    return
  }

  try {
    const [roomResult, currentResult, pastResult] = await Promise.all([
      getDatabasePool().query<RoomRow>(
        `SELECT r.id, r.room_code AS "roomCode", r.location, r.capacity,
                r.resident_sex AS "residentSex", r.active, r.notes,
                count(a.id) FILTER (WHERE a.resident_id IS NOT NULL)::int AS occupied,
                count(a.id) FILTER (WHERE a.admission_id IS NOT NULL)::int AS reserved
         FROM rooms r
         LEFT JOIN room_assignments a
           ON a.room_id = r.id AND a.released_at IS NULL
         WHERE r.id = $1
         GROUP BY r.id`,
        [roomId.data],
      ),
      getDatabasePool().query<RoomAssignmentSummaryRow>(
        `SELECT a.room_id AS "roomId", a.id AS "assignmentId",
                a.assigned_at AS "assignedAt",
                r.id AS "residentId", r.resident_number AS "residentNumber",
                r.full_name AS "fullName", r.care_level AS "careLevel",
                ad.id AS "admissionId", ad.admission_number AS "admissionNumber",
                ad.applicant_name AS "applicantName"
         FROM room_assignments a
         LEFT JOIN residents r ON r.id = a.resident_id
         LEFT JOIN admissions ad ON ad.id = a.admission_id
         WHERE a.room_id = $1 AND a.released_at IS NULL
         ORDER BY a.assigned_at, coalesce(r.full_name, ad.applicant_name)`,
        [roomId.data],
      ),
      getDatabasePool().query<RoomHistoryRow>(
        `SELECT a.id, r.id AS "residentId", r.resident_number AS "residentNumber",
                r.full_name AS "fullName", r.care_level AS "careLevel",
                a.assigned_at AS "assignedAt", a.released_at AS "releasedAt",
                a.release_reason AS "releaseReason"
         FROM room_assignments a
         JOIN residents r ON r.id = a.resident_id
         WHERE a.room_id = $1 AND a.released_at IS NOT NULL
         ORDER BY a.released_at DESC, r.full_name`,
        [roomId.data],
      ),
    ])
    const room = roomResult.rows[0]

    if (!room) {
      response.status(404).json({ error: 'Room not found.' })
      return
    }

    const currentOccupants = currentResult.rows
      .filter((assignment) => assignment.residentId !== null)
      .map((assignment) => ({
        id: assignment.assignmentId,
        residentId: assignment.residentId,
        residentNumber: assignment.residentNumber,
        fullName: assignment.fullName,
        careLevel: assignment.careLevel,
        assignedAt: assignment.assignedAt,
      }))
    const reservations = currentResult.rows
      .filter((assignment) => assignment.admissionId !== null)
      .map((assignment) => ({
        id: assignment.assignmentId,
        admissionId: assignment.admissionId,
        admissionNumber: assignment.admissionNumber,
        applicantName: assignment.applicantName,
      }))

    response.status(200).json({
      room: {
        ...room,
        available: room.active
          ? Math.max(0, room.capacity - room.occupied - (room.reserved ?? 0))
          : 0,
        occupants: currentOccupants,
        reservations,
      },
      currentOccupants,
      reservations,
      pastOccupants: pastResult.rows,
    })
  } catch (error) {
    console.error('Room record request failed.', error)
    response.status(503).json({ error: 'The room record is temporarily unavailable.' })
  }
})

router.post('/rooms', requireRoles('admin'), async (request, response) => {
  const parsed = roomInputSchema.safeParse(request.body)

  if (!parsed.success) {
    response.status(400).json({ error: 'Check the room details and try again.' })
    return
  }

  try {
    const result = await getDatabasePool().query<RoomRow>(
      `INSERT INTO rooms (id, room_code, location, capacity, resident_sex, active, notes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, room_code AS "roomCode", location, capacity,
                 resident_sex AS "residentSex", active, notes,
                 0::int AS occupied, 0::int AS reserved`,
      [
        randomUUID(),
        parsed.data.roomCode,
        parsed.data.location,
        parsed.data.capacity,
        parsed.data.residentSex,
        parsed.data.active,
        parsed.data.notes,
        request.auth?.accountId,
      ],
    )

    const room = result.rows[0]
    response.status(201).json({
      room: {
        ...room,
        reserved: 0,
        occupants: [],
        reservations: [],
        available: room.active ? room.capacity : 0,
      },
    })
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === '23505') {
      response.status(409).json({ error: 'A room with this number already exists.' })
      return
    }

    console.error('Room creation failed.', error)
    response.status(503).json({ error: 'The room could not be created right now.' })
  }
})

router.patch('/rooms/:roomId', requireRoles('admin'), async (request, response) => {
  const roomId = parseUuid(request.params.roomId)
  const parsed = roomInputSchema.safeParse(request.body)

  if (!roomId.success || !parsed.success) {
    response.status(400).json({ error: 'Check the room details and try again.' })
    return
  }

  try {
    const result = await getDatabasePool().query(
      `UPDATE rooms r
       SET room_code = $1, location = $2, capacity = $3,
           resident_sex = $4, active = $5, notes = $6
       WHERE r.id = $7
         AND $3 >= (
           SELECT count(*) FROM room_assignments a
           WHERE a.room_id = r.id AND a.released_at IS NULL
         )
         AND ($5 OR NOT EXISTS (
           SELECT 1 FROM room_assignments a
           WHERE a.room_id = r.id AND a.released_at IS NULL
         ))
         AND (
           $4 = 'any'
           OR NOT EXISTS (
             SELECT 1 FROM room_assignments a
             LEFT JOIN residents resident ON resident.id = a.resident_id
             LEFT JOIN admissions admission ON admission.id = a.admission_id
             WHERE a.room_id = r.id AND a.released_at IS NULL
               AND coalesce(resident.sex, admission.sex) <> $4
           )
         )
       RETURNING id, room_code AS "roomCode", location, capacity,
                 resident_sex AS "residentSex", active, notes`,
      [
        parsed.data.roomCode,
        parsed.data.location,
        parsed.data.capacity,
        parsed.data.residentSex,
        parsed.data.active,
        parsed.data.notes,
        roomId.data,
      ],
    )

    if (!result.rows[0]) {
      response.status(409).json({
        error: 'Room not found, over capacity, occupied with incompatible residents, or still assigned.',
      })
      return
    }

    response.status(200).json({ updated: true })
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === '23505') {
      response.status(409).json({ error: 'A room with this number already exists.' })
      return
    }

    console.error('Room update failed.', error)
    response.status(503).json({ error: 'The room could not be updated right now.' })
  }
})

router.patch('/rooms/:roomId/status', requireRoles('admin'), async (request, response) => {
  const roomId = parseUuid(request.params.roomId)
  const parsed = roomStatusSchema.safeParse(request.body)

  if (!roomId.success || !parsed.success) {
    response.status(400).json({ error: 'Choose a valid room status.' })
    return
  }

  try {
    const result = await getDatabasePool().query(
      `UPDATE rooms r
       SET active = $1
       WHERE r.id = $2
         AND ($1 OR NOT EXISTS (
           SELECT 1 FROM room_assignments a
           WHERE a.room_id = r.id AND a.released_at IS NULL
         ))
       RETURNING r.id`,
      [parsed.data.active, roomId.data],
    )

    if (result.rowCount === 0) {
      response.status(409).json({ error: 'Room not found or still has assigned residents.' })
      return
    }

    response.status(200).json({ active: parsed.data.active })
  } catch (error) {
    console.error('Room status update failed.', error)
    response.status(503).json({ error: 'The room status could not be updated right now.' })
  }
})

router.put(
  '/admissions/:admissionId/room',
  requireRoles('admin', 'social_worker'),
  async (request, response) => {
    const admissionId = parseUuid(request.params.admissionId)
    const parsed = z.object({ roomId: z.string().uuid() }).strict().safeParse(request.body)

    if (!admissionId.success || !parsed.success || !request.auth) {
      response.status(400).json({ error: 'Choose a valid room for this application.' })
      return
    }

    try {
      const assignment = await transaction(async (client) => {
        const admissionResult = await client.query<{
          sex: 'female' | 'male' | 'unknown'
          status: string
        }>(
          'SELECT sex, status FROM admissions WHERE id = $1 FOR UPDATE',
          [admissionId.data],
        )
        const admission = admissionResult.rows[0]

        if (!admission || admission.status !== 'in_progress') {
          return null
        }

        const previous = await client.query<{ id: string; room_id: string }>(
          `SELECT id, room_id FROM room_assignments
           WHERE admission_id = $1 AND released_at IS NULL`,
          [admissionId.data],
        )
        const roomIds = [...new Set([parsed.data.roomId, ...previous.rows.map((row) => row.room_id)])]
        await client.query(
          'SELECT id FROM rooms WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
          [roomIds],
        )

        const roomResult = await client.query<RoomRow>(
          `SELECT id, room_code AS "roomCode", location, capacity,
                  resident_sex AS "residentSex", active,
                  (SELECT count(*)::int FROM room_assignments a
                   WHERE a.room_id = r.id AND a.released_at IS NULL) AS occupied
           FROM rooms r
           WHERE id = $1`,
          [parsed.data.roomId],
        )
        const room = roomResult.rows[0]

        if (
          !room ||
          !room.active ||
          (room.residentSex !== 'any' && room.residentSex !== admission.sex) ||
          room.occupied >= room.capacity
        ) {
          return false
        }

        await client.query(
          `UPDATE room_assignments SET released_at = now()
           WHERE admission_id = $1 AND released_at IS NULL`,
          [admissionId.data],
        )
        const inserted = await client.query(
          `INSERT INTO room_assignments (id, room_id, admission_id, assigned_by)
           VALUES ($1, $2, $3, $4)
           RETURNING id, room_id AS "roomId", assigned_at AS "assignedAt"`,
          [randomUUID(), parsed.data.roomId, admissionId.data, request.auth?.accountId],
        )

        return inserted.rows[0]
      })

      if (assignment === null) {
        response.status(404).json({ error: 'Open admission application not found.' })
        return
      }

      if (assignment === false) {
        response.status(409).json({ error: 'The selected room is unavailable or not suitable.' })
        return
      }

      response.status(200).json({ assignment })
    } catch (error) {
      console.error('Admission room assignment failed.', error)
      response.status(503).json({ error: 'The room assignment could not be saved right now.' })
    }
  },
)

router.get(
  '/residents/:residentId/room-history',
  requireRoles('admin', 'social_worker', 'nurse'),
  async (request, response) => {
    const residentId = parseUuid(request.params.residentId)

    if (!residentId.success) {
      response.status(400).json({ error: 'Choose a valid resident.' })
      return
    }

    try {
      const result = await getDatabasePool().query(
        `SELECT a.id, a.room_id AS "roomId", r.room_code AS "roomCode",
                r.location, a.assigned_at AS "assignedAt", a.released_at AS "releasedAt",
                a.notes
         FROM room_assignments a
         JOIN rooms r ON r.id = a.room_id
         WHERE a.resident_id = $1
         ORDER BY a.assigned_at DESC`,
        [residentId.data],
      )
      response.status(200).json({ assignments: result.rows })
    } catch (error) {
      console.error('Resident room history request failed.', error)
      response.status(503).json({ error: 'Room history is temporarily unavailable.' })
    }
  },
)

router.put(
  '/residents/:residentId/room-assignment',
  requireRoles('admin', 'social_worker'),
  async (request, response) => {
    const residentId = parseUuid(request.params.residentId)
    const parsed = roomAssignmentSchema.safeParse(request.body)

    if (!residentId.success || !parsed.success || !request.auth) {
      response.status(400).json({ error: 'Choose a valid room for this resident.' })
      return
    }

    const staffId = request.auth.accountId
    const requestedMovementReason =
      parsed.data.reason === 'other'
        ? parsed.data.reasonOtherDetail
        : parsed.data.reason?.replaceAll('_', ' ') ?? null

    try {
      const assignment = await transaction(async (client) => {
        const dateResult = await client.query<{ today: string }>(
          'SELECT current_date::text AS today',
        )
        const effectiveDate = parsed.data.effectiveDate ?? dateResult.rows[0].today

        if (effectiveDate !== dateResult.rows[0].today) {
          return 'invalid_effective_date' as const
        }

        const residentResult = await client.query<{ sex: 'female' | 'male' | 'unknown' }>(
          `SELECT sex FROM residents WHERE id = $1 AND status = 'active' FOR UPDATE`,
          [residentId.data],
        )
        const resident = residentResult.rows[0]

        if (!resident) return null

        const previous = await client.query<{ id: string; room_id: string }>(
          `SELECT id, room_id FROM room_assignments
           WHERE resident_id = $1 AND released_at IS NULL`,
          [residentId.data],
        )
        const roomIds = [...new Set([parsed.data.roomId, ...previous.rows.map((row) => row.room_id)])]
        await client.query(
          'SELECT id FROM rooms WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
          [roomIds],
        )

        if (previous.rows[0]?.room_id === parsed.data.roomId) {
          return { id: previous.rows[0].id, roomId: parsed.data.roomId }
        }
        const movementReason =
          requestedMovementReason ?? (previous.rows.length > 0 ? 'transfer' : 'placement')

        const roomResult = await client.query<RoomRow>(
          `SELECT id, room_code AS "roomCode", location, capacity,
                  resident_sex AS "residentSex", active,
                  (SELECT count(*)::int FROM room_assignments a
                   WHERE a.room_id = r.id AND a.released_at IS NULL) AS occupied
           FROM rooms r WHERE r.id = $1`,
          [parsed.data.roomId],
        )
        const room = roomResult.rows[0]

        if (
          !room ||
          !room.active ||
          (room.residentSex !== 'any' && room.residentSex !== resident.sex) ||
          room.occupied >= room.capacity
        ) {
          return 'room_unavailable' as const
        }

        await client.query(
          `UPDATE room_assignments
           SET released_at = now(), release_reason = $2
           WHERE resident_id = $1 AND released_at IS NULL`,
          [residentId.data, movementReason],
        )
        const inserted = await client.query(
          `INSERT INTO room_assignments (id, room_id, resident_id, assigned_by, notes)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, room_id AS "roomId", assigned_at AS "assignedAt"`,
          [randomUUID(), parsed.data.roomId, residentId.data, staffId, movementReason],
        )
        return inserted.rows[0]
      })

      if (assignment === null) {
        response.status(404).json({ error: 'Active resident record not found.' })
        return
      }

      if (assignment === 'invalid_effective_date') {
        response.status(400).json({ error: 'Room moves take effect today and cannot be scheduled.' })
        return
      }

      if (assignment === 'room_unavailable') {
        response.status(409).json({ error: 'The selected room is unavailable or not suitable.' })
        return
      }

      response.status(200).json({ assignment })
    } catch (error) {
      console.error('Resident room assignment failed.', error)
      response.status(503).json({ error: 'The room assignment could not be saved right now.' })
    }
  },
)

router.put(
  '/admissions/:admissionId/health',
  requireRoles('admin', 'nurse'),
  async (request, response) => {
    const admissionId = parseUuid(request.params.admissionId)
    const parsed = healthInputSchema.safeParse(request.body)

    if (!admissionId.success || !parsed.success || !request.auth) {
      response.status(400).json({
        error: 'Please check the health assessment details and try again.',
        fields: parsed.success ? undefined : parsed.error.flatten().fieldErrors,
      })
      return
    }

    try {
      const result = await getDatabasePool().query(
        `INSERT INTO health_assessments (
           id, admission_id, assessed_by, blood_pressure, temperature_c,
           pulse_bpm, oxygen_saturation, medical_history, allergies,
           current_medications, mobility_notes, assessment_notes
         )
         SELECT $1, a.id, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11
         FROM admissions a
         WHERE a.id = $12 AND a.status = 'in_progress'
         ON CONFLICT (admission_id) WHERE admission_id IS NOT NULL
         DO UPDATE SET
           assessed_by = EXCLUDED.assessed_by,
           assessed_at = now(),
           blood_pressure = EXCLUDED.blood_pressure,
           temperature_c = EXCLUDED.temperature_c,
           pulse_bpm = EXCLUDED.pulse_bpm,
           oxygen_saturation = EXCLUDED.oxygen_saturation,
           medical_history = EXCLUDED.medical_history,
           allergies = EXCLUDED.allergies,
           current_medications = EXCLUDED.current_medications,
           mobility_notes = EXCLUDED.mobility_notes,
           assessment_notes = EXCLUDED.assessment_notes
         RETURNING id, assessed_at AS "assessedAt"`,
        [
          randomUUID(),
          request.auth.accountId,
          parsed.data.bloodPressure,
          parsed.data.temperatureC,
          parsed.data.pulseBpm,
          parsed.data.oxygenSaturation,
          parsed.data.medicalHistory,
          parsed.data.allergies,
          parsed.data.currentMedications,
          parsed.data.mobilityNotes,
          parsed.data.assessmentNotes,
          admissionId.data,
        ],
      )

      if (!result.rows[0]) {
        response.status(404).json({ error: 'Open admission application not found.' })
        return
      }

      response.status(200).json({ assessment: result.rows[0] })
    } catch (error) {
      console.error('Admission health assessment save failed.', error)
      response.status(503).json({ error: 'The health assessment could not be saved right now.' })
    }
  },
)

router.get(
  '/admissions/:admissionId/health',
  requireRoles('admin', 'social_worker', 'nurse'),
  async (request, response) => {
    const admissionId = parseUuid(request.params.admissionId)

    if (!admissionId.success) {
      response.status(400).json({ error: 'Choose a valid admission application.' })
      return
    }

    try {
      const result = await getDatabasePool().query(
        `SELECT id, assessed_at AS "assessedAt", blood_pressure AS "bloodPressure",
                temperature_c AS "temperatureC", pulse_bpm AS "pulseBpm",
                oxygen_saturation AS "oxygenSaturation", medical_history AS "medicalHistory",
                allergies, current_medications AS "currentMedications",
                mobility_notes AS "mobilityNotes", assessment_notes AS "assessmentNotes"
         FROM health_assessments WHERE admission_id = $1`,
        [admissionId.data],
      )
      response.status(200).json({ assessment: result.rows[0] ?? null })
    } catch (error) {
      console.error('Admission health assessment request failed.', error)
      response.status(503).json({ error: 'The health assessment is temporarily unavailable.' })
    }
  },
)

router.post(
  '/admissions/:admissionId/complete',
  requireRoles('admin', 'social_worker'),
  async (request, response) => {
    const admissionId = parseUuid(request.params.admissionId)

    if (!admissionId.success || !request.auth) {
      response.status(400).json({ error: 'Choose a valid admission application.' })
      return
    }

    const staffId = request.auth.accountId

    try {
      const completed = await transaction(async (client) => {
        const result = await client.query<{
          applicant_name: string
          name_status: string
          sex: string
          birth_date: string | null
          birth_date_estimated: boolean
          estimated_age: number | null
          birthplace: string | null
          home_address: string | null
          case_type: string | null
          other_case_type_detail: string | null
          care_level: string | null
          status: string
        }>(
          `SELECT applicant_name, name_status, sex, birth_date::text,
                  birth_date_estimated, estimated_age, birthplace, home_address,
                  case_type, other_case_type_detail, care_level, status
           FROM admissions WHERE id = $1 FOR UPDATE`,
          [admissionId.data],
        )
        const admission = result.rows[0]

        if (!admission || admission.status !== 'in_progress') {
          return null
        }

        if (!admission.case_type || !admission.care_level) {
          return 'incomplete'
        }

        if (
          (!admission.birth_date && admission.estimated_age === null) ||
          !admission.birthplace?.trim() ||
          !admission.home_address?.trim()
        ) {
          return 'personal-info'
        }

        const assessment = await client.query(
          'SELECT id FROM health_assessments WHERE admission_id = $1',
          [admissionId.data],
        )
        const roomAssignment = await client.query<{ id: string; room_id: string }>(
          `SELECT id, room_id FROM room_assignments
           WHERE admission_id = $1 AND released_at IS NULL`,
          [admissionId.data],
        )
        const faceEnrollment = await client.query(
          `SELECT id FROM resident_face_enrollments
           WHERE admission_id = $1 AND revoked_at IS NULL`,
          [admissionId.data],
        )

        if (!assessment.rows[0] || !roomAssignment.rows[0] || !faceEnrollment.rows[0]) {
          return 'steps'
        }

        const residentId = randomUUID()
        const residentNumberResult = await client.query<{ resident_number: string }>(
          `INSERT INTO residents (
             id, resident_number, full_name, name_status, sex, birth_date,
             birth_date_estimated, estimated_age, case_type, other_case_type_detail, care_level,
             admission_date, birthplace, home_address, contact_number,
             emergency_contact_name, emergency_contact_relationship,
             emergency_contact_number, created_by, updated_by
           )
           SELECT $1, 'RES-' || lpad(nextval('resident_number_seq')::text, 6, '0'),
                  applicant_name, name_status, sex, birth_date,
                  birth_date_estimated, estimated_age, case_type, other_case_type_detail, care_level,
                  referral_date, birthplace, home_address, contact_number,
                  emergency_contact_name, emergency_contact_relationship,
                  emergency_contact_number, $2, $2
           FROM admissions WHERE id = $3
           RETURNING resident_number`,
          [residentId, staffId, admissionId.data],
        )

        await client.query(
          `UPDATE room_assignments SET resident_id = $1, admission_id = NULL
           WHERE id = $2`,
          [residentId, roomAssignment.rows[0].id],
        )
        await client.query(
          `UPDATE health_assessments SET resident_id = $1, admission_id = NULL
           WHERE admission_id = $2`,
          [residentId, admissionId.data],
        )
        await client.query(
          `UPDATE resident_face_enrollments SET resident_id = $1, admission_id = NULL
           WHERE admission_id = $2`,
          [residentId, admissionId.data],
        )
        await client.query(
          `UPDATE resident_documents SET resident_id = $1, admission_id = NULL
           WHERE admission_id = $2`,
          [residentId, admissionId.data],
        )
        const qrPayload = `knm:${randomBytes(32).toString('base64url')}`
        const qrTokenHash = createHash('sha256').update(qrPayload).digest()
        await client.query(
          `INSERT INTO resident_qr_credentials (id, resident_id, token_hash, issued_by)
           VALUES ($1, $2, $3, $4)`,
          [randomUUID(), residentId, qrTokenHash, staffId],
        )
        await client.query(
          `INSERT INTO resident_case_records (
             id, resident_id, admission_id, case_id, category, details, recorded_by
           )
           SELECT $1, $2, $3, $3, 'intake', reason, $4 FROM admissions WHERE id = $3`,
          [randomUUID(), residentId, admissionId.data, staffId],
        )
        await client.query(
          `UPDATE admissions
           SET resident_id = $1, status = 'admitted', admitted_at = now(),
               closed_at = now(), updated_by = $2, updated_at = now()
           WHERE id = $3`,
          [residentId, staffId, admissionId.data],
        )

        return {
          id: residentId,
          residentNumber: residentNumberResult.rows[0].resident_number,
          qrPayload,
        }
      })

      if (completed === null) {
        response.status(404).json({ error: 'Open admission application not found.' })
        return
      }

      if (completed === 'incomplete') {
        response.status(409).json({ error: 'Complete case type and care level before admission.' })
        return
      }

      if (completed === 'personal-info') {
        response.status(409).json({
          error: 'Complete the resident birth date or estimated age, birthplace, and home address before admission.',
        })
        return
      }

      if (completed === 'steps') {
        response.status(409).json({
          error: 'Complete the nurse assessment, room assignment, and facial registration before admission.',
        })
        return
      }

      response.status(201).json({ resident: completed })
    } catch (error) {
      console.error('Admission completion failed.', error)
      response.status(503).json({ error: 'The admission could not be completed right now.' })
    }
  },
)

router.get(
  '/residents/:residentId/case-records',
  requireRoles('admin', 'social_worker'),
  async (request, response) => {
    const residentId = parseUuid(request.params.residentId)

    if (!residentId.success) {
      response.status(400).json({ error: 'Choose a valid resident.' })
      return
    }

    try {
      const result = await getDatabasePool().query(
        `SELECT id, category, category_other_detail AS "categoryOtherDetail",
                details, outcome, recorded_at AS "recordedAt"
         FROM resident_case_records
         WHERE resident_id = $1
            OR case_id = (SELECT id FROM resident_cases WHERE resident_id = $1)
         ORDER BY recorded_at DESC`,
        [residentId.data],
      )
      response.status(200).json({ caseRecords: result.rows })
    } catch (error) {
      console.error('Resident case history request failed.', error)
      response.status(503).json({ error: 'Case records are temporarily unavailable.' })
    }
  },
)

router.post(
  '/residents/:residentId/case-records',
  requireRoles('admin', 'social_worker'),
  async (request, response) => {
    const residentId = parseUuid(request.params.residentId)
    const parsed = caseRecordSchema.safeParse(request.body)

    if (!residentId.success || !parsed.success || !request.auth) {
      response.status(400).json({ error: 'Check the case record and try again.' })
      return
    }

    try {
      const result = await getDatabasePool().query(
        `INSERT INTO resident_case_records (
           id, resident_id, case_id, category, category_other_detail, details, outcome, recorded_by
         )
         SELECT $1, r.id, c.id, $2, $3, $4, $5, $6
         FROM residents r
         LEFT JOIN resident_cases c ON c.resident_id = r.id
         WHERE r.id = $7 AND r.status = 'active'
         RETURNING id, category, category_other_detail AS "categoryOtherDetail",
                   details, outcome, recorded_at AS "recordedAt"`,
        [
          randomUUID(),
          parsed.data.category,
          parsed.data.categoryOtherDetail,
          parsed.data.details,
          parsed.data.outcome,
          request.auth.accountId,
          residentId.data,
        ],
      )

      if (!result.rows[0]) {
        response.status(404).json({ error: 'Active resident record not found.' })
        return
      }

      response.status(201).json({ caseRecord: result.rows[0] })
    } catch (error) {
      console.error('Resident case record creation failed.', error)
      response.status(503).json({ error: 'The case record could not be saved right now.' })
    }
  },
)

router.get(
  '/residents/:residentId/relatives',
  requireRoles('admin', 'social_worker'),
  async (request, response) => {
    const residentId = parseUuid(request.params.residentId)

    if (!residentId.success) {
      response.status(400).json({ error: 'Choose a valid resident.' })
      return
    }

    try {
      const result = await getDatabasePool().query(
        `SELECT id, full_name AS "fullName", relationship,
                contact_number AS "contactNumber", address,
                is_emergency_contact AS "isEmergencyContact", notes
         FROM resident_relatives WHERE resident_id = $1
         ORDER BY is_emergency_contact DESC, full_name`,
        [residentId.data],
      )
      response.status(200).json({ relatives: result.rows })
    } catch (error) {
      console.error('Resident relative records request failed.', error)
      response.status(503).json({ error: 'Relative records are temporarily unavailable.' })
    }
  },
)

router.post(
  '/residents/:residentId/relatives',
  requireRoles('admin', 'social_worker'),
  async (request, response) => {
    const residentId = parseUuid(request.params.residentId)
    const parsed = relativeSchema.safeParse(request.body)

    if (!residentId.success || !parsed.success || !request.auth) {
      response.status(400).json({ error: 'Check the relative details and try again.' })
      return
    }

    try {
      const result = await getDatabasePool().query(
        `INSERT INTO resident_relatives (
           id, resident_id, full_name, relationship, contact_number,
           address, is_emergency_contact, notes, created_by
         )
         SELECT $1, id, $2, $3, $4, $5, $6, $7, $8
         FROM residents WHERE id = $9 AND status = 'active'
         RETURNING id, full_name AS "fullName", relationship,
                   contact_number AS "contactNumber", address,
                   is_emergency_contact AS "isEmergencyContact", notes`,
        [
          randomUUID(),
          parsed.data.fullName,
          parsed.data.relationship,
          parsed.data.contactNumber,
          parsed.data.address,
          parsed.data.isEmergencyContact,
          parsed.data.notes,
          request.auth.accountId,
          residentId.data,
        ],
      )

      if (!result.rows[0]) {
        response.status(404).json({ error: 'Active resident record not found.' })
        return
      }

      response.status(201).json({ relative: result.rows[0] })
    } catch (error) {
      console.error('Resident relative record creation failed.', error)
      response.status(503).json({ error: 'The relative record could not be saved right now.' })
    }
  },
)

router.get(
  '/residents/:residentId/health-assessments',
  requireRoles('admin', 'nurse'),
  async (request, response) => {
    const residentId = parseUuid(request.params.residentId)

    if (!residentId.success) {
      response.status(400).json({ error: 'Choose a valid resident.' })
      return
    }

    try {
      const result = await getDatabasePool().query(
        `SELECT id, assessed_at AS "assessedAt", blood_pressure AS "bloodPressure",
                temperature_c AS "temperatureC", pulse_bpm AS "pulseBpm",
                oxygen_saturation AS "oxygenSaturation", medical_history AS "medicalHistory",
                allergies, current_medications AS "currentMedications",
                mobility_notes AS "mobilityNotes", assessment_notes AS "assessmentNotes"
         FROM health_assessments WHERE resident_id = $1
         ORDER BY assessed_at DESC`,
        [residentId.data],
      )
      response.status(200).json({ assessments: result.rows })
    } catch (error) {
      console.error('Resident health history request failed.', error)
      response.status(503).json({ error: 'Health records are temporarily unavailable.' })
    }
  },
)

router.post(
  '/residents/:residentId/health-assessments',
  requireRoles('admin', 'nurse'),
  async (request, response) => {
    const residentId = parseUuid(request.params.residentId)
    const parsed = healthInputSchema.safeParse(request.body)

    if (!residentId.success || !parsed.success || !request.auth) {
      response.status(400).json({
        error: 'Please check the health assessment details and try again.',
        fields: parsed.success ? undefined : parsed.error.flatten().fieldErrors,
      })
      return
    }

    try {
      const values = parsed.data satisfies HealthInput
      const result = await getDatabasePool().query(
        `INSERT INTO health_assessments (
           id, resident_id, assessed_by, blood_pressure, temperature_c,
           pulse_bpm, oxygen_saturation, medical_history, allergies,
           current_medications, mobility_notes, assessment_notes
         )
         SELECT $1, id, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11
         FROM residents WHERE id = $12 AND status = 'active'
         RETURNING id, assessed_at AS "assessedAt"`,
        [
          randomUUID(),
          request.auth.accountId,
          values.bloodPressure,
          values.temperatureC,
          values.pulseBpm,
          values.oxygenSaturation,
          values.medicalHistory,
          values.allergies,
          values.currentMedications,
          values.mobilityNotes,
          values.assessmentNotes,
          residentId.data,
        ],
      )

      if (!result.rows[0]) {
        response.status(404).json({ error: 'Active resident record not found.' })
        return
      }

      response.status(201).json({ assessment: result.rows[0] })
    } catch (error) {
      console.error('Resident health assessment creation failed.', error)
      response.status(503).json({ error: 'The health assessment could not be saved right now.' })
    }
  },
)

router.get(
  '/residents/:residentId/prescriptions',
  requireRoles('admin', 'nurse'),
  async (request, response) => {
    const residentId = parseUuid(request.params.residentId)

    if (!residentId.success) {
      response.status(400).json({ error: 'Choose a valid resident.' })
      return
    }

    try {
      const result = await getDatabasePool().query(
        `SELECT id, medication_name AS "medicationName", dosage, frequency,
                instructions, starts_on::text AS "startsOn", ends_on::text AS "endsOn",
                created_at AS "createdAt"
         FROM resident_prescriptions WHERE resident_id = $1
         ORDER BY starts_on DESC, created_at DESC`,
        [residentId.data],
      )
      response.status(200).json({ prescriptions: result.rows })
    } catch (error) {
      console.error('Resident prescription list request failed.', error)
      response.status(503).json({ error: 'Prescriptions are temporarily unavailable.' })
    }
  },
)

router.post(
  '/residents/:residentId/prescriptions',
  requireRoles('admin', 'nurse'),
  async (request, response) => {
    const residentId = parseUuid(request.params.residentId)
    const parsed = prescriptionSchema.safeParse(request.body)

    if (!residentId.success || !parsed.success || !request.auth) {
      response.status(400).json({ error: 'Check the prescription details and try again.' })
      return
    }

    try {
      const result = await getDatabasePool().query(
        `INSERT INTO resident_prescriptions (
           id, resident_id, medication_name, dosage, frequency,
           instructions, starts_on, ends_on, prescribed_by
         )
         SELECT $1, id, $2, $3, $4, $5, $6, $7, $8
         FROM residents WHERE id = $9 AND status = 'active'
         RETURNING id, medication_name AS "medicationName", dosage, frequency,
                   instructions, starts_on::text AS "startsOn", ends_on::text AS "endsOn",
                   created_at AS "createdAt"`,
        [
          randomUUID(),
          parsed.data.medicationName,
          parsed.data.dosage,
          parsed.data.frequency,
          parsed.data.instructions,
          parsed.data.startsOn,
          parsed.data.endsOn,
          request.auth.accountId,
          residentId.data,
        ],
      )

      if (!result.rows[0]) {
        response.status(404).json({ error: 'Active resident record not found.' })
        return
      }

      response.status(201).json({ prescription: result.rows[0] })
    } catch (error) {
      console.error('Resident prescription creation failed.', error)
      response.status(503).json({ error: 'The prescription could not be saved right now.' })
    }
  },
)

router.post(
  '/residents/:residentId/discharge',
  requireRoles('admin', 'social_worker'),
  async (request, response) => {
    const residentId = parseUuid(request.params.residentId)
    const parsed = dischargeSchema.safeParse(request.body)

    if (!residentId.success || !parsed.success || !request.auth) {
      response.status(400).json({ error: 'Enter a discharge reason and try again.' })
      return
    }

    try {
      const discharged = await transaction(async (client) => {
        const result = await client.query(
          `UPDATE residents
           SET status = 'discharged', discharged_at = now(), discharge_reason = $1,
               updated_by = $2, updated_at = now()
           WHERE id = $3 AND status = 'active'
           RETURNING id`,
          [parsed.data.reason, request.auth?.accountId, residentId.data],
        )

        if (!result.rows[0]) {
          return false
        }

        await client.query(
          `UPDATE room_assignments SET released_at = now()
           WHERE resident_id = $1 AND released_at IS NULL`,
          [residentId.data],
        )
        await client.query(
          `UPDATE resident_cases c
           SET status = 'completed', completed_at = now(), updated_at = now()
           WHERE c.status NOT IN ('completed', 'closed')
             AND (
               c.resident_id = $1
               OR c.admission_id = (
                 SELECT a.id FROM admissions a WHERE a.resident_id = $1
               )
             )`,
          [residentId.data],
        )
        await client.query(
          `INSERT INTO resident_case_records (
             id, resident_id, case_id, category, details, recorded_by
           )
           SELECT $1, $2, c.id, 'discharge', $3, $4
           FROM resident_cases c
           LEFT JOIN admissions a ON a.id = c.admission_id
           WHERE coalesce(a.resident_id, c.resident_id) = $2`,
          [randomUUID(), residentId.data, parsed.data.reason, request.auth?.accountId],
        )
        return true
      })

      if (!discharged) {
        response.status(404).json({ error: 'Active resident record not found.' })
        return
      }

      response.status(200).json({ status: 'discharged' })
    } catch (error) {
      console.error('Resident discharge failed.', error)
      response.status(503).json({ error: 'The resident could not be discharged right now.' })
    }
  },
)

router.get(
  '/residents/:residentId/outdoor-history',
  requireRoles('admin', 'social_worker', 'caregiver'),
  async (request, response) => {
    const residentId = parseUuid(request.params.residentId)

    if (!residentId.success) {
      response.status(400).json({ error: 'Choose a valid resident.' })
      return
    }

    try {
      const result = await getDatabasePool().query(
        `SELECT id, event_type AS "eventType", occurred_at AS "occurredAt", notes
         FROM resident_outdoor_events
         WHERE resident_id = $1
         UNION ALL
         SELECT event.id, event.movement_type AS "eventType",
                event.occurred_at AS "occurredAt", visit.notes
         FROM outdoor_movement_events AS event
         JOIN outdoor_visits AS visit ON visit.id = event.visit_id
         WHERE visit.resident_id = $1
         ORDER BY "occurredAt" DESC`,
        [residentId.data],
      )
      response.status(200).json({ events: result.rows })
    } catch (error) {
      console.error('Resident outdoor history request failed.', error)
      response.status(503).json({ error: 'Outdoor history is temporarily unavailable.' })
    }
  },
)

router.post(
  '/residents/:residentId/outdoor-history',
  requireRoles('admin', 'caregiver'),
  async (request, response) => {
    const residentId = parseUuid(request.params.residentId)
    const parsed = outdoorEventSchema.safeParse(request.body)

    if (!residentId.success || !parsed.success || !request.auth) {
      response.status(400).json({ error: 'Check the outdoor activity and try again.' })
      return
    }

    try {
      const result = await getDatabasePool().query(
        `INSERT INTO resident_outdoor_events (
           id, resident_id, event_type, recorded_by, notes
         )
         SELECT $1, id, $2, $3, $4 FROM residents
         WHERE id = $5 AND status = 'active'
         RETURNING id, event_type AS "eventType", occurred_at AS "occurredAt", notes`,
        [
          randomUUID(),
          parsed.data.eventType,
          request.auth.accountId,
          parsed.data.notes,
          residentId.data,
        ],
      )

      if (!result.rows[0]) {
        response.status(404).json({ error: 'Active resident record not found.' })
        return
      }

      response.status(201).json({ event: result.rows[0] })
    } catch (error) {
      console.error('Resident outdoor activity save failed.', error)
      response.status(503).json({ error: 'The outdoor activity could not be saved right now.' })
    }
  },
)

export default router
