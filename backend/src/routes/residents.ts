import { randomUUID } from 'node:crypto'
import { Router, type NextFunction, type Request, type Response } from 'express'
import rateLimit from 'express-rate-limit'
import type { QueryResultRow } from 'pg'
import { z } from 'zod'
import { requireAccessToken } from '../auth/require-access-token.js'
import { getDatabasePool } from '../db/pool.js'

interface ResidentRow extends QueryResultRow {
  id: string
  residentNumber: string
  fullName: string
  nameStatus: 'known' | 'assigned' | 'unknown'
  sex: 'female' | 'male' | 'unknown'
  birthDate: string | null
  birthDateEstimated: boolean
  estimatedAge: number | null
  birthplace: string | null
  homeAddress: string | null
  contactNumber: string | null
  emergencyContactName: string | null
  emergencyContactRelationship: string | null
  emergencyContactNumber: string | null
  caseType:
    | 'abandoned'
    | 'neglected'
    | 'homeless'
    | 'found_wandering'
    | 'indigent'
    | 'family_referred'
    | 'other'
  otherCaseTypeDetail: string | null
  careLevel: 'independent' | 'needs_assistance' | 'wheelchair' | 'bedridden'
  status: 'active' | 'discharged'
  admissionDate: string | null
  dischargedAt: Date | null
  dischargeReason: string | null
  createdAt: Date
  updatedAt: Date
}

const residentInputSchema = z
  .object({
    fullName: z.string().trim().min(2).max(160),
    nameStatus: z.enum(['known', 'assigned', 'unknown']),
    sex: z.enum(['female', 'male']),
    birthDate: z.iso.date().nullable(),
    birthDateEstimated: z.boolean(),
    estimatedAge: z.number().int().min(1).max(130).nullable(),
    birthplace: z.string().trim().min(2).max(160),
    homeAddress: z.string().trim().min(2).max(500),
    contactNumber: z.string().trim().max(40).nullable(),
    emergencyContactName: z.string().trim().max(160).nullable(),
    emergencyContactRelationship: z.string().trim().max(120).nullable(),
    emergencyContactNumber: z.string().trim().max(40).nullable(),
    caseType: z.enum([
      'abandoned',
      'neglected',
      'homeless',
      'found_wandering',
      'indigent',
      'family_referred',
      'other',
    ]),
    otherCaseTypeDetail: z
      .string()
      .trim()
      .max(160)
      .nullable()
      .transform((value) => value || null),
    careLevel: z.enum(['independent', 'needs_assistance', 'wheelchair', 'bedridden']),
  })
  .strict()
  .refine(
    (resident) => Boolean(resident.birthDate) !== (resident.estimatedAge !== null),
    {
      path: ['birthDate'],
      message: 'Enter either a birth date or an estimated age.',
    },
  )
  .refine((resident) => !resident.birthDateEstimated || resident.birthDate !== null, {
    path: ['birthDate'],
    message: 'An estimated birth date requires a birth date value.',
  })
  .refine(
    (resident) =>
      resident.birthDate === null ||
      resident.birthDate <= new Date().toISOString().slice(0, 10),
    {
      path: ['birthDate'],
      message: 'Birth date cannot be in the future.',
    },
  )
  .refine(
    (resident) =>
      resident.caseType !== 'other' ||
      Boolean(resident.otherCaseTypeDetail && resident.otherCaseTypeDetail.length >= 2),
    {
      path: ['otherCaseTypeDetail'],
      message: 'Describe the case type when Other is selected.',
    },
  )

const residentRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})

const residentColumns = `id, resident_number AS "residentNumber",
                         full_name AS "fullName", name_status AS "nameStatus",
                         sex, birth_date::text AS "birthDate",
                         birth_date_estimated AS "birthDateEstimated",
                         estimated_age AS "estimatedAge",
                         birthplace, home_address AS "homeAddress",
                         contact_number AS "contactNumber",
                         emergency_contact_name AS "emergencyContactName",
                         emergency_contact_relationship AS "emergencyContactRelationship",
                         emergency_contact_number AS "emergencyContactNumber",
                         case_type AS "caseType",
                         other_case_type_detail AS "otherCaseTypeDetail",
                         care_level AS "careLevel", status,
                         admission_date::text AS "admissionDate",
                         discharged_at AS "dischargedAt",
                         discharge_reason AS "dischargeReason",
                         created_at AS "createdAt", updated_at AS "updatedAt"`

const residentsRouter = Router()

function requireResidentManager(request: Request, response: Response, next: NextFunction) {
  if (!request.auth) {
    response.status(401).json({ error: 'Authentication is required.' })
    return
  }

  next()
}

residentsRouter.use(residentRateLimit, requireAccessToken)

residentsRouter.get('/', requireResidentManager, async (_request, response) => {
  try {
    const result = await getDatabasePool().query<ResidentRow>(
      `SELECT ${residentColumns},
              (SELECT rm.room_code
               FROM room_assignments ra
               JOIN rooms rm ON rm.id = ra.room_id
               WHERE ra.resident_id = residents.id AND ra.released_at IS NULL
               ORDER BY ra.assigned_at DESC
               LIMIT 1) AS "roomCode",
              EXISTS (SELECT 1 FROM resident_face_enrollments face
                      WHERE face.resident_id = residents.id AND face.revoked_at IS NULL) AS "faceEnrolled",
              EXISTS (SELECT 1 FROM resident_qr_credentials qr
                      WHERE qr.resident_id = residents.id AND qr.revoked_at IS NULL) AS "qrIssued",
              (SELECT event_type FROM resident_outdoor_events event
               WHERE event.resident_id = residents.id
               ORDER BY event.occurred_at DESC
               LIMIT 1) AS "outdoorStatus"
       FROM residents
       ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END,
                full_name, resident_number ASC`,
    )

    response.status(200).json({ residents: result.rows })
  } catch (error) {
    console.error('Resident directory request failed.', error)
    response.status(503).json({ error: 'Resident records are temporarily unavailable.' })
  }
})

