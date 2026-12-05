import { v2 as cloudinary } from 'cloudinary'
import type { UploadApiResponse } from 'cloudinary'

function configureCloudinary() {
  const configuredUrl = process.env.CLOUDINARY_URL

  if (!configuredUrl) {
    throw new Error('CLOUDINARY_URL must be configured before uploading resident files.')
  }

  const parsedUrl = new URL(configuredUrl)

  if (
    parsedUrl.protocol !== 'cloudinary:' ||
    !parsedUrl.hostname ||
    !parsedUrl.username ||
    !parsedUrl.password
  ) {
    throw new Error('CLOUDINARY_URL must contain the Cloudinary API key, secret, and cloud name.')
  }

  cloudinary.config({
    cloud_name: parsedUrl.hostname,
    api_key: decodeURIComponent(parsedUrl.username),
    api_secret: decodeURIComponent(parsedUrl.password),
    secure: true,
  })

  return cloudinary
}

export async function uploadAuthenticatedFile(
  buffer: Buffer,
  options: {
    publicId: string
    resourceType: 'image' | 'raw'
    originalFileName: string
  },
) {
  const client = configureCloudinary()

  return new Promise<UploadApiResponse>((resolve, reject) => {
    const stream = client.uploader.upload_stream(
      {
        access_mode: 'authenticated',
        discard_original_filename: true,
        folder: 'knm/resident-records',
        overwrite: false,
        public_id: options.publicId,
        resource_type: options.resourceType,
        type: 'authenticated',
        use_filename: false,
        filename_override: options.originalFileName,
      },
      (error, result) => {
        if (error) {
          reject(error)
        } else if (result) {
          resolve(result)
        } else {
          reject(new Error('Cloudinary returned no uploaded file.'))
        }
      },
    )

    stream.end(buffer)
  })
}

export async function deleteAuthenticatedFile(
  publicId: string,
  resourceType: 'image' | 'raw',
) {
  return configureCloudinary().uploader.destroy(publicId, {
    resource_type: resourceType,
    type: 'authenticated',
    invalidate: true,
  })
}

function hasHttpStatus(error: unknown, statusCode: number) {
  if (typeof error !== 'object' || error === null) {
    return false
  }

  if ('http_code' in error && error.http_code === statusCode) {
    return true
  }

  return (
    'error' in error &&
    typeof error.error === 'object' &&
    error.error !== null &&
    'http_code' in error.error &&
    error.error.http_code === statusCode
  )
}

export async function isAuthenticatedFileAvailable(
  publicId: string,
  resourceType: 'image' | 'raw',
) {
  try {
    await configureCloudinary().api.resource(publicId, {
      resource_type: resourceType,
      type: 'authenticated',
    })
    return true
  } catch (error) {
    if (hasHttpStatus(error, 404)) {
      return false
    }

    throw error
  }
}

export function getAuthenticatedDownloadUrl(
  publicId: string,
  format: string,
  resourceType: 'image' | 'raw',
  expiresAt: number,
  attachment = true,
) {
  const client = configureCloudinary()

  return client.utils.private_download_url(publicId, format, {
    attachment,
    expires_at: expiresAt,
    resource_type: resourceType,
    type: 'authenticated',
  })
}
