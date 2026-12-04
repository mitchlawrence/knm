import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export const faceDescriptorLength = 128
export const faceMatchDistanceThreshold = 0.5

export interface EncryptedDescriptor {
  ciphertext: Buffer
  nonce: Buffer
  authTag: Buffer
}

function getEncryptionKey() {
  const configuredKey = process.env.BIOMETRIC_ENCRYPTION_KEY

  if (!configuredKey) {
    throw new Error('BIOMETRIC_ENCRYPTION_KEY must be configured before storing biometric data.')
  }

  const key = Buffer.from(configuredKey, 'base64')

  if (key.length !== 32 || key.toString('base64') !== configuredKey) {
    throw new Error('BIOMETRIC_ENCRYPTION_KEY must be a base64-encoded 32-byte key.')
  }

  return key
}

export function encryptFaceDescriptor(descriptor: number[]): EncryptedDescriptor {
  const key = getEncryptionKey()
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.from(new Float32Array(descriptor).buffer)),
    cipher.final(),
  ])

  return { ciphertext, nonce, authTag: cipher.getAuthTag() }
}

export function decryptFaceDescriptor(
  ciphertext: Buffer,
  nonce: Buffer,
  authTag: Buffer,
) {
  const decipher = createDecipheriv('aes-256-gcm', getEncryptionKey(), nonce)
  decipher.setAuthTag(authTag)
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()])

  if (plaintext.byteLength !== faceDescriptorLength * Float32Array.BYTES_PER_ELEMENT) {
    throw new Error('Stored facial descriptor has an unexpected length.')
  }

  return Array.from(new Float32Array(plaintext.buffer, plaintext.byteOffset, faceDescriptorLength))
}

export function faceDescriptorDistance(left: number[], right: number[]) {
  if (left.length !== faceDescriptorLength || right.length !== faceDescriptorLength) {
    throw new Error('Facial descriptors must contain 128 values.')
  }

  let squaredDistance = 0

  for (let index = 0; index < faceDescriptorLength; index += 1) {
    const difference = left[index] - right[index]
    squaredDistance += difference * difference
  }

  return Math.sqrt(squaredDistance)
}