residentsRouter.get('/:residentId', (_request, _response, next) => {
  next()
}, async (request, response) => {
  const parsedId = z.string().uuid().safeParse(request.params.residentId)

  if (!parsedId.success) {
    response.status(400).json({ error: 'Choose a valid resident record.' })
    return
  }

  try {
    const result = await getDatabasePool().query<ResidentRow>(
      `SELECT ${residentColumns} FROM residents WHERE id = $1`,
      [parsedId.data],
    )
    const resident = result.rows[0]

    if (!resident) {
      response.status(404).json({ error: 'Resident record not found.' })
      return
    }

    if (request.auth?.roleKey === 'nurse') {
      response.status(200).json({
        resident: {
          ...resident,
          birthplace: null,
          homeAddress: null,
          contactNumber: null,
          emergencyContactName: null,
          emergencyContactRelationship: null,
          emergencyContactNumber: null,
        },
      })
      return
    }

    response.status(200).json({ resident })
  } catch (error) {
    console.error('Resident profile request failed.', error)
    response.status(503).json({ error: 'Resident profile is temporarily unavailable.' })
  }
})

residentsRouter.post('/', requireResidentManager, async (request, response) => {
  const parsed = residentInputSchema.safeParse(request.body)

  if (!parsed.success) {
    response.status(400).json({
      error: 'Check the resident details and try again.',
      fields: parsed.error.flatten().fieldErrors,
    })
    return
  }

  const staffId = request.auth?.accountId

  if (!staffId) {
    response.status(401).json({ error: 'Authentication is required.' })
    return
  }

  const client = await getDatabasePool().connect()
  try {
    await client.query('BEGIN')
    const result = await client.query<ResidentRow>(
      `INSERT INTO residents (
         id, resident_number, full_name, name_status, sex, birth_date,
         birth_date_estimated, estimated_age, case_type, other_case_type_detail, care_level,
         birthplace, home_address, contact_number, emergency_contact_name,
         emergency_contact_relationship, emergency_contact_number, created_by, updated_by
       )
       VALUES (
         $1, 'RES-' || lpad(nextval('resident_number_seq')::text, 6, '0'),
         $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
         $14, $15, $16, $17, $17
       )
       RETURNING ${residentColumns}`,
      [
        randomUUID(),
        parsed.data.fullName,
        parsed.data.nameStatus,
        parsed.data.sex,
        parsed.data.birthDate,
        parsed.data.birthDateEstimated,
        parsed.data.estimatedAge,
        parsed.data.caseType,
        parsed.data.otherCaseTypeDetail,
        parsed.data.careLevel,
        parsed.data.birthplace,
        parsed.data.homeAddress,
        parsed.data.contactNumber,
        parsed.data.emergencyContactName,
        parsed.data.emergencyContactRelationship,
        parsed.data.emergencyContactNumber,
        staffId,
      ],
    )
    if (!result.rows[0]) {
      throw new Error('Resident insert returned no record.')
    }

    await client.query(
      `INSERT INTO resident_cases (
         id, case_number, resident_id, assigned_to, assigned_at
       )
       VALUES (
         $1, 'CS-' || lpad(nextval('resident_case_number_seq')::text, 4, '0'),
         $2, $3, now()
       )`,
      [randomUUID(), result.rows[0].id, staffId],
    )
    await client.query('COMMIT')
    response.status(201).json({ resident: result.rows[0] })
  } catch (error) {
    await client.query('ROLLBACK')
    console.error('Resident record creation failed.', error)
    response.status(503).json({ error: 'The resident record could not be created right now.' })
  } finally {
    client.release()
  }
})

residentsRouter.patch('/:residentId', requireResidentManager, async (request, response) => {
  const parsedId = z.string().uuid().safeParse(request.params.residentId)
  const parsed = residentInputSchema.safeParse(request.body)

  if (!parsedId.success || !parsed.success) {
    response.status(400).json({
      error: 'Check the resident details and try again.',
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
    const result = await getDatabasePool().query<ResidentRow>(
      `UPDATE residents
       SET full_name = $1,
           name_status = $2,
           sex = $3,
           birth_date = $4,
           birth_date_estimated = $5,
           estimated_age = $6,
           case_type = $7,
           other_case_type_detail = $8,
           care_level = $9,
           birthplace = $10,
           home_address = $11,
           contact_number = $12,
           emergency_contact_name = $13,
           emergency_contact_relationship = $14,
           emergency_contact_number = $15,
           updated_by = $16,
           updated_at = now()
       WHERE id = $17 AND status = 'active'
       RETURNING ${residentColumns}`,
      [
        parsed.data.fullName,
        parsed.data.nameStatus,
        parsed.data.sex,
        parsed.data.birthDate,
        parsed.data.birthDateEstimated,
        parsed.data.estimatedAge,
        parsed.data.caseType,
        parsed.data.otherCaseTypeDetail,
        parsed.data.careLevel,
        parsed.data.birthplace,
        parsed.data.homeAddress,
        parsed.data.contactNumber,
        parsed.data.emergencyContactName,
        parsed.data.emergencyContactRelationship,
        parsed.data.emergencyContactNumber,
        staffId,
        parsedId.data,
      ],
    )
    const resident = result.rows[0]

    if (!resident) {
      response.status(404).json({ error: 'Resident record not found.' })
      return
    }

    response.status(200).json({ resident })
  } catch (error) {
    console.error('Resident record update failed.', error)
    response.status(503).json({ error: 'The resident record could not be updated right now.' })
  }
})

export default residentsRouter
