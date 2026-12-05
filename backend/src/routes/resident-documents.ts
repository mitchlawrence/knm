import { randomUUID } from 'node:crypto'
import { basename, extname } from 'node:path'
import { Router, type NextFunction, type Request, type Response } from 'express'
import multer from 'multer'
import type { QueryResultRow } from 'pg'
import { z } from 'zod'
import { requireAccessToken } from '../auth/require-access-token.js'
import { getDatabasePool } from '../db/pool.js'
import {
  deleteAuthenticatedFile,
  getAuthenticatedDownloadUrl,
  isAuthenticatedFileAvailable,
  uploadAuthenticatedFile,
} from '../storage/cloudinary.js'

interface DocumentRow extends QueryResultRow {
  id: string
  documentType: 'profile_photo' | 'identification' | 'referral' | 'medical' | 'other'
  fileName: string
  contentType: string
  fileSizeBytes: number
  otherDetail: string | null
  cloudinaryPublicId: string
  cloudinaryResourceType: 'image' | 'raw'
  cloudinaryFormat: string
  uploadedAt: Date
}

const maximumFileSize = 10 * 1024 * 1024
const permittedMimeTypes = new Map<string, 'image' | 'raw'>([
  ['image/jpeg', 'image'],
  ['image/png', 'image'],
  ['image/webp', 'image'],
  ['application/pdf', 'raw'],
])

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maximumFileSize, files: 1 },
})

const documentInputSchema = z
  .object({
    documentType: z.enum(['profile_photo', 'identification', 'referral', 'medical', 'other']),
    otherDetail: z.string().trim().max(160).nullable(),
  })
  .strict()
  .refine(
    (document) =>
      document.documentType !== 'other' ||
      Boolean(document.otherDetail && document.otherDetail.length >= 2),
    {
      path: ['otherDetail'],
      message: 'Describe the document type when Other is selected.',
    },
  )

function requireRoles(...roles: string[]) {
  return (request: Request, response: Response, next: NextFunction) => {
    if (!request.auth) {
      response.status(401).json({ error: 'Authentication is required.' })
      return
    }

    if (!roles.includes(request.auth.roleKey)) {
      response.status(403).json({ error: 'You do not have permission to access this document.' })
      return
    }

    next()
  }
}

function parseUuid(value: string | string[]) {
  return z.string().uuid().safeParse(value)
}

function parseUpload(request: Request, response: Response, next: NextFunction) {
  upload.single('file')(request, response, (error: unknown) => {
    if (error instanceof multer.MulterError) {
      const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400
      response.status(status).json({
        error:
          error.code === 'LIMIT_FILE_SIZE'
            ? 'Files must be 10 MB or smaller.'
            : 'Upload one supported document at a time.',
      })
      return
    }

    if (error) {
      next(error)
      return
    }

    next()
  })
}

function isValidFileSignature(file: Express.Multer.File) {
  const buffer = file.buffer

  if (file.mimetype === 'image/jpeg') {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
  }

  if (file.mimetype === 'image/png') {
    return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  }

  if (file.mimetype === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP'
    )
  }

  if (file.mimetype === 'application/pdf') {
    return buffer.length >= 5 && buffer.toString('ascii', 0, 5) === '%PDF-'
  }

  return false
}

function safeFileName(fileName: string) {
  const normalized = fileName.replaceAll('\\', '/')
  const name = [...basename(normalized)]
    .filter((character) => {
      const codePoint = character.codePointAt(0) ?? 0
      return codePoint >= 32 && codePoint !== 127
    })
    .join('')
    .trim()
  return name.slice(0, 255)
}

const router = Router()
router.use(requireAccessToken)

