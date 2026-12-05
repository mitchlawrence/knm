import { lazy, Suspense } from 'react'
import LandingPage from './features/public/pages/landing-page'
import SignInPage from './features/auth/pages/sign-in-page'
import ProtectedWorkspacePage from './features/auth/pages/protected-workspace-page'
import ForgotPasswordPage from './features/auth/pages/forgot-password-page'
import ResetPasswordPage from './features/auth/pages/reset-password-page'
import StaffManagementPage from './features/admin/pages/staff-management-page'
import ResidentManagementOverviewPage from './features/residents/pages/resident-management-overview-page'
import ResidentManagementPage from './features/residents/pages/resident-management-page'
import AdmissionsManagementPage from './features/residents/pages/admissions-management-page'
import ResidentProfilePage from './features/residents/pages/resident-profile-page'
import RoomManagementPage from './features/residents/pages/room-management-page'
import CaseRecordsPage from './features/residents/pages/case-records-page'
import HealthRecordsPage from './features/residents/pages/health-records-page'

const ResidentIdentificationPage = lazy(
  () => import('./features/residents/pages/resident-identification-page'),
)
const MaintenancePage = lazy(() => import('./features/maintenance/pages/maintenance-page'))
const SupplyInventoryPage = lazy(() => import('./features/inventory/pages/supply-inventory-page'))
const AssetManagementPage = lazy(() => import('./features/inventory/pages/asset-management-page'))
const DonationsIncomePage = lazy(() => import('./features/mis/pages/donations-income-page'))
const OutdoorLogsPage = lazy(() => import('./features/mis/pages/outdoor-logs-page'))
const DatabaseManagementPage = lazy(() => import('./features/mis/pages/database-management-page'))
const ActivityLogsPage = lazy(() => import('./features/mis/pages/activity-logs-page'))
const ReportsPage = lazy(() => import('./features/mis/pages/reports-page'))

function PageLoading({ label }: { label: string }) {
  return <main className="grid min-h-screen place-items-center bg-rose-50 text-sm text-wine-900">Loading {label}</main>
}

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
    return <ResidentManagementOverviewPage />
  }

  if (path === '/mis/residents/list') {
    return <ResidentManagementPage />
  }

  if (/^\/mis\/residents\/[^/]+$/.test(path)) {
    return <ResidentProfilePage />
  }

  if (path === '/mis/admissions' || /^\/mis\/admissions\/[^/]+$/.test(path)) {
    return <AdmissionsManagementPage />
  }

  if (path === '/mis/cases' || /^\/mis\/cases\/[^/]+$/.test(path)) {
    return <CaseRecordsPage />
  }

  if (path === '/mis/health') {
    return <HealthRecordsPage />
  }

  if (path.startsWith('/mis/maintenance')) {
    return <Suspense fallback={<PageLoading label="maintenance" />}><MaintenancePage /></Suspense>
  }

  if (path.startsWith('/mis/inventory')) {
    return <Suspense fallback={<PageLoading label="supply inventory" />}><SupplyInventoryPage /></Suspense>
  }

  if (path.startsWith('/mis/assets')) {
    return <Suspense fallback={<PageLoading label="asset management" />}><AssetManagementPage /></Suspense>
  }

  if (path === '/mis/donations') {
    return <Suspense fallback={<PageLoading label="donations and income" />}><DonationsIncomePage /></Suspense>
  }

  if (path === '/mis/outdoor-logs') {
    return <Suspense fallback={<PageLoading label="outdoor movement logs" />}><OutdoorLogsPage /></Suspense>
  }

  if (path === '/mis/database') {
    return <Suspense fallback={<PageLoading label="database management" />}><DatabaseManagementPage /></Suspense>
  }

  if (path === '/mis/activity') {
    return <Suspense fallback={<PageLoading label="activity logs" />}><ActivityLogsPage /></Suspense>
  }

  if (path === '/mis/reports') {
    return <Suspense fallback={<PageLoading label="reports" />}><ReportsPage /></Suspense>
  }

  if (path === '/mis/rooms' || /^\/mis\/rooms\/[^/]+$/.test(path)) {
    return <RoomManagementPage />
  }

  if (path === '/outdoor' || path === '/outdoor/identification') {
    return (
      <Suspense
        fallback={
          <main className="grid min-h-screen place-items-center bg-rose-50 text-sm text-wine-900">
            Loading caregiver portal
          </main>
        }
      >
        <ResidentIdentificationPage />
      </Suspense>
    )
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
