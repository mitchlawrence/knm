import LandingPage from './features/public/pages/landing-page'
import SignInPage from './features/auth/pages/sign-in-page'

export default function App() {
  if (window.location.pathname === '/mis/login') {
    return <SignInPage context="mis" />
  }

  if (window.location.pathname === '/outdoor/login') {
    return <SignInPage context="outdoor" />
  }

  return <LandingPage />
}