async function listDocuments(
  subject: { residentId: string } | { admissionId: string },
  response: Response,
) {
  const subjectColumn = 'residentId' in subject ? 'resident_id' : 'admission_id'
  const subjectId = 'residentId' in subject ? subject.residentId : subject.admissionId

  try {
    const result = await getDatabasePool().query<DocumentRow>(
      `SELECT id, document_type AS "documentType", file_name AS "fileName",
              content_type AS "contentType", file_size_bytes AS "fileSizeBytes",
              other_detail AS "otherDetail", cloudinary_public_id AS "cloudinaryPublicId",
              cloudinary_resource_type AS "cloudinaryResourceType",
              cloudinary_format AS "cloudinaryFormat", uploaded_at AS "uploadedAt"
       FROM resident_documents
       WHERE ${subjectColumn} = $1
       ORDER BY uploaded_at DESC`,
      [subjectId],
    )

    const documents = await Promise.all(
      result.rows.map(async (document) => {
        let fileAvailable: boolean | null
        try {
          fileAvailable = await isAuthenticatedFileAvailable(
            document.cloudinaryPublicId,
            document.cloudinaryResourceType,
          )
        } catch (error) {
          console.error('Resident document availability check failed.', {
            documentId: document.id,
            error,
          })
          fileAvailable = null
        }
        const {
          cloudinaryPublicId: _publicId,
          cloudinaryResourceType: _resourceType,
          cloudinaryFormat: _format,
          ...metadata
        } = document

        return { ...metadata, fileAvailable }
      }),
    )

    response.status(200).json({
      documents: documents.filter((document) => document.fileAvailable !== false),
    })
  } catch (error) {
    console.error('Resident document list request failed.', error)
    response.status(503).json({ error: 'Resident document metadata is temporarily unavailable.' })
  }
}

async function createDocument(
  subject: { residentId: string } | { admissionId: string },
  request: Request,
  response: Response,
) {
  const parsed = documentInputSchema.safeParse({
    documentType: request.body.documentType,
    otherDetail: request.body.otherDetail || null,
  })
  const file = request.file

  if (!parsed.success || !file || !request.auth) {
    response.status(400).json({ error: 'Choose a supported file and complete its document details.' })
    return
  }

  const resourceType = permittedMimeTypes.get(file.mimetype)
  const fileName = safeFileName(file.originalname)

  if (
    !resourceType ||
    !fileName ||
    file.size < 1 ||
    file.size > maximumFileSize ||
    !isValidFileSignature(file) ||
    (parsed.data.documentType === 'profile_photo' && resourceType !== 'image')
  ) {
    response.status(400).json({
      error: 'Upload a JPEG, PNG, WebP, or PDF file. Profile photos must be images.',
    })
    return
  }

  const publicId = randomUUID()
  let uploadedAsset: { publicId: string; resourceType: 'image' | 'raw' } | null = null

  try {
    const uploaded = await uploadAuthenticatedFile(file.buffer, {
      publicId,
      resourceType,
      originalFileName: fileName,
    })
    const uploadedPublicId = uploaded.public_id
    uploadedAsset = { publicId: uploadedPublicId, resourceType }
    const subjectColumn = 'residentId' in subject ? 'resident_id' : 'admission_id'
    const subjectId = 'residentId' in subject ? subject.residentId : subject.admissionId
    const activeCondition =
      'residentId' in subject ? "AND status = 'active'" : "AND status = 'in_progress'"
    const result = await getDatabasePool().query<DocumentRow>(
      `INSERT INTO resident_documents (
         id, ${subjectColumn}, document_type, file_name, content_type,
         file_size_bytes, other_detail, cloudinary_resource_type,
         cloudinary_format, cloudinary_public_id, uploaded_by
       )
       SELECT $1, id, $2, $3, $4, $5, $6, $7, $8, $9, $10
       FROM ${'residentId' in subject ? 'residents' : 'admissions'}
       WHERE id = $11 ${activeCondition}
       RETURNING id, document_type AS "documentType", file_name AS "fileName",
                 content_type AS "contentType", file_size_bytes AS "fileSizeBytes",
                 other_detail AS "otherDetail", uploaded_at AS "uploadedAt"`,
      [
        randomUUID(),
        parsed.data.documentType,
        fileName,
        file.mimetype,
        file.size,
        parsed.data.otherDetail,
        resourceType,
        uploaded.format || extname(fileName).slice(1).toLowerCase(),
        uploadedPublicId,
        request.auth.accountId,
        subjectId,
      ],
    )

    if (!result.rows[0]) {
      await deleteAuthenticatedFile(uploadedPublicId, resourceType)
      response.status(404).json({ error: 'The resident or open admission record was not found.' })
      return
    }

    response.status(201).json({ document: { ...result.rows[0], fileAvailable: true } })
  } catch (error) {
    console.error('Resident document upload failed.', error)
    if (uploadedAsset) {
      try {
        await deleteAuthenticatedFile(uploadedAsset.publicId, uploadedAsset.resourceType)
      } catch (cleanupError) {
        console.error('Unattached Cloudinary file cleanup failed.', cleanupError)
      }
    }

    response.status(503).json({
      error:
        !uploadedAsset && error instanceof Error && error.message.includes('CLOUDINARY_URL')
          ? 'Private image storage is not configured. Set CLOUDINARY_URL for the backend and try again.'
          : !uploadedAsset
            ? 'Private image storage is currently unavailable. Check the backend Cloudinary service and try again.'
            : 'The image reached private storage, but its resident record could not be saved. Check the backend database and retry.',
    })
  }
}

