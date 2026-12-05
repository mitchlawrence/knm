import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { Router, type NextFunction, type Request, type Response } from 'express'
import rateLimit from 'express-rate-limit'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import {
  decryptFaceDescriptor,
  encryptFaceDescriptor,
  faceDescriptorDistance,
  faceDescriptorLength,
  faceMatchDistanceThreshold,
} from '../security/biometrics.js'
import { requireAccessToken } from '../auth/require-access-token.js'
import { getDatabasePool } from '../db/pool.js'
import { getAuthenticatedDownloadUrl } from '../storage/cloudinary.js'

const faceModelVersion = '@vladmandic/face-api-1.7.15/ssd_mobilenetv1'
const consentVersion = 'biometric-consent-v1'
const rateLimitBySession = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})
const identificationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 180,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})

const descriptorSchema = z
  .array(z.number().finite().min(-2).max(2))
  .length(faceDescriptorLength)

const enrollmentSchema = z
  .object({
    descriptor: descriptorSchema,
    modelVersion: z.literal(faceModelVersion),
    consent: z.literal(true),
  })
  .strict()

const identificationSchema = z
  .object({
    sessionId: z.string().uuid(),
    descriptor: descriptorSchema,
  })
  .strict()

const qrScanSchema = z
  .object({
    sessionId: z.string().uuid(),
    payload: z.string().trim().min(1).max(512),
  })
  .strict()

const failedIdentificationSchema = z
  .object({
    sessionId: z.string().uuid(),
    method: z.enum(['face', 'qr']),
  })
  .strict()

const manualSearchSchema = z
  .object({
    sessionId: z.string().uuid(),
    query: z.string().trim().min(2).max(160),
  })
  .strict()

const confirmationSchema = z
  .object({
    sessionId: z.string().uuid(),
    method: z.enum(['face', 'qr', 'manual']),
    residentId: z.string().uuid(),
  })
  .strict()

const rejectionSchema = confirmationSchema

const outdoorMovementSchema = z.discriminatedUnion('eventType', [
  z
    .object({
      sessionId: z.string().uuid(),
      residentId: z.string().uuid(),
      method: z.enum(['face', 'qr', 'manual']),
      eventType: z.literal('out'),
      purposeKey: z.enum([
        'church_activity',
        'medical_checkup',
        'recreational_outing',
        'family_visit',
        'errand',
        'other',
      ]),
      purposeOtherDetail: z.string().trim().max(160).nullable(),
      destination: z.string().trim().min(2).max(200),
      expectedReturnAt: z.iso.datetime(),
      notes: z.string().trim().max(1000).nullable(),
    })
    .strict()
    .refine(
      (movement) =>
        movement.purposeKey !== 'other' ||
        Boolean(movement.purposeOtherDetail && movement.purposeOtherDetail.length >= 2),
      {
        path: ['purposeOtherDetail'],
        message: 'Describe the outing purpose when Other is selected.',
      },
    )
    .refine(
      (movement) =>
        movement.purposeOtherDetail === null || movement.purposeKey === 'other',
      {
        path: ['purposeOtherDetail'],
        message: 'Choose Other when providing a custom outing purpose.',
      },
    )
    .refine(
      (movement) => new Date(movement.expectedReturnAt).getTime() > Date.now() + 60_000,
      {
        path: ['expectedReturnAt'],
        message: 'Choose a return time at least one minute in the future.',
      },
    ),
  z
    .object({
      sessionId: z.string().uuid(),
      residentId: z.string().uuid(),
      method: z.enum(['face', 'qr', 'manual']),
      eventType: z.literal('in'),
    })
    .strict(),
])

interface CandidatePreviewRow {
  residentId: string
  residentNumber: string
  fullName: string
  photoPublicId: string | null
  photoResourceType: 'image' | 'raw' | null
  photoFormat: string | null
}

interface CandidatePreview {
  residentId: string
  residentNumber: string
  fullName: string
  profilePhotoUrl: string | null
}

function requireRoles(...roles: string[]) {
  return (request: Request, response: Response, next: NextFunction) => {
    if (!request.auth || !roles.includes(request.auth.roleKey)) {
      response.status(403).json({ error: 'Resident identification is not available for your staff role.' })
      return
    }

    next()
  }
}

