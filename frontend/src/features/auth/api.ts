import { useAuthStore } from './store'

export type AccessContext = 'mis' | 'outdoor'

export interface AuthenticatedStaff {
  id: string
  fullName: string
  roleKey: string
}

export interface AuthSession {
  staff: AuthenticatedStaff
  context: AccessContext
}

export interface AuthResponse {
  accessToken: string
  session: AuthSession
}

export interface PasswordResetResponse {
  message: string
}

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '')
let refreshPromise: Promise<AuthSession | null> | null = null

export function authApiUrl(path: string) {
  return `${apiBaseUrl}/api/auth${path}`
}

async function requestAuthSession() {
  const response = await fetch(authApiUrl('/refresh'), {
    method: 'POST',
    credentials: 'include',
  })

  if (!response.ok) {
    throw new Error('Session status could not be checked.')
  }

  const result = (await response.json()) as AuthResponse | { session: null }

  if (!result.session) {
    useAuthStore.getState().clearAuthentication()
    return null
  }

  useAuthStore.getState().setAuthenticated(result.accessToken, result.session)
  return result.session
}

export function restoreAuthSession() {
  if (!refreshPromise) {
    refreshPromise = requestAuthSession().finally(() => {
      refreshPromise = null
    })
  }

  return refreshPromise
}

export async function signOut() {
  const response = await fetch(authApiUrl('/logout'), {
    method: 'POST',
    credentials: 'include',
  })

  if (!response.ok) {
    const result = (await response.json()) as { error?: string }
    throw new Error(result.error ?? 'We could not end your session. Please try again.')
  }

  useAuthStore.getState().clearAuthentication()
}

export async function requestPasswordReset(email: string) {
  const response = await fetch(authApiUrl('/password-reset/request'), {
    method: 'POST',
    credentials: 'omit',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  const result = (await response.json()) as PasswordResetResponse & { error?: string }

  if (!response.ok) {
    throw new Error(result.error ?? 'We could not request a password reset. Please try again.')
  }

  return result.message
}

export async function confirmPasswordReset(
  token: string,
  password: string,
  passwordConfirmation: string,
) {
  const response = await fetch(authApiUrl('/password-reset/confirm'), {
    method: 'POST',
    credentials: 'omit',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, password, passwordConfirmation }),
  })
  const result = (await response.json()) as PasswordResetResponse & { error?: string }

  if (!response.ok) {
    throw new Error(result.error ?? 'We could not update your password. Please try again.')
  }

  return result.message
}

export async function authenticatedFetch(path: string, init: RequestInit = {}) {
  let accessToken = useAuthStore.getState().accessToken

  if (!accessToken) {
    const session = await restoreAuthSession()

    if (!session) {
      throw new Error('Sign in before accessing this feature.')
    }

    accessToken = useAuthStore.getState().accessToken
  }

  if (!accessToken) {
    throw new Error('Your sign-in session could not be restored. Please sign in again.')
  }

  const send = (token: string) => {
    const headers = new Headers(init.headers)
    headers.set('Authorization', `Bearer ${token}`)

    return fetch(`${apiBaseUrl}${path}`, {
      ...init,
      credentials: 'include',
      headers,
    })
  }

  let response = await send(accessToken)

  if (response.status !== 401) {
    return response
  }

  const session = await restoreAuthSession()

  if (!session) {
    return response
  }

  accessToken = useAuthStore.getState().accessToken

  if (!accessToken) {
    return response
  }

  response = await send(accessToken)
  return response
}
