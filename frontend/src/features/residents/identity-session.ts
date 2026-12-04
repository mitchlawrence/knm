const identitySessionStorageKey = 'knm.identification-session'

export function getIdentitySessionId() {
  let sessionId = window.sessionStorage.getItem(identitySessionStorageKey)

  if (!sessionId) {
    sessionId = window.crypto.randomUUID()
    window.sessionStorage.setItem(identitySessionStorageKey, sessionId)
  }

  return sessionId
}