function requireCaregiverPortal(request: Request, response: Response, next: NextFunction) {
  if (request.auth?.roleKey !== 'caregiver' || request.auth.context !== 'outdoor') {
    response.status(403).json({ error: 'Resident identification is available only in the caregiver portal.' })
    return
  }

  next()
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

async function getFailureCount(sessionId: string, method: 'face' | 'qr') {
  const result = await getDatabasePool().query<{ failureCount: number }>(
    `SELECT failure_count AS "failureCount"
     FROM resident_identification_failures
     WHERE session_id = $1 AND method = $2
       AND updated_at > now() - interval '4 hours'`,
    [sessionId, method],
  )

  return result.rows[0]?.failureCount ?? 0
}

async function recordFailure(
  client: PoolClient,
  sessionId: string,
  method: 'face' | 'qr',
  staffId: string,
) {
  const result = await client.query<{ failure_count: number }>(
    `INSERT INTO resident_identification_failures (session_id, method, failure_count)
     VALUES ($1, $2, 1)
     ON CONFLICT (session_id, method)
     DO UPDATE SET
       failure_count = CASE
         WHEN resident_identification_failures.updated_at < now() - interval '4 hours' THEN 1
         ELSE LEAST(resident_identification_failures.failure_count + 1, 50)
       END,
       updated_at = now()
     RETURNING failure_count`,
    [sessionId, method],
  )

  await client.query(
    `INSERT INTO outdoor_identification_attempts (
       id, session_id, method, successful, recorded_by
     )
     VALUES ($1, $2, $3, false, $4)`,
    [randomUUID(), sessionId, method, staffId],
  )

  return result.rows[0].failure_count
}

function mapCandidatePreview(row: CandidatePreviewRow): CandidatePreview {
  let profilePhotoUrl: string | null = null

  if (row.photoPublicId && row.photoResourceType && row.photoFormat) {
    try {
      profilePhotoUrl = getAuthenticatedDownloadUrl(
        row.photoPublicId,
        row.photoFormat,
        row.photoResourceType,
        Math.floor(Date.now() / 1000) + 5 * 60,
        false,
      )
    } catch (error) {
      console.error('Caregiver candidate photo URL could not be created.', {
        residentId: row.residentId,
        error,
      })
    }
  }

  return {
    residentId: row.residentId,
    residentNumber: row.residentNumber,
    fullName: row.fullName,
    profilePhotoUrl,
  }
}

const candidatePreviewFields = `r.id AS "residentId",
  r.resident_number AS "residentNumber",
  r.full_name AS "fullName",
  photo.cloudinary_public_id AS "photoPublicId",
  photo.cloudinary_resource_type AS "photoResourceType",
  photo.cloudinary_format AS "photoFormat"`

const candidatePreviewJoin = `LEFT JOIN LATERAL (
  SELECT cloudinary_public_id, cloudinary_resource_type, cloudinary_format
  FROM resident_documents
  WHERE resident_id = r.id AND document_type = 'profile_photo'
  ORDER BY uploaded_at DESC
  LIMIT 1
) AS photo ON true`

async function getCandidatePreview(residentId: string) {
  const result = await getDatabasePool().query<CandidatePreviewRow>(
    `SELECT ${candidatePreviewFields}
     FROM residents r
     ${candidatePreviewJoin}
     WHERE r.id = $1 AND r.status = 'active'`,
    [residentId],
  )

  return result.rows[0] ? mapCandidatePreview(result.rows[0]) : null
}

async function recordCandidate(
  sessionId: string,
  method: 'face' | 'qr' | 'manual',
  residentId: string,
  distance: number | null,
) {
  await getDatabasePool().query(
    `INSERT INTO resident_identification_candidates (
       session_id, method, resident_id, match_distance
     )
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (session_id, method, resident_id)
     DO UPDATE SET match_distance = EXCLUDED.match_distance, created_at = now()`,
    [sessionId, method, residentId, distance],
  )
}

async function saveEnrollment(
  subject: { admissionId: string } | { residentId: string },
  descriptor: number[],
  staffId: string,
) {
  const encrypted = encryptFaceDescriptor(descriptor)

  if ('admissionId' in subject) {
    const result = await getDatabasePool().query(
      `INSERT INTO resident_face_enrollments (
         id, admission_id, descriptor_ciphertext, descriptor_nonce,
         descriptor_auth_tag, model_version, consent_version,
         consent_recorded_at, registered_by
       )
       SELECT $1, id, $2, $3, $4, $5, $6, now(), $7
       FROM admissions WHERE id = $8 AND status = 'in_progress'
       ON CONFLICT (admission_id) WHERE admission_id IS NOT NULL AND revoked_at IS NULL
       DO UPDATE SET
         descriptor_ciphertext = EXCLUDED.descriptor_ciphertext,
         descriptor_nonce = EXCLUDED.descriptor_nonce,
         descriptor_auth_tag = EXCLUDED.descriptor_auth_tag,
         model_version = EXCLUDED.model_version,
         consent_version = EXCLUDED.consent_version,
         consent_recorded_at = now(),
         registered_by = EXCLUDED.registered_by,
         registered_at = now()
       RETURNING id, registered_at AS "registeredAt"`,
      [
        randomUUID(),
        encrypted.ciphertext,
        encrypted.nonce,
        encrypted.authTag,
        faceModelVersion,
        consentVersion,
        staffId,
        subject.admissionId,
      ],
    )

    return result.rows[0] ?? null
  }

  return transaction(async (client) => {
    const result = await client.query(
      `SELECT id FROM residents WHERE id = $1 AND status = 'active' FOR UPDATE`,
      [subject.residentId],
    )

    if (!result.rows[0]) {
      return null
    }

    await client.query(
      `UPDATE resident_face_enrollments SET revoked_at = now()
       WHERE resident_id = $1 AND revoked_at IS NULL`,
      [subject.residentId],
    )
    const inserted = await client.query(
      `INSERT INTO resident_face_enrollments (
         id, resident_id, descriptor_ciphertext, descriptor_nonce,
         descriptor_auth_tag, model_version, consent_version,
         consent_recorded_at, registered_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, now(), $8)
       RETURNING id, registered_at AS "registeredAt"`,
      [
        randomUUID(),
        subject.residentId,
        encrypted.ciphertext,
        encrypted.nonce,
        encrypted.authTag,
        faceModelVersion,
        consentVersion,
        staffId,
      ],
    )

    return inserted.rows[0]
  })
}

const router = Router()
router.use(requireAccessToken, rateLimitBySession)
router.use('/identification', identificationRateLimit)

router.post(
  '/admissions/:admissionId/face-enrollment',
  requireRoles('admin', 'social_worker'),
  async (request, response) => {
    const admissionId = parseUuid(request.params.admissionId)
    const parsed = enrollmentSchema.safeParse(request.body)

    if (!admissionId.success || !parsed.success || !request.auth) {
      response.status(400).json({ error: 'Confirm biometric consent and capture a valid face.' })
      return
    }

    try {
      const enrollment = await saveEnrollment(
        { admissionId: admissionId.data },
        parsed.data.descriptor,
        request.auth.accountId,
      )

      if (!enrollment) {
        response.status(404).json({ error: 'Open admission application not found.' })
        return
      }

      response.status(201).json({ enrollment })
    } catch (error) {
      console.error('Admission face enrollment failed.', error)
      response.status(503).json({
        error:
          error instanceof Error && error.message.includes('BIOMETRIC_ENCRYPTION_KEY')
            ? error.message
            : 'Facial registration is temporarily unavailable.',
      })
    }
  },
)

router.post(
  '/residents/:residentId/face-enrollment',
  requireRoles('admin', 'social_worker'),
  async (request, response) => {
    const residentId = parseUuid(request.params.residentId)
    const parsed = enrollmentSchema.safeParse(request.body)

    if (!residentId.success || !parsed.success || !request.auth) {
      response.status(400).json({ error: 'Confirm biometric consent and capture a valid face.' })
      return
    }

    try {
      const enrollment = await saveEnrollment(
        { residentId: residentId.data },
        parsed.data.descriptor,
        request.auth.accountId,
      )

      if (!enrollment) {
        response.status(404).json({ error: 'Active resident record not found.' })
        return
      }

      response.status(201).json({ enrollment })
    } catch (error) {
      console.error('Resident face enrollment failed.', error)
      response.status(503).json({
        error:
          error instanceof Error && error.message.includes('BIOMETRIC_ENCRYPTION_KEY')
            ? error.message
            : 'Facial registration is temporarily unavailable.',
      })
    }
  },
)

router.post(
  '/identification/face',
  requireCaregiverPortal,
  async (request, response) => {
    const parsed = identificationSchema.safeParse(request.body)

    if (!parsed.success || !request.auth) {
      response.status(400).json({ error: 'Capture a valid face and try again.' })
      return
    }
    const staffId = request.auth.accountId

    try {
      if (await getFailureCount(parsed.data.sessionId, 'face') >= 50) {
        response.status(429).json({
          error: 'This session has reached the maximum number of failed face attempts. Try QR identification or use manual search if it is available.',
        })
        return
      }

      const result = await getDatabasePool().query<{
        residentId: string
        descriptorCiphertext: Buffer
        descriptorNonce: Buffer
        descriptorAuthTag: Buffer
      }>(
        `SELECT r.id AS "residentId",
                f.descriptor_ciphertext AS "descriptorCiphertext",
                f.descriptor_nonce AS "descriptorNonce",
                f.descriptor_auth_tag AS "descriptorAuthTag"
         FROM resident_face_enrollments f
         JOIN residents r ON r.id = f.resident_id
         WHERE f.revoked_at IS NULL AND r.status = 'active'`,
      )
      let closest: { residentId: string; distance: number } | null = null

      for (const enrollment of result.rows) {
        const enrolled = decryptFaceDescriptor(
          enrollment.descriptorCiphertext,
          enrollment.descriptorNonce,
          enrollment.descriptorAuthTag,
        )
        const distance = faceDescriptorDistance(parsed.data.descriptor, enrolled)

        if (distance <= faceMatchDistanceThreshold && (!closest || distance < closest.distance)) {
          closest = { residentId: enrollment.residentId, distance }
        }
      }

      if (!closest) {
        const failures = await transaction((client) =>
          recordFailure(client, parsed.data.sessionId, 'face', staffId),
        )
        response.status(404).json({
          error: 'No matching face was found. Ask the caregiver to try again.',
          failures,
          manualSearchThreshold: 20,
        })
        return
      }

      await recordCandidate(parsed.data.sessionId, 'face', closest.residentId, closest.distance)
      const preview = await getCandidatePreview(closest.residentId)

      if (!preview) {
        response.status(404).json({ error: 'The matched resident is no longer active.' })
        return
      }

      response.status(200).json({
        candidate: { ...preview, method: 'face', distance: closest.distance },
        caregiverConfirmationRequired: true,
      })
    } catch (error) {
      console.error('Face identification request failed.', error)
      response.status(503).json({
        error:
          error instanceof Error && error.message.includes('BIOMETRIC_ENCRYPTION_KEY')
            ? error.message
            : 'Facial identification is temporarily unavailable.',
      })
    }
  },
)

router.post(
  '/identification/failure',
  requireCaregiverPortal,
  async (request, response) => {
    const parsed = failedIdentificationSchema.safeParse(request.body)

    if (!parsed.success || !request.auth) {
      response.status(400).json({ error: 'Record a valid failed identification attempt.' })
      return
    }

    const staffId = request.auth.accountId

    try {
      if (await getFailureCount(parsed.data.sessionId, parsed.data.method) >= 50) {
        response.status(429).json({
          error: `This session has reached the maximum number of failed ${parsed.data.method === 'face' ? 'face' : 'QR'} attempts.`,
        })
        return
      }

      const failures = await transaction((client) =>
        recordFailure(client, parsed.data.sessionId, parsed.data.method, staffId),
      )
      const faceFailures =
        parsed.data.method === 'face'
          ? failures
          : await getFailureCount(parsed.data.sessionId, 'face')
      const qrFailures =
        parsed.data.method === 'qr'
          ? failures
          : await getFailureCount(parsed.data.sessionId, 'qr')

      response.status(200).json({
        faceFailures,
        qrFailures,
        manualSearchAvailable: faceFailures >= 20 && qrFailures >= 20,
      })
    } catch (error) {
      console.error('Failed identification attempt could not be recorded.', error)
      response.status(503).json({ error: 'The failed identification attempt could not be recorded.' })
    }
  },
)

router.post(
  '/identification/qr',
  requireCaregiverPortal,
  async (request, response) => {
    const parsed = qrScanSchema.safeParse(request.body)

    if (!parsed.success || !request.auth) {
      response.status(400).json({ error: 'Scan a valid Kanlungan ni Maria QR wristband.' })
      return
    }
    const staffId = request.auth.accountId

    try {
      if (await getFailureCount(parsed.data.sessionId, 'qr') >= 50) {
        response.status(429).json({
          error: 'This session has reached the maximum number of failed QR attempts. Try facial identification or use manual search if it is available.',
        })
        return
      }

      if (!/^knm:[A-Za-z0-9_-]{43}$/.test(parsed.data.payload)) {
        const failures = await transaction((client) =>
          recordFailure(client, parsed.data.sessionId, 'qr', staffId),
        )
        response.status(404).json({
          error: 'This wristband could not be identified. Check the QR code and try again.',
          failures,
          manualSearchThreshold: 20,
        })
        return
      }

      const tokenHash = createHash('sha256').update(parsed.data.payload).digest()
      const result = await getDatabasePool().query<{ residentId: string }>(
        `SELECT r.id AS "residentId"
         FROM resident_qr_credentials q
         JOIN residents r ON r.id = q.resident_id
         WHERE q.token_hash = $1 AND q.revoked_at IS NULL AND r.status = 'active'`,
        [tokenHash],
      )
      const candidate = result.rows[0]

      if (!candidate) {
        const failures = await transaction((client) =>
          recordFailure(client, parsed.data.sessionId, 'qr', staffId),
        )
        response.status(404).json({
          error: 'This wristband could not be identified. Check the QR code and try again.',
          failures,
          manualSearchThreshold: 20,
        })
        return
      }

      await recordCandidate(parsed.data.sessionId, 'qr', candidate.residentId, null)
      const preview = await getCandidatePreview(candidate.residentId)

      if (!preview) {
        response.status(404).json({ error: 'The matched resident is no longer active.' })
        return
      }

      response.status(200).json({
        candidate: { ...preview, method: 'qr' },
        caregiverConfirmationRequired: true,
      })
    } catch (error) {
      console.error('QR identification request failed.', error)
      response.status(503).json({ error: 'QR identification is temporarily unavailable.' })
    }
  },
)

router.post(
  '/identification/manual-search',
  requireCaregiverPortal,
  async (request, response) => {
    const parsed = manualSearchSchema.safeParse(request.body)

    if (!parsed.success || !request.auth) {
      response.status(400).json({ error: 'Enter at least two characters to search residents.' })
      return
    }
    const staffId = request.auth.accountId

    try {
      const failures = await getDatabasePool().query<{ method: string; failureCount: number }>(
        `SELECT method, failure_count AS "failureCount"
         FROM resident_identification_failures
         WHERE session_id = $1 AND updated_at > now() - interval '4 hours'`,
        [parsed.data.sessionId],
      )
      const counts = new Map(failures.rows.map((row) => [row.method, row.failureCount]))
      const faceFailures = counts.get('face') ?? 0
      const qrFailures = counts.get('qr') ?? 0

      if (faceFailures < 20 || qrFailures < 20) {
        response.status(403).json({
          error: 'Manual search is available only after at least 20 failed face scans and 20 failed QR scans in this session.',
          faceFailures,
          qrFailures,
          threshold: 20,
          maximumFailures: 50,
        })
        return
      }

      const escapedQuery = parsed.data.query.replace(/[\\%_]/g, '\\$&')
      const result = await transaction(async (client) => {
        await client.query(
          `DELETE FROM resident_identification_candidates
           WHERE session_id = $1 AND method = 'manual'`,
          [parsed.data.sessionId],
        )
        const matches = await client.query<CandidatePreviewRow>(
          `SELECT ${candidatePreviewFields}
           FROM residents r
           ${candidatePreviewJoin}
           WHERE r.status = 'active'
             AND (r.full_name ILIKE $1 ESCAPE '\\' OR r.resident_number ILIKE $1 ESCAPE '\\')
           ORDER BY r.full_name
           LIMIT 30`,
          [`%${escapedQuery}%`],
        )

        for (const match of matches.rows) {
          await client.query(
            `INSERT INTO resident_identification_candidates (
               session_id, method, resident_id, match_distance
             ) VALUES ($1, 'manual', $2, NULL)`,
            [parsed.data.sessionId, match.residentId],
          )
        }

        return matches.rows
      })

      if (result.length === 0) {
        await getDatabasePool().query(
          `INSERT INTO outdoor_identification_attempts (
             id, session_id, method, successful, recorded_by
           )
           VALUES ($1, $2, 'manual', false, $3)`,
          [randomUUID(), parsed.data.sessionId, staffId],
        )
      }

      response.status(200).json({
        candidates: result.map((match) => ({
          ...mapCandidatePreview(match),
          method: 'manual',
        })),
        faceFailures,
        qrFailures,
      })
    } catch (error) {
      console.error('Manual resident search failed.', error)
      response.status(503).json({ error: 'Manual resident search is temporarily unavailable.' })
    }
  },
)

router.post(
  '/identification/reject',
  requireCaregiverPortal,
  async (request, response) => {
    const parsed = rejectionSchema.safeParse(request.body)

    if (!parsed.success || !request.auth) {
      response.status(400).json({ error: 'Choose a resident candidate to decline.' })
      return
    }
    const staffId = request.auth.accountId

    try {
      const rejected = await transaction(async (client) => {
        const candidate = await client.query(
          `SELECT resident_id
           FROM resident_identification_candidates
           WHERE session_id = $1 AND method = $2 AND resident_id = $3
             AND created_at > now() - interval '10 minutes'
           FOR UPDATE`,
          [parsed.data.sessionId, parsed.data.method, parsed.data.residentId],
        )

        if (!candidate.rows[0]) {
          return false
        }

        await client.query(
          `DELETE FROM resident_identification_candidates
           WHERE session_id = $1 AND method = $2 AND resident_id = $3`,
          [parsed.data.sessionId, parsed.data.method, parsed.data.residentId],
        )

        if (parsed.data.method !== 'manual') {
          await recordFailure(
            client,
            parsed.data.sessionId,
            parsed.data.method,
            staffId,
          )
        }

        return true
      })

      if (!rejected) {
        response.status(404).json({ error: 'The resident candidate expired. Scan again to continue.' })
        return
      }

      response.status(200).json({
        faceFailures: await getFailureCount(parsed.data.sessionId, 'face'),
        qrFailures: await getFailureCount(parsed.data.sessionId, 'qr'),
      })
    } catch (error) {
      console.error('Resident candidate rejection failed.', error)
      response.status(503).json({ error: 'The resident candidate could not be declined right now.' })
    }
  },
)

router.post(
  '/identification/confirm',
  requireCaregiverPortal,
  async (request, response) => {
    const parsed = confirmationSchema.safeParse(request.body)

    if (!parsed.success || !request.auth) {
      response.status(400).json({ error: 'Choose a resident candidate to confirm.' })
      return
    }
    const staffId = request.auth.accountId

    try {
      const resident = await transaction(async (client) => {
        const candidate = await client.query<{
          match_distance: number | null
          resident_id: string
        }>(
          `SELECT c.resident_id, c.match_distance
           FROM resident_identification_candidates c
           JOIN residents r ON r.id = c.resident_id
           WHERE c.session_id = $1 AND c.method = $2 AND c.resident_id = $3
             AND c.created_at > now() - interval '10 minutes'
             AND r.status = 'active'
           FOR UPDATE OF r`,
          [parsed.data.sessionId, parsed.data.method, parsed.data.residentId],
        )

        if (!candidate.rows[0]) {
          return null
        }

        await client.query(
          `INSERT INTO resident_identification_events (
             id, session_id, method, resident_id, confirmed_by, match_distance
           )
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            randomUUID(),
            parsed.data.sessionId,
            parsed.data.method,
            parsed.data.residentId,
            staffId,
            candidate.rows[0].match_distance,
          ],
        )
        await client.query(
          `INSERT INTO outdoor_identification_attempts (
             id, session_id, method, successful, resident_id,
             recorded_by
           )
           VALUES ($1, $2, $3, true, $4, $5)`,
          [
            randomUUID(),
            parsed.data.sessionId,
            parsed.data.method,
            parsed.data.residentId,
            staffId,
          ],
        )
        const result = await client.query(
          `SELECT r.id, r.resident_number AS "residentNumber",
                  r.full_name AS "fullName",
                  CASE WHEN EXISTS (
                    SELECT 1 FROM outdoor_visits v
                    WHERE v.resident_id = r.id AND v.status = 'outside'
                  ) THEN 'out' ELSE 'in' END AS "outdoorStatus"
           FROM residents r
           WHERE r.id = $1 AND r.status = 'active'`,
          [parsed.data.residentId],
        )

        return result.rows[0] ?? null
      })

      if (!resident) {
        response.status(404).json({ error: 'The identification candidate expired or is no longer active.' })
        return
      }

      response.status(200).json({ resident })
    } catch (error) {
      console.error('Resident identity confirmation failed.', error)
      response.status(503).json({ error: 'Resident identification could not be confirmed right now.' })
    }
  },
)

router.post(
  '/identification/movement',
  requireCaregiverPortal,
  async (request, response) => {
    const parsed = outdoorMovementSchema.safeParse(request.body)

    if (!parsed.success || !request.auth) {
      response.status(400).json({ error: 'Complete the required outing details and try again.' })
      return
    }
    const staffId = request.auth.accountId

    try {
      const result = await transaction(async (client) => {
        const activeResident = await client.query(
          `SELECT id FROM residents
           WHERE id = $1 AND status = 'active'
           FOR UPDATE`,
          [parsed.data.residentId],
        )

        if (!activeResident.rows[0]) {
          return { error: 'resident_unavailable' as const }
        }

        const identity = await client.query<{ match_distance: number | null }>(
          `SELECT match_distance
           FROM resident_identification_events
           WHERE session_id = $1 AND method = $2 AND resident_id = $3
             AND confirmed_by = $4
             AND confirmed_at > now() - interval '10 minutes'
           ORDER BY confirmed_at DESC
           LIMIT 1
           FOR UPDATE`,
          [
            parsed.data.sessionId,
            parsed.data.method,
            parsed.data.residentId,
            staffId,
          ],
        )

        if (!identity.rows[0]) {
          return { error: 'confirmation_expired' as const }
        }

        if (parsed.data.eventType === 'out') {
          const currentVisit = await client.query(
            `SELECT id FROM outdoor_visits
             WHERE resident_id = $1 AND status = 'outside'
             FOR UPDATE`,
            [parsed.data.residentId],
          )

          if (currentVisit.rows[0]) {
            return { error: 'already_outside' as const }
          }

          const staff = await client.query<{ full_name: string }>(
            `SELECT full_name FROM staff_accounts
             WHERE id = $1 AND status = 'active'`,
            [staffId],
          )

          if (!staff.rows[0]) {
            return { error: 'staff_unavailable' as const }
          }

          const numberResult = await client.query<{ next_number: string }>(
            `SELECT nextval('outdoor_visit_number_seq') AS next_number`,
          )
          const visitNumber = `OUT-${String(numberResult.rows[0].next_number).padStart(4, '0')}`
          const visitId = randomUUID()
          const visit = await client.query(
            `INSERT INTO outdoor_visits (
               id, visit_number, resident_id, purpose_key, purpose_other_detail,
               destination, accompanying_staff, expected_return_at,
               checked_out_by, notes
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             RETURNING id, notes`,
            [
              visitId,
              visitNumber,
              parsed.data.residentId,
              parsed.data.purposeKey,
              parsed.data.purposeKey === 'other'
                ? parsed.data.purposeOtherDetail
                : null,
              parsed.data.destination,
              staff.rows[0].full_name,
              parsed.data.expectedReturnAt,
              staffId,
              parsed.data.notes,
            ],
          )
          const event = await client.query(
            `INSERT INTO outdoor_movement_events (
               id, visit_id, movement_type, identification_method,
               confidence_percent, recorded_by
             )
             VALUES ($1, $2, 'out', $3, NULL, $4)
             RETURNING id, movement_type AS "eventType",
                       occurred_at AS "occurredAt"`,
            [
              randomUUID(),
              visitId,
              parsed.data.method,
              staffId,
            ],
          )

          return {
            event: { ...event.rows[0], notes: visit.rows[0].notes },
          }
        }

        const currentVisit = await client.query<{ id: string; notes: string | null }>(
          `SELECT id, notes FROM outdoor_visits
           WHERE resident_id = $1 AND status = 'outside'
           FOR UPDATE`,
          [parsed.data.residentId],
        )
        const visit = currentVisit.rows[0]

        if (!visit) {
          return { error: 'not_outside' as const }
        }

        await client.query(
          `UPDATE outdoor_visits
           SET status = 'returned', checked_in_at = now(), checked_in_by = $2
           WHERE id = $1`,
          [visit.id, staffId],
        )
        const event = await client.query(
          `INSERT INTO outdoor_movement_events (
             id, visit_id, movement_type, identification_method,
             confidence_percent, recorded_by
           )
           VALUES ($1, $2, 'in', $3, NULL, $4)
           RETURNING id, movement_type AS "eventType",
                     occurred_at AS "occurredAt"`,
          [
            randomUUID(),
            visit.id,
            parsed.data.method,
            staffId,
          ],
        )

        return { event: { ...event.rows[0], notes: visit.notes } }
      })

      if ('error' in result && result.error !== undefined) {
        if (result.error === 'confirmation_expired') {
          response.status(403).json({
            error: 'Confirm the resident again before recording a movement.',
          })
        } else if (result.error === 'already_outside') {
          response.status(409).json({
            error: 'This resident already has an open outing. Record their return instead.',
          })
        } else if (result.error === 'staff_unavailable') {
          response.status(409).json({ error: 'The caregiver account is no longer active.' })
        } else if (result.error === 'resident_unavailable') {
          response.status(409).json({ error: 'The resident record is no longer active.' })
        } else {
          response.status(409).json({ error: 'No open outing was found for this resident.' })
        }
        return
      }

      response.status(201).json(result)
    } catch (error) {
      console.error('Caregiver outdoor movement could not be recorded.', error)
      response.status(503).json({ error: 'The resident movement could not be saved right now.' })
    }
  },
)

router.post(
  '/residents/:residentId/qr-credential',
  requireRoles('admin', 'social_worker'),
  async (request, response) => {
    const residentId = parseUuid(request.params.residentId)

    if (!residentId.success || !request.auth) {
      response.status(400).json({ error: 'Choose a valid resident.' })
      return
    }

    try {
      const payload = `knm:${randomBytes(32).toString('base64url')}`
      const tokenHash = createHash('sha256').update(payload).digest()
      const credential = await transaction(async (client) => {
        const resident = await client.query(
          `SELECT id FROM residents WHERE id = $1 AND status = 'active' FOR UPDATE`,
          [residentId.data],
        )

        if (!resident.rows[0]) {
          return false
        }

        await client.query(
          `UPDATE resident_qr_credentials SET revoked_at = now()
           WHERE resident_id = $1 AND revoked_at IS NULL`,
          [residentId.data],
        )
        await client.query(
          `INSERT INTO resident_qr_credentials (id, resident_id, token_hash, issued_by)
           VALUES ($1, $2, $3, $4)`,
          [randomUUID(), residentId.data, tokenHash, request.auth?.accountId],
        )

        return true
      })

      if (!credential) {
        response.status(404).json({ error: 'Active resident record not found.' })
        return
      }

      response.status(201).json({
        qrPayload: payload,
        notice: 'This QR credential is shown once. Store or print it securely.',
      })
    } catch (error) {
      console.error('Resident QR credential issuance failed.', error)
      response.status(503).json({ error: 'The QR wristband could not be issued right now.' })
    }
  },
)

router.get(
  '/residents/:residentId/biometric-status',
  requireRoles('admin', 'social_worker'),
  async (request, response) => {
    const residentId = parseUuid(request.params.residentId)

    if (!residentId.success) {
      response.status(400).json({ error: 'Choose a valid resident.' })
      return
    }

    try {
      const result = await getDatabasePool().query(
        `SELECT EXISTS(
                  SELECT 1 FROM resident_face_enrollments
                  WHERE resident_id = r.id AND revoked_at IS NULL
                ) AS "faceEnrolled",
                (SELECT registered_at FROM resident_face_enrollments
                 WHERE resident_id = r.id AND revoked_at IS NULL
                 ORDER BY registered_at DESC LIMIT 1) AS "faceRegisteredAt",
                (SELECT model_version FROM resident_face_enrollments
                 WHERE resident_id = r.id AND revoked_at IS NULL
                 ORDER BY registered_at DESC LIMIT 1) AS "faceModelVersion",
                EXISTS(
                  SELECT 1 FROM resident_qr_credentials
                  WHERE resident_id = r.id AND revoked_at IS NULL
                ) AS "qrIssued",
                (SELECT issued_at FROM resident_qr_credentials
                 WHERE resident_id = r.id AND revoked_at IS NULL
                 ORDER BY issued_at DESC LIMIT 1) AS "qrIssuedAt"
         FROM residents r WHERE r.id = $1`,
        [residentId.data],
      )

      if (!result.rows[0]) {
        response.status(404).json({ error: 'Resident record not found.' })
        return
      }

      response.status(200).json({ biometrics: result.rows[0] })
    } catch (error) {
      console.error('Resident biometric status request failed.', error)
      response.status(503).json({ error: 'Biometric status is temporarily unavailable.' })
    }
  },
)

router.get(
  '/identification/failure-counts',
  requireCaregiverPortal,
  async (request, response) => {
    const sessionId = z.string().uuid().safeParse(request.query.sessionId)

    if (!sessionId.success) {
      response.status(400).json({ error: 'Start a valid identification session.' })
      return
    }

    try {
      const result = await getDatabasePool().query<{ method: string; failureCount: number }>(
        `SELECT method, failure_count AS "failureCount"
         FROM resident_identification_failures
         WHERE session_id = $1 AND updated_at > now() - interval '4 hours'`,
        [sessionId.data],
      )
      const counts = Object.fromEntries(result.rows.map((row) => [row.method, row.failureCount]))

      response.status(200).json({
        faceFailures: counts.face ?? 0,
        qrFailures: counts.qr ?? 0,
        manualSearchAvailable: (counts.face ?? 0) >= 20 && (counts.qr ?? 0) >= 20,
      })
    } catch (error) {
      console.error('Identification failure count request failed.', error)
      response.status(503).json({ error: 'Identification status is temporarily unavailable.' })
    }
  },
)

export default router
