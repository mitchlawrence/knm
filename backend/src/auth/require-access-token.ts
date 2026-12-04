import type { NextFunction, Request, Response } from 'express'
import { verifyAccessToken, type AccessTokenIdentity } from './tokens.js'

declare global {
  namespace Express {
    interface Request {
      auth?: AccessTokenIdentity
    }
  }
}

export async function requireAccessToken(
  request: Request,
  response: Response,
  next: NextFunction,
) {
  const authorization = request.get('authorization') ?? ''
  const match = /^Bearer ([^\s]+)$/.exec(authorization)

  if (!match) {
    response.status(401).json({ error: 'Authentication is required.' })
    return
  }

  const identity = await verifyAccessToken(match[1])

  if (!identity) {
    response.status(401).json({ error: 'Your access token is invalid or expired.' })
    return
  }

  request.auth = identity
  next()
}
