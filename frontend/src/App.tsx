import LandingPage from './features/public/pages/landing-page'
import SignInPage from './features/auth/pages/sign-in-page'
import ProtectedWorkspacePage from './features/auth/pages/protected-workspace-page'

export default function App() {
  const path = window.location.pathname

  if (path === '/mis/login') {
    return <SignInPage context="mis" />
  }

  if (path === '/outdoor/login') {
    return <SignInPage context="outdoor" />
  }

  if (path === '/mis' || path.startsWith('/mis/')) {
    return <ProtectedWorkspacePage context="mis" />
  }

  if (path === '/outdoor' || path.startsWith('/outdoor/')) {
    return <ProtectedWorkspacePage context="outdoor" />
  }

  return <LandingPage />
}
