import { create } from 'zustand'
import type { AuthSession } from './api'

interface AuthState {
  accessToken: string | null
  session: AuthSession | null
  setAuthenticated: (accessToken: string, session: AuthSession) => void
  clearAuthentication: () => void
}

export const useAuthStore = create<AuthState>((set) => ({
  accessToken: null,
  session: null,
  setAuthenticated: (accessToken, session) => set({ accessToken, session }),
  clearAuthentication: () => set({ accessToken: null, session: null }),
}))
