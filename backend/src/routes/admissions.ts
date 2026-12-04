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
  referredBy: string | null
  referralDate: string
  reason: string
  status: 'in_progress' | 'declined' | 'withdrawn'
  createdAt: Date
  updatedAt: Date
  closedAt: Date | null
}

const admissionInputSchema = z
  .object({
    applicantName: z.string().trim().min(2).max(160),
    nameStatus: z.enum(['known', 'assigned', 'unknown']),
    sex: z.enum(['female', 'male', 'unknown']),
    referralSource: z.enum(['family', 'barangay', 'police', 'hospital', 'self', 'other']),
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
  })
  .strict()
  .refine((admission) => admission.referralDate <= new Date().toISOString().slice(0, 10), {
    path: ['referralDate'],
    message: 'Referral date cannot be in the future.',
  })

const admissionStatusSchema = z
  .object({
    status: z.enum(['declined', 'withdrawn']),
  })
  .strict()

const admissionRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})

const admissionColumns = `id, admission_number AS "admissionNumber",
                          applicant_name AS "applicantName", name_status AS "nameStatus",
                          sex, referral_source AS "referralSource",
                          referred_by AS "referredBy", referral_date::text AS "referralDate",
                          reason, status, created_at AS "createdAt",
                          updated_at AS "updatedAt", closed_at AS "closedAt"`

const admissionsRouter = Router()

function requireAdmissionManager(request: Request, response: Response, next: NextFunction) {
  if (request.auth?.roleKey !== 'admin' && request.auth?.roleKey !== 'social_worker') {
    response.status(403).json({ error: 'Admission applications are restricted to administrators and social workers.' })
    return
  }

  next()
}

admissionsRouter.use(admissionRateLimit, requireAccessToken, requireAdmissionManager)

admissionsRouter.get('/', async (_request, response) => {
  try {
    const result = await getDatabasePool().query<AdmissionRow>(
      `SELECT ${admissionColumns}
       FROM admissions
       ORDER BY CASE status WHEN 'in_progress' THEN 0 ELSE 1 END,
                referral_date DESC, admission_number DESC`,
    )

    response.status(200).json({ admissions: result.rows })
  } catch (error) {
    console.error('Admission register request failed.', error)
    response.status(503).json({ error: 'Admission applications are temporarily unavailable.' })
  }
})

admissionsRouter.post('/', async (request, response) => {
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
         referred_by, referral_date, reason, created_by, updated_by
       )
       VALUES (
         $1, EXTRACT(YEAR FROM $7::date)::text || '-' ||
           lpad(nextval('admission_number_seq')::text, 3, '0'),
         $2, $3, $4, $5, $6, $7, $8, $9, $9
       )
       RETURNING ${admissionColumns}`,
      [
        randomUUID(),
        parsed.data.applicantName,
        parsed.data.nameStatus,
        parsed.data.sex,
        parsed.data.referralSource,
        parsed.data.referredBy,
        parsed.data.referralDate,
        parsed.data.reason,
        staffId,
      ],
    )

    response.status(201).json({ admission: result.rows[0] })
  } catch (error) {
    console.error('Admission application creation failed.', error)
    response.status(503).json({ error: 'The admission application could not be created right now.' })
  }
})

admissionsRouter.patch('/:admissionId', async (request, response) => {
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
           referred_by = $5,
           referral_date = $6,
           reason = $7,
           updated_by = $8,
           updated_at = now()
       WHERE id = $9 AND status = 'in_progress'
       RETURNING ${admissionColumns}`,
      [
        parsed.data.applicantName,
        parsed.data.nameStatus,
        parsed.data.sex,
        parsed.data.referralSource,
        parsed.data.referredBy,
        parsed.data.referralDate,
        parsed.data.reason,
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

admissionsRouter.patch('/:admissionId/status', async (request, response) => {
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
