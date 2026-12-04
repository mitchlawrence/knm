export type AccessContext = 'mis' | 'outdoor'

export function canAccessContext(roleKey: string, context: AccessContext) {
  return context === 'mis' || roleKey === 'caregiver'
}
