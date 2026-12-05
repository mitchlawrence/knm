import { randomUUID } from 'node:crypto'
import { Router, type NextFunction, type Request, type Response } from 'express'
import rateLimit from 'express-rate-limit'
import type { QueryResultRow } from 'pg'
import { z } from 'zod'
import { requireAccessToken } from '../auth/require-access-token.js'
import { getDatabasePool } from '../db/pool.js'

interface AdmissionRow extends QueryResultRow {
  id: string
  admissionNumber: string
  applicantName: string
  nameStatus: 'known' | 'assigned' | 'unknown'
  sex: 'female' | 'male' | 'unknown'
  referralSource: 'family' | 'barangay' | 'police' | 'hospital' | 'self' | 'other'
  referralSourceOtherDetail: string | null
  referredBy: string | null
  referralDate: string
  reason: string
  birthDate: string | null
  birthDateEstimated: boolean
  estimatedAge: number | null
  birthplace: string | null
  homeAddress: string | null
  contactNumber: string | null
  emergencyContactName: string | null
  emergencyContactRelationship: string | null
  emergencyContactNumber: string | null
  caseType: string | null
  otherCaseTypeDetail: string | null
  careLevel: string | null
  status: 'in_progress' | 'declined' | 'withdrawn' | 'admitted'
  residentId: string | null
  admittedAt: Date | null
  createdAt: Date
  updatedAt: Date
  closedAt: Date | null
  progress?: number
  waitingOn?: string | null
}

const admissionInputSchema = z
  .object({
    applicantName: z.string().trim().min(2).max(160),
    nameStatus: z.enum(['known', 'assigned', 'unknown']),
    sex: z.enum(['female', 'male']),
    referralSource: z.enum(['family', 'barangay', 'police', 'hospital', 'self', 'other']),
    referralSourceOtherDetail: z
      .string()
      .trim()
      .max(160)
      .nullable()
      .transform((value) => value || null),
    referredBy: z
      .string()
      .trim()
      .max(160)
      .nullable()
      .refine((value) => value === null || value.length === 0 || value.length >= 2, {
        message: 'Enter at least 2 characters for the referrer.',
      })
      .transform((value) => value || null),
    referralDate: z.iso.date(),
    reason: z.string().trim().min(5).max(2000),
    birthDate: z.iso.date().nullable().default(null),
    birthDateEstimated: z.boolean().default(false),
    estimatedAge: z.number().int().min(1).max(130).nullable().default(null),
    birthplace: z.string().trim().max(160).nullable().default(null),
    homeAddress: z.string().trim().max(500).nullable().default(null),
    contactNumber: z.string().trim().max(40).nullable().default(null),
    emergencyContactName: z.string().trim().max(160).nullable().default(null),
    emergencyContactRelationship: z.string().trim().max(120).nullable().default(null),
    emergencyContactNumber: z.string().trim().max(40).nullable().default(null),
    caseType: z
      .enum([
        'abandoned',
        'neglected',
        'homeless',
        'found_wandering',
        'indigent',
        'family_referred',
        'other',
      ])
      .nullable()
      .default(null),
    otherCaseTypeDetail: z.string().trim().max(160).nullable().default(null),
    careLevel: z
      .enum(['independent', 'needs_assistance', 'wheelchair', 'bedridden'])
      .nullable()
      .default(null),
  })
  .strict()
  .refine((admission) => admission.referralDate <= new Date().toISOString().slice(0, 10), {
    path: ['referralDate'],
    message: 'Referral date cannot be in the future.',
  })
  .refine(
    (admission) =>
      admission.referralSource !== 'other' ||
      Boolean(admission.referralSourceOtherDetail && admission.referralSourceOtherDetail.length >= 2),
    {
      path: ['referralSourceOtherDetail'],
      message: 'Describe the referral source when Other is selected.',
    },
  )
  .refine((admission) => !admission.birthDateEstimated || admission.birthDate !== null, {
    path: ['birthDate'],
    message: 'Enter the estimated birth date or clear the estimated-date option.',
  })
  .refine(
    (admission) => admission.birthDate === null || admission.estimatedAge === null,
    {
      path: ['estimatedAge'],
      message: 'Enter either a birth date or an estimated age, not both.',
    },
  )
  .refine(
    (admission) =>
      admission.birthDate === null ||
      admission.birthDate <= new Date().toISOString().slice(0, 10),
    {
      path: ['birthDate'],
      message: 'Birth date cannot be in the future.',
    },
  )
  .refine(
    (admission) =>
      admission.caseType !== 'other' ||
      Boolean(admission.otherCaseTypeDetail && admission.otherCaseTypeDetail.length >= 2),
    {
      path: ['otherCaseTypeDetail'],
      message: 'Describe the case type when Other is selected.',
    },
  )