router.get('/residents/:residentId/documents', requireRoles('admin', 'social_worker', 'nurse'), async (request, response) => {
  const residentId = parseUuid(request.params.residentId)

  if (!residentId.success) {
    response.status(400).json({ error: 'Choose a valid resident.' })
    return
  }

  await listDocuments({ residentId: residentId.data }, response)
})

router.post(
  '/residents/:residentId/documents',
  requireRoles('admin', 'social_worker'),
  parseUpload,
  async (request, response) => {
    const residentId = parseUuid(request.params.residentId)

    if (!residentId.success) {
      response.status(400).json({ error: 'Choose a valid resident.' })
      return
    }

    await createDocument({ residentId: residentId.data }, request, response)
  },
)

router.get(
  '/admissions/:admissionId/documents',
  requireRoles('admin', 'social_worker', 'nurse'),
  async (request, response) => {
    const admissionId = parseUuid(request.params.admissionId)

    if (!admissionId.success) {
      response.status(400).json({ error: 'Choose a valid admission application.' })
      return
    }

    await listDocuments({ admissionId: admissionId.data }, response)
  },
)

router.post(
  '/admissions/:admissionId/documents',
  requireRoles('admin', 'social_worker'),
  parseUpload,
  async (request, response) => {
    const admissionId = parseUuid(request.params.admissionId)

    if (!admissionId.success) {
      response.status(400).json({ error: 'Choose a valid admission application.' })
      return
    }

    await createDocument({ admissionId: admissionId.data }, request, response)
  },
)

router.get(
  '/documents/:documentId/download',
  requireRoles('admin', 'social_worker', 'nurse'),
  async (request, response) => {
    const documentId = parseUuid(request.params.documentId)

    if (!documentId.success) {
      response.status(400).json({ error: 'Choose a valid resident document.' })
      return
    }

    try {
      const result = await getDatabasePool().query<DocumentRow>(
        `SELECT id, cloudinary_public_id AS "cloudinaryPublicId",
                cloudinary_resource_type AS "cloudinaryResourceType",
                cloudinary_format AS "cloudinaryFormat"
         FROM resident_documents WHERE id = $1`,
        [documentId.data],
      )
      const document = result.rows[0]

      if (!document) {
        response.status(404).json({ error: 'Resident document not found.' })
        return
      }

      const expiresAt = Math.floor(Date.now() / 1000) + 60
      const url = getAuthenticatedDownloadUrl(
        document.cloudinaryPublicId,
        document.cloudinaryFormat,
        document.cloudinaryResourceType,
        expiresAt,
        request.query.disposition !== 'inline',
      )
      response.status(200).json({ url, expiresAt })
    } catch (error) {
      console.error('Resident document download signing failed.', error)
      response.status(503).json({
        error:
          error instanceof Error && error.message.includes('CLOUDINARY_URL')
            ? error.message
            : 'The document download is temporarily unavailable.',
      })
    }
  },
)

export default router
