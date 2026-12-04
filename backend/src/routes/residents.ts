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
  caseType:
    | 'abandoned'
    | 'neglected'
    | 'homeless'
    | 'found_wandering'
    | 'indigent'
    | 'family_referred'
  careLevel: 'independent' | 'needs_assistance' | 'wheelchair' | 'bedridden'
  createdAt: Date
  updatedAt: Date
}

const residentInputSchema = z
  .object({
    fullName: z.string().trim().min(2).max(160),
    nameStatus: z.enum(['known', 'assigned', 'unknown']),
    sex: z.enum(['female', 'male', 'unknown']),
    birthDate: z.iso.date().nullable(),
    birthDateEstimated: z.boolean(),
    caseType: z.enum([
      'abandoned',
      'neglected',
      'homeless',
      'found_wandering',
      'indigent',
      'family_referred',
    ]),
    careLevel: z.enum(['independent', 'needs_assistance', 'wheelchair', 'bedridden']),
  })
  .strict()
  .refine((resident) => !resident.birthDateEstimated || resident.birthDate !== null, {
    path: ['birthDate'],
    message: 'Enter the estimated birth date or clear the estimated-date option.',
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

const residentRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})

const residentColumns = `id, resident_number AS "residentNumber",
                         full_name AS "fullName", name_status AS "nameStatus",
                         sex, birth_date::text AS "birthDate",
                         birth_date_estimated AS "birthDateEstimated",
                         case_type AS "caseType", care_level AS "careLevel",
                         created_at AS "createdAt", updated_at AS "updatedAt"`

const residentsRouter = Router()

function requireResidentManager(request: Request, response: Response, next: NextFunction) {
  if (request.auth?.roleKey !== 'admin' && request.auth?.roleKey !== 'social_worker') {
    response.status(403).json({ error: 'Resident records are restricted to administrators and social workers.' })
    return
  }

  next()
}

residentsRouter.use(residentRateLimit, requireAccessToken, requireResidentManager)

residentsRouter.get('/', async (_request, response) => {
  try {
    const result = await getDatabasePool().query<ResidentRow>(
      `SELECT ${residentColumns}
       FROM residents
       ORDER BY created_at DESC, resident_number ASC`,
    )

    response.status(200).json({ residents: result.rows })
  } catch (error) {
    console.error('Resident directory request failed.', error)
    response.status(503).json({ error: 'Resident records are temporarily unavailable.' })
  }
})

residentsRouter.post('/', async (request, response) => {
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

  try {
    const result = await getDatabasePool().query<ResidentRow>(
      `INSERT INTO residents (
         id, resident_number, full_name, name_status, sex, birth_date,
         birth_date_estimated, case_type, care_level, created_by, updated_by
       )
       VALUES (
         $1, 'RES-' || lpad(nextval('resident_number_seq')::text, 6, '0'),
         $2, $3, $4, $5, $6, $7, $8, $9, $9
       )
       RETURNING ${residentColumns}`,
      [
        randomUUID(),
        parsed.data.fullName,
        parsed.data.nameStatus,
        parsed.data.sex,
        parsed.data.birthDate,
        parsed.data.birthDateEstimated,
        parsed.data.caseType,
        parsed.data.careLevel,
        staffId,
      ],
    )

    response.status(201).json({ resident: result.rows[0] })
  } catch (error) {
    console.error('Resident record creation failed.', error)
    response.status(503).json({ error: 'The resident record could not be created right now.' })
  }
})

residentsRouter.patch('/:residentId', async (request, response) => {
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
           case_type = $6,
           care_level = $7,
           updated_by = $8,
           updated_at = now()
       WHERE id = $9
       RETURNING ${residentColumns}`,
      [
        parsed.data.fullName,
        parsed.data.nameStatus,
        parsed.data.sex,
        parsed.data.birthDate,
        parsed.data.birthDateEstimated,
        parsed.data.caseType,
        parsed.data.careLevel,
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