const admissionStatusSchema = z
  .object({
    status: z.enum(['declined', 'withdrawn']),
  })
  .strict()

const admissionRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})

const admissionColumns = `id, admission_number AS "admissionNumber",
                          applicant_name AS "applicantName", name_status AS "nameStatus",
                          sex, referral_source AS "referralSource",
                          referral_source_other_detail AS "referralSourceOtherDetail",
                          referred_by AS "referredBy", referral_date::text AS "referralDate",
                          reason, birth_date::text AS "birthDate",
                          birth_date_estimated AS "birthDateEstimated", birthplace,
                          estimated_age AS "estimatedAge",
                          home_address AS "homeAddress", contact_number AS "contactNumber",
                          emergency_contact_name AS "emergencyContactName",
                          emergency_contact_relationship AS "emergencyContactRelationship",
                          emergency_contact_number AS "emergencyContactNumber",
                          case_type AS "caseType",
                          other_case_type_detail AS "otherCaseTypeDetail",
                          care_level AS "careLevel", status,
                          resident_id AS "residentId", admitted_at AS "admittedAt",
                          created_at AS "createdAt", updated_at AS "updatedAt",
                          closed_at AS "closedAt"`

const admissionsRouter = Router()

function requireAdmissionManager(request: Request, response: Response, next: NextFunction) {
  if (!request.auth) {
    response.status(401).json({ error: 'Authentication is required.' })
    return
  }

  next()
}

admissionsRouter.use(admissionRateLimit, requireAccessToken)

