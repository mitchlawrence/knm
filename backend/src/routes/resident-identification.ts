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

const faceModelVersion = '@vladmandic/face-api-1.7.15/ssd_mobilenetv1'
const consentVersion = 'biometric-consent-v1'
const rateLimitBySession = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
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
    payload: z.string().regex(/^knm:[A-Za-z0-9_-]{43}$/),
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

function requireRoles(...roles: string[]) {
  return (request: Request, response: Response, next: NextFunction) => {
    if (!request.auth || !roles.includes(request.auth.roleKey)) {
      response.status(403).json({ error: 'Resident identification is not available for your staff role.' })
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

async function recordFailure(sessionId: string, method: 'face' | 'qr') {
  const result = await getDatabasePool().query<{ failure_count: number }>(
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

  return result.rows[0].failure_count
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
  requireRoles('admin', 'caregiver'),
  async (request, response) => {
    const parsed = identificationSchema.safeParse(request.body)

    if (!parsed.success) {
      response.status(400).json({ error: 'Capture a valid face and try again.' })
      return
    }

    try {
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
        const failures = await recordFailure(parsed.data.sessionId, 'face')
        response.status(404).json({
          error: 'No matching face was found. Ask the caregiver to try again.',
          failures,
          manualSearchThreshold: 20,
        })
        return
      }

      await recordCandidate(parsed.data.sessionId, 'face', closest.residentId, closest.distance)
      response.status(200).json({
        candidate: { residentId: closest.residentId, method: 'face', distance: closest.distance },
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
  '/identification/qr',
  requireRoles('admin', 'caregiver'),
  async (request, response) => {
    const parsed = qrScanSchema.safeParse(request.body)

    if (!parsed.success) {
      response.status(400).json({ error: 'Scan a valid Kanlungan ni Maria QR wristband.' })
      return
    }

    try {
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
        const failures = await recordFailure(parsed.data.sessionId, 'qr')
        response.status(404).json({
          error: 'This wristband could not be identified. Check the QR code and try again.',
          failures,
          manualSearchThreshold: 20,
        })
        return
      }

      await recordCandidate(parsed.data.sessionId, 'qr', candidate.residentId, null)
      response.status(200).json({
        candidate: { residentId: candidate.residentId, method: 'qr' },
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
  requireRoles('admin', 'caregiver'),
  async (request, response) => {
    const parsed = manualSearchSchema.safeParse(request.body)

    if (!parsed.success) {
      response.status(400).json({ error: 'Enter at least two characters to search residents.' })
      return
    }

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
        const matches = await client.query<{
          id: string
          residentNumber: string
          fullName: string
        }>(
          `SELECT id, resident_number AS "residentNumber", full_name AS "fullName"
           FROM residents
           WHERE status = 'active'
             AND (full_name ILIKE $1 ESCAPE '\\' OR resident_number ILIKE $1 ESCAPE '\\')
           ORDER BY full_name
           LIMIT 30`,
          [`%${escapedQuery}%`],
        )

        for (const match of matches.rows) {
          await client.query(
            `INSERT INTO resident_identification_candidates (
               session_id, method, resident_id, match_distance
             ) VALUES ($1, 'manual', $2, NULL)`,
            [parsed.data.sessionId, match.id],
          )
        }

        return matches.rows
      })

      response.status(200).json({
        candidates: result.map((match) => ({
          residentId: match.id,
          residentNumber: match.residentNumber,
          fullName: match.fullName,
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
  '/identification/confirm',
  requireRoles('admin', 'caregiver'),
  async (request, response) => {
    const parsed = confirmationSchema.safeParse(request.body)

    if (!parsed.success || !request.auth) {
      response.status(400).json({ error: 'Choose a resident candidate to confirm.' })
      return
    }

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
             AND r.status = 'active'`,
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
            request.auth?.accountId,
            candidate.rows[0].match_distance,
          ],
        )
        const result = await client.query(
          `SELECT id, resident_number AS "residentNumber", full_name AS "fullName",
                  sex, birth_date::text AS "birthDate",
                  estimated_age AS "estimatedAge"
           FROM residents WHERE id = $1 AND status = 'active'`,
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
  requireRoles('admin', 'caregiver'),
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
