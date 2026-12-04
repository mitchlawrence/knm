import { randomUUID } from 'node:crypto'
import { errors, jwtVerify, SignJWT } from 'jose'
import type { AccessContext } from './access.js'

const issuer = 'kanlungan-ni-maria'
const accessAudience = 'knm-api'
const refreshAudience = 'knm-refresh'
const accessTokenLifetime = '15m'
export const refreshTokenLifetimeSeconds = 7 * 24 * 60 * 60

export interface AccessTokenIdentity {
  accountId: string
  sessionId: string
  context: AccessContext
  roleKey: string
  tokenType: 'access'
}

export interface RefreshTokenIdentity {
  accountId: string
  sessionId: string
  context: AccessContext
  tokenType: 'refresh'
}

function getSecret(name: 'ACCESS_TOKEN_SECRET' | 'REFRESH_TOKEN_SECRET') {
  const secret = process.env[name]

  if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new Error(`${name} must be configured with at least 32 random bytes.`)
  }

  return new TextEncoder().encode(secret)
}

export function assertTokenSecretsConfigured() {
  getSecret('ACCESS_TOKEN_SECRET')
  getSecret('REFRESH_TOKEN_SECRET')
}

export function getRefreshTokenExpiry(now = Date.now()) {
  return new Date(now + refreshTokenLifetimeSeconds * 1000)
}

export async function createAccessToken(identity: Omit<AccessTokenIdentity, 'tokenType'>) {
  return new SignJWT({
    context: identity.context,
    roleKey: identity.roleKey,
    tokenType: 'access',
    sid: identity.sessionId,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(issuer)
    .setAudience(accessAudience)
    .setSubject(identity.accountId)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime(accessTokenLifetime)
    .sign(getSecret('ACCESS_TOKEN_SECRET'))
}

export async function createRefreshToken(identity: Omit<RefreshTokenIdentity, 'tokenType'>) {
  return new SignJWT({
    context: identity.context,
    tokenType: 'refresh',
    sid: identity.sessionId,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(issuer)
    .setAudience(refreshAudience)
    .setSubject(identity.accountId)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime(`${refreshTokenLifetimeSeconds}s`)
    .sign(getSecret('REFRESH_TOKEN_SECRET'))
}

async function verifyToken(token: string, tokenType: 'access' | 'refresh') {
  const secretName = tokenType === 'access' ? 'ACCESS_TOKEN_SECRET' : 'REFRESH_TOKEN_SECRET'
  const audience = tokenType === 'access' ? accessAudience : refreshAudience
  const secret = getSecret(secretName)

  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ['HS256'],
      audience,
      issuer,
    })

    if (
      typeof payload.sub !== 'string' ||
      typeof payload.sid !== 'string' ||
      (payload.context !== 'mis' && payload.context !== 'outdoor') ||
      payload.tokenType !== tokenType
    ) {
      return null
    }

    if (tokenType === 'access') {
      if (typeof payload.roleKey !== 'string') {
        return null
      }

      return {
        accountId: payload.sub,
        sessionId: payload.sid,
        context: payload.context,
        roleKey: payload.roleKey,
        tokenType: 'access',
      } satisfies AccessTokenIdentity
    }

    return {
      accountId: payload.sub,
      sessionId: payload.sid,
      context: payload.context,
      tokenType: 'refresh',
    } satisfies RefreshTokenIdentity
  } catch (error) {
    if (error instanceof errors.JOSEError) {
      return null
    }

    throw error
  }
}

export async function verifyAccessToken(token: string) {
  const identity = await verifyToken(token, 'access')
  return identity?.tokenType === 'access' ? identity : null
}

export async function verifyRefreshToken(token: string) {
  const identity = await verifyToken(token, 'refresh')
  return identity?.tokenType === 'refresh' ? identity : null
}