admissionsRouter.get('/', (_request, _response, next) => {
  next()
}, async (request, response) => {
  try {
    const result = await getDatabasePool().query<AdmissionRow>(
      `SELECT ${admissionColumns},
              CASE
                WHEN a.status <> 'in_progress' THEN 100
                ELSE (
                  CASE
                    WHEN (a.birth_date IS NOT NULL OR a.estimated_age IS NOT NULL)
                     AND length(btrim(coalesce(a.birthplace, ''))) >= 2
                     AND length(btrim(coalesce(a.home_address, ''))) >= 2
                    THEN 20 ELSE 0
                  END
                  + CASE WHEN a.case_type IS NOT NULL AND a.care_level IS NOT NULL THEN 20 ELSE 0 END
                  + CASE WHEN EXISTS (
                      SELECT 1 FROM health_assessments h WHERE h.admission_id = a.id
                    ) THEN 20 ELSE 0 END
                  + CASE WHEN EXISTS (
                      SELECT 1 FROM room_assignments ra
                      WHERE ra.admission_id = a.id AND ra.released_at IS NULL
                    ) THEN 20 ELSE 0 END
                  + CASE WHEN EXISTS (
                      SELECT 1 FROM resident_face_enrollments f
                      WHERE f.admission_id = a.id AND f.revoked_at IS NULL
                    ) THEN 20 ELSE 0 END
                )
              END AS progress,
              CASE
                WHEN a.status <> 'in_progress' THEN NULL
                WHEN (a.birth_date IS NULL AND a.estimated_age IS NULL)
                  OR length(btrim(coalesce(a.birthplace, ''))) < 2
                  OR length(btrim(coalesce(a.home_address, ''))) < 2
                  THEN 'Resident personal information'
                WHEN a.case_type IS NULL OR a.care_level IS NULL THEN 'Social worker'
                WHEN NOT EXISTS (
                  SELECT 1 FROM health_assessments h WHERE h.admission_id = a.id
                ) THEN 'Nurse'
                WHEN NOT EXISTS (
                  SELECT 1 FROM room_assignments ra
                  WHERE ra.admission_id = a.id AND ra.released_at IS NULL
                ) OR NOT EXISTS (
                  SELECT 1 FROM resident_face_enrollments f
                  WHERE f.admission_id = a.id AND f.revoked_at IS NULL
                ) THEN 'Social worker'
                ELSE 'Ready for review'
              END AS "waitingOn"
       FROM admissions a
       ORDER BY CASE status WHEN 'in_progress' THEN 0 ELSE 1 END,
                referral_date DESC, admission_number DESC`,
    )

    const admissions =
      request.auth?.roleKey === 'nurse'
        ? result.rows.map(
            ({
              id,
              admissionNumber,
              applicantName,
              nameStatus,
              sex,
              referralDate,
              status,
              createdAt,
              updatedAt,
              closedAt,
              progress,
              waitingOn,
            }) => ({
              id,
              admissionNumber,
              applicantName,
              nameStatus,
              sex,
              referralDate,
              status,
              createdAt,
              updatedAt,
              closedAt,
              progress,
              waitingOn,
            }),
          )
        : result.rows

    response.status(200).json({ admissions })
  } catch (error) {
    console.error('Admission register request failed.', error)
    response.status(503).json({ error: 'Admission applications are temporarily unavailable.' })
  }
})

admissionsRouter.post('/', requireAdmissionManager, async (request, response) => {
  const parsed = admissionInputSchema.safeParse(request.body)

  if (!parsed.success) {
    response.status(400).json({
      error: 'Check the referral details and try again.',
      fields: parsed.error.flatten().fieldErrors,
    })
    return
  }

  const staffId = request.auth?.accountId

  if (!staffId) {
    response.status(401).json({ error: 'Authentication is required.' })
    return
  }

  try {
    const result = await getDatabasePool().query<AdmissionRow>(
      `INSERT INTO admissions (
         id, admission_number, applicant_name, name_status, sex, referral_source,
         referral_source_other_detail, referred_by, referral_date, reason, created_by, updated_by
         , birth_date, birth_date_estimated, estimated_age, birthplace, home_address, contact_number,
         emergency_contact_name, emergency_contact_relationship, emergency_contact_number,
         case_type, other_case_type_detail, care_level
       )
       VALUES (
         $1, EXTRACT(YEAR FROM $8::date)::text || '-' ||
           lpad(nextval('admission_number_seq')::text, 3, '0'),
         $2, $3, $4, $5, $6, $7, $8, $9, $10, $10,
         $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22
       )
       RETURNING ${admissionColumns}`,
      [
        randomUUID(),
        parsed.data.applicantName,
        parsed.data.nameStatus,
        parsed.data.sex,
        parsed.data.referralSource,
        parsed.data.referralSourceOtherDetail,
        parsed.data.referredBy,
        parsed.data.referralDate,
        parsed.data.reason,
        staffId,
        parsed.data.birthDate,
        parsed.data.birthDateEstimated,
        parsed.data.estimatedAge,
        parsed.data.birthplace,
        parsed.data.homeAddress,
        parsed.data.contactNumber,
        parsed.data.emergencyContactName,
        parsed.data.emergencyContactRelationship,
        parsed.data.emergencyContactNumber,
        parsed.data.caseType,
        parsed.data.otherCaseTypeDetail,
        parsed.data.careLevel,
      ],
    )

    response.status(201).json({ admission: result.rows[0] })
  } catch (error) {
    console.error('Admission application creation failed.', error)
    response.status(503).json({ error: 'The admission application could not be created right now.' })
  }
})

