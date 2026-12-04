import LandingPage from './features/public/pages/landing-page'
import SignInPage from './features/auth/pages/sign-in-page'
import ProtectedWorkspacePage from './features/auth/pages/protected-workspace-page'
import ForgotPasswordPage from './features/auth/pages/forgot-password-page'
import ResetPasswordPage from './features/auth/pages/reset-password-page'
import StaffManagementPage from './features/admin/pages/staff-management-page'
import ResidentManagementPage from './features/residents/pages/resident-management-page'
import AdmissionsManagementPage from './features/residents/pages/admissions-management-page'

export default function App() {
  const path = window.location.pathname

  if (path === '/forgot-password') {
    return <ForgotPasswordPage />
  }

  if (path === '/reset-password') {
    return <ResetPasswordPage />
  }

  if (path === '/mis/staff') {
    return <StaffManagementPage />
  }

  if (path === '/mis/residents') {
    return <ResidentManagementPage />
  }

  if (path === '/mis/admissions') {
    return <AdmissionsManagementPage />
  }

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
