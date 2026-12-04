import bcrypt from 'bcryptjs'

const saltRounds = 12
const minimumPasswordLength = 12
const maximumPasswordBytes = 72
const bcryptHashPattern = /^\$2[ab]\$12\$[./A-Za-z0-9]{53}$/
const dummyHash = bcrypt.hash('knm-invalid-account-password', saltRounds)

export async function hashPassword(password: string) {
  if (
    password.length < minimumPasswordLength ||
    Buffer.byteLength(password, 'utf8') > maximumPasswordBytes
  ) {
    throw new Error('Passwords must be at least 12 characters and no more than 72 UTF-8 bytes.')
  }

  return bcrypt.hash(password, saltRounds)
}

export async function verifyPassword(password: string, encodedHash: string) {
  const isValidHash = bcryptHashPattern.test(encodedHash)
  const hash = isValidHash ? encodedHash : await dummyHash
  const passwordMatches = await bcrypt.compare(password, hash)

  return isValidHash && passwordMatches
}