admissionsRouter.patch('/:admissionId', requireAdmissionManager, async (request, response) => {
  const parsedId = z.string().uuid().safeParse(request.params.admissionId)
  const parsed = admissionInputSchema.safeParse(request.body)

  if (!parsedId.success || !parsed.success) {
    response.status(400).json({
      error: 'Check the referral details and try again.',
      fields: parsed.success ? undefined : parsed.error.flatten().fieldErrors,
    })
    return
  }

  const staffId = request.auth?.accountId

  if (!staffId) {
    response.status(401).json({ error: 'Authentication is required.' })
    return
  }

  try {
    const result = await getDatabasePool().query<AdmissionRow>(
      `UPDATE admissions
       SET applicant_name = $1,
           name_status = $2,
           sex = $3,
           referral_source = $4,
           referral_source_other_detail = $5,
           referred_by = $6,
           referral_date = $7,
           reason = $8,
           birth_date = $9,
           birth_date_estimated = $10,
           estimated_age = $11,
           birthplace = $12,
           home_address = $13,
           contact_number = $14,
           emergency_contact_name = $15,
           emergency_contact_relationship = $16,
           emergency_contact_number = $17,
           case_type = $18,
           other_case_type_detail = $19,
           care_level = $20,
           updated_by = $21,
           updated_at = now()
       WHERE id = $22 AND status = 'in_progress'
       RETURNING ${admissionColumns}`,
      [
        parsed.data.applicantName,
        parsed.data.nameStatus,
        parsed.data.sex,
        parsed.data.referralSource,
        parsed.data.referralSourceOtherDetail,
        parsed.data.referredBy,
        parsed.data.referralDate,
        parsed.data.reason,
        parsed.data.birthDate,
        parsed.data.birthDateEstimated,
        parsed.data.estimatedAge,
        parsed.data.birthplace,
        parsed.data.homeAddress,
        parsed.data.contactNumber,
        parsed.data.emergencyContactName,
        parsed.data.emergencyContactRelationship,
        parsed.data.emergencyContactNumber,
        parsed.data.caseType,
        parsed.data.otherCaseTypeDetail,
        parsed.data.careLevel,
        staffId,
        parsedId.data,
      ],
    )
    const admission = result.rows[0]

    if (!admission) {
      response.status(404).json({ error: 'Open admission application not found.' })
      return
    }

    response.status(200).json({ admission })
  } catch (error) {
    console.error('Admission application update failed.', error)
    response.status(503).json({ error: 'The admission application could not be updated right now.' })
  }
})

admissionsRouter.patch('/:admissionId/status', requireAdmissionManager, async (request, response) => {
  const parsedId = z.string().uuid().safeParse(request.params.admissionId)
  const parsed = admissionStatusSchema.safeParse(request.body)

  if (!parsedId.success || !parsed.success) {
    response.status(400).json({ error: 'Choose a valid application closure status.' })
    return
  }

  const staffId = request.auth?.accountId

  if (!staffId) {
    response.status(401).json({ error: 'Authentication is required.' })
    return
  }

  try {
    const result = await getDatabasePool().query<AdmissionRow>(
      `UPDATE admissions
       SET status = $1, updated_by = $2, updated_at = now(), closed_at = now()
       WHERE id = $3 AND status = 'in_progress'
       RETURNING ${admissionColumns}`,
      [parsed.data.status, staffId, parsedId.data],
    )
    const admission = result.rows[0]

    if (!admission) {
      response.status(404).json({ error: 'Open admission application not found.' })
      return
    }

    response.status(200).json({ admission })
  } catch (error) {
    console.error('Admission application closure failed.', error)
    response.status(503).json({ error: 'The admission application could not be closed right now.' })
  }
})

export default admissionsRouter
