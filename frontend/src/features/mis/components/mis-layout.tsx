import {
  Activity,
  BarChart3,
  BedDouble,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Database,
  HandCoins,
  LayoutDashboard,
  Package,
  ShieldCheck,
  UsersRound,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import logo from '../../../assets/logo.png'
import { authenticatedFetch, type AuthSession } from '../../auth/api'

type ActiveItem =
  | 'dashboard'
  | 'overview'
  | 'residents'
  | 'admissions'
  | 'case-records'
  | 'health-records'
  | 'rooms'
  | 'maintenance'
  | 'supply-inventory'
  | 'asset-management'
  | 'staff'
  | 'donations'
  | 'outdoor-logs'
  | 'database'
  | 'activity'
  | 'reports'

interface MisLayoutProps {
  session: AuthSession
  activeItem: ActiveItem
  breadcrumbs: string[]
  onSignOut: () => void
  children: ReactNode
}

interface SidebarLinkProps {
  href: string
  label: string
  icon?: LucideIcon
  active?: boolean
  nested?: boolean
}

const sidebarLinkClass =
  'flex min-h-9 items-center gap-2 rounded-md px-2.5 text-[13px] font-medium transition'

function initials(fullName: string) {
  return fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toLocaleUpperCase() ?? '')
    .join('')
}

function roleLabel(roleKey: string) {
  return roleKey.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toLocaleUpperCase())
}

function SidebarLink({ href, label, icon: Icon, active = false, nested = false }: SidebarLinkProps) {
  return (
    <a
      aria-current={active ? 'page' : undefined}
      className={`${sidebarLinkClass} ${
        nested ? 'ml-6 min-h-8 text-xs' : ''
      } ${
        active
          ? 'bg-[#e31313] text-white'
          : 'text-rose-50 hover:bg-white/10'
      }`}
      href={href}
    >
      {Icon && <Icon aria-hidden="true" size={15} />}
      <span>{label}</span>
    </a>
  )
}

function MobileLink({ href, label, active }: { href: string; label: string; active: boolean }) {
  return (
    <a
      aria-current={active ? 'page' : undefined}
      className={`shrink-0 rounded px-3 py-2 text-xs font-semibold ${
        active ? 'bg-[#e31313]' : 'hover:bg-white/10'
      }`}
      href={href}
    >
      {label}
    </a>
  )
}

function SectionToggle({
  label,
  icon: Icon,
  expanded,
  onClick,
}: {
  label: string
  icon: LucideIcon
  expanded: boolean
  onClick: () => void
}) {
  return (
    <button
      aria-expanded={expanded}
      className={`${sidebarLinkClass} w-full text-rose-50 hover:bg-white/10`}
      onClick={onClick}
      type="button"
    >
      <Icon aria-hidden="true" size={15} />
      <span className="flex-1 text-left">{label}</span>
      <ChevronDown
        aria-hidden="true"
        className={`transition-transform ${expanded ? '' : '-rotate-90'}`}
        size={14}
      />
    </button>
  )
}

export default function MisLayout({
  session,
  activeItem,
  breadcrumbs,
  onSignOut,
  children,
}: MisLayoutProps) {
  const [residentMenuOpen, setResidentMenuOpen] = useState(
    ['overview', 'residents', 'admissions', 'case-records', 'health-records'].includes(activeItem),
  )
  const [inventoryMenuOpen, setInventoryMenuOpen] = useState(
    ['supply-inventory', 'asset-management'].includes(activeItem),
  )
  const [permissions, setPermissions] = useState<string[] | null>(null)
  const [permissionError, setPermissionError] = useState('')

  useEffect(() => {
    let active = true

    async function loadPermissions() {
      try {
        const response = await authenticatedFetch('/api/mis/permissions')
        const result = (await response.json()) as { permissions?: string[]; error?: string }

        if (!response.ok) {
          throw new Error(result.error ?? 'Permissions could not be loaded.')
        }

        if (active) {
          setPermissions(result.permissions ?? [])
          setPermissionError('')
        }
      } catch (error) {
        if (active) {
          setPermissionError(
            error instanceof Error ? error.message : 'Permissions could not be loaded.',
          )
        }
      }
    }

    void loadPermissions()

    return () => {
      active = false
    }
  }, [session.staff.id])

  const admin = session.staff.roleKey === 'admin'
  const role = session.staff.roleKey
  const can = (permissionKey: string, fallback: boolean) =>
    permissions === null ? fallback : permissions.includes(permissionKey)
  const canManageResidents = can('residents.view', admin || role === 'social_worker')
  const canManageCases = can('residents.view', admin || role === 'social_worker')
  const canViewAdmissions = can('admissions.view', admin || ['social_worker', 'nurse'].includes(role))
  const canViewHealthRecords = can('health.view', admin || role === 'nurse')
  const canViewRooms = can('rooms.view', admin || ['social_worker', 'nurse'].includes(role))
  const canViewMaintenance = can('maintenance.view', admin || ['social_worker', 'nurse', 'caregiver', 'maintenance', 'cook'].includes(role))
  const canViewSupplyInventory = can('inventory.view', admin || role === 'finance' || role === 'cook')
  const canViewAssets = can('assets.view', admin || role === 'finance' || role === 'maintenance')
  const canViewDonations = can('donations.view', admin || role === 'finance')
  const canViewOutdoor = can('outdoor.view', admin || role === 'caregiver')
  const canManageSystemUsers = can('system.users.manage', admin)
  const canManageDatabase = can('system.database.manage', admin)
  const canViewActivity = can('system.activity.view', admin)
  const canViewReports = permissions
    ? permissions.some((permission) => permission.startsWith('reports.'))
    : admin || ['social_worker', 'nurse', 'caregiver', 'finance', 'maintenance'].includes(role)

  return (
    <div className="flex min-h-screen bg-[#fff4f3] text-ink">
      <aside className="hidden w-[220px] shrink-0 flex-col bg-[#560006] text-white lg:flex">
        <a
          aria-label="Kanlungan ni Maria MIS"
          className="flex min-h-[62px] items-center gap-2 border-b border-white/10 px-3"
          href="/mis"
        >
          <img alt="" className="size-9 shrink-0 rounded-full bg-white object-cover" src={logo} />
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-bold leading-4">
              Kanlungan ni Maria
            </span>
            <span className="block text-[10px] leading-3 text-rose-100/80">
              Management Information System
            </span>
          </span>
        </a>

        <nav aria-label="MIS navigation" className="flex-1 overflow-y-auto px-2 py-3">
          <SidebarLink
            active={activeItem === 'dashboard'}
            href="/mis"
            icon={LayoutDashboard}
            label="Dashboard"
          />

          <p className="px-2.5 pb-2 pt-4 text-[9px] font-bold uppercase tracking-[0.12em] text-rose-100/65">
            Business operations
          </p>
          <SectionToggle
            expanded={residentMenuOpen}
            icon={UsersRound}
            label="Resident Management"
            onClick={() => setResidentMenuOpen((open) => !open)}
          />
          {residentMenuOpen && (
            <div className="mt-1 grid gap-0.5">
              {canManageResidents && (
                <SidebarLink
                  active={activeItem === 'overview'}
                  href="/mis/residents"
                  label="Overview"
                  nested
                />
              )}
              {canManageResidents && (
                <SidebarLink
                  active={activeItem === 'residents'}
                  href="/mis/residents/list"
                  label="Residents"
                  nested
                />
              )}
              {canViewAdmissions && (
                <SidebarLink
                  active={activeItem === 'admissions'}
                  href="/mis/admissions"
                  label="Admissions"
                  nested
                />
              )}
              {canManageCases && (
                <SidebarLink
                  active={activeItem === 'case-records'}
                  href="/mis/cases"
                  label="Case Records"
                  nested
                />
              )}
              {canViewHealthRecords && (
                <SidebarLink
                  active={activeItem === 'health-records'}
                  href="/mis/health"
                  label="Health Records"
                  nested
                />
              )}
            </div>
          )}
          <div className="mt-1">
            {canViewRooms && (
              <SidebarLink
                active={activeItem === 'rooms'}
                href="/mis/rooms"
                icon={BedDouble}
                label="Room Management"
              />
            )}
            {canViewMaintenance && (
              <SidebarLink
                active={activeItem === 'maintenance'}
                href="/mis/maintenance"
                icon={Wrench}
                label="Maintenance"
              />
            )}
          </div>
          {(canViewSupplyInventory || canViewAssets) && (
            <>
              <SectionToggle
                expanded={inventoryMenuOpen}
                icon={Package}
                label="Inventory Management"
                onClick={() => setInventoryMenuOpen((open) => !open)}
              />
              {inventoryMenuOpen && (
                <div className="mt-1 grid gap-0.5">
              {canViewSupplyInventory && (
                <SidebarLink
                  active={activeItem === 'supply-inventory'}
                  href="/mis/inventory"
                  label="Supply Inventory"
                  nested
                />
              )}
              {canViewAssets && (
                <SidebarLink
                  active={activeItem === 'asset-management'}
                  href="/mis/assets"
                  label="Asset Management"
                  nested
                />
              )}
            </div>
              )}
            </>
          )}
          {canViewDonations && (
            <SidebarLink
              active={activeItem === 'donations'}
              href="/mis/donations"
              icon={HandCoins}
              label="Donations & Income"
            />
          )}
          {canViewOutdoor && (
            <SidebarLink
              active={activeItem === 'outdoor-logs'}
              href="/mis/outdoor-logs"
              icon={ClipboardList}
              label="Outdoor In/Out Logs"
            />
          )}

          <p className="px-2.5 pb-2 pt-4 text-[9px] font-bold uppercase tracking-[0.12em] text-rose-100/65">
            System operations
          </p>
          {canManageSystemUsers && (
            <SidebarLink
              active={activeItem === 'staff'}
              href="/mis/staff"
              icon={ShieldCheck}
              label="System Users"
            />
          )}
          {canManageDatabase && (
            <SidebarLink
              active={activeItem === 'database'}
              href="/mis/database"
              icon={Database}
              label="Database Management"
            />
          )}
          {canViewActivity && (
            <SidebarLink
              active={activeItem === 'activity'}
              href="/mis/activity"
              icon={Activity}
              label="Activity Logs"
            />
          )}
          {canViewReports && (
            <SidebarLink
              active={activeItem === 'reports'}
              href="/mis/reports"
              icon={BarChart3}
              label="Reports"
            />
          )}
        </nav>

        <div className="flex items-center gap-2 border-t border-white/10 px-3 py-3">
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white/15 text-[11px] font-bold">
            {initials(session.staff.fullName)}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-xs font-semibold">{session.staff.fullName}</span>
            <span className="block truncate text-[10px] text-rose-100/75">
              {roleLabel(session.staff.roleKey)}
            </span>
          </span>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-[50px] items-center justify-between gap-3 border-b border-stone-200 bg-white px-4 sm:px-6">
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-xs sm:text-sm">
            {breadcrumbs.map((crumb, index) => (
              <span className="flex min-w-0 items-center gap-2" key={`${crumb}-${index}`}>
                {index > 0 && <ChevronRight aria-hidden="true" className="shrink-0 text-stone-400" size={14} />}
                <span
                  className={`truncate ${
                    index === breadcrumbs.length - 1
                      ? 'font-semibold text-ink'
                      : 'text-stone-500'
                  }`}
                >
                  {crumb}
                </span>
              </span>
            ))}
          </nav>
          <div className="flex shrink-0 items-center gap-2">
            <span className="grid size-7 place-items-center rounded-full border border-stone-200 bg-rose-50 text-[10px] font-bold text-wine-900">
              {initials(session.staff.fullName)}
            </span>
            <span className="hidden max-w-36 truncate text-xs font-semibold sm:block">
              {session.staff.fullName}
            </span>
            <button
              className="ml-1 rounded-md px-2 py-1 text-xs font-semibold text-wine-900 hover:bg-rose-50"
              onClick={onSignOut}
              type="button"
            >
              Sign out
            </button>
          </div>
        </header>

        <nav
          aria-label="MIS navigation"
          className="flex gap-1 overflow-x-auto bg-[#560006] px-2 py-2 text-white lg:hidden"
        >
          <a
            aria-current={activeItem === 'dashboard' ? 'page' : undefined}
            className={`shrink-0 rounded px-3 py-2 text-xs font-semibold ${
              activeItem === 'dashboard' ? 'bg-[#e31313]' : 'hover:bg-white/10'
            }`}
            href="/mis"
          >
            Dashboard
          </a>
          {canManageResidents && (
            <a
              aria-current={activeItem === 'overview' ? 'page' : undefined}
              className={`shrink-0 rounded px-3 py-2 text-xs font-semibold ${
                activeItem === 'overview' ? 'bg-[#e31313]' : 'hover:bg-white/10'
              }`}
              href="/mis/residents"
            >
              Overview
            </a>
          )}
          {canManageResidents && (
            <a
              aria-current={activeItem === 'residents' ? 'page' : undefined}
              className={`shrink-0 rounded px-3 py-2 text-xs font-semibold ${
                activeItem === 'residents' ? 'bg-[#e31313]' : 'hover:bg-white/10'
              }`}
              href="/mis/residents/list"
            >
              Residents
            </a>
          )}
          {canViewAdmissions && (
            <a
              aria-current={activeItem === 'admissions' ? 'page' : undefined}
              className={`shrink-0 rounded px-3 py-2 text-xs font-semibold ${
                activeItem === 'admissions' ? 'bg-[#e31313]' : 'hover:bg-white/10'
              }`}
              href="/mis/admissions"
            >
              Admissions
            </a>
          )}
          {canManageCases && (
            <a
              aria-current={activeItem === 'case-records' ? 'page' : undefined}
              className={`shrink-0 rounded px-3 py-2 text-xs font-semibold ${
                activeItem === 'case-records' ? 'bg-[#e31313]' : 'hover:bg-white/10'
              }`}
              href="/mis/cases"
            >
              Cases
            </a>
          )}
          {canViewHealthRecords && (
            <a
              aria-current={activeItem === 'health-records' ? 'page' : undefined}
              className={`shrink-0 rounded px-3 py-2 text-xs font-semibold ${
                activeItem === 'health-records' ? 'bg-[#e31313]' : 'hover:bg-white/10'
              }`}
              href="/mis/health"
            >
              Health
            </a>
          )}
          {canViewMaintenance && (
            <a
              aria-current={activeItem === 'maintenance' ? 'page' : undefined}
              className={`shrink-0 rounded px-3 py-2 text-xs font-semibold ${
                activeItem === 'maintenance' ? 'bg-[#e31313]' : 'hover:bg-white/10'
              }`}
              href="/mis/maintenance"
            >
              Maintenance
            </a>
          )}
          {canViewSupplyInventory && (
            <a
              aria-current={activeItem === 'supply-inventory' ? 'page' : undefined}
              className={`shrink-0 rounded px-3 py-2 text-xs font-semibold ${
                activeItem === 'supply-inventory' ? 'bg-[#e31313]' : 'hover:bg-white/10'
              }`}
              href="/mis/inventory"
            >
              Supplies
            </a>
          )}
          {canViewAssets && (
            <a
              aria-current={activeItem === 'asset-management' ? 'page' : undefined}
              className={`shrink-0 rounded px-3 py-2 text-xs font-semibold ${
                activeItem === 'asset-management' ? 'bg-[#e31313]' : 'hover:bg-white/10'
              }`}
              href="/mis/assets"
            >
              Assets
            </a>
          )}
          {canViewRooms && (
            <a
              aria-current={activeItem === 'rooms' ? 'page' : undefined}
              className={`shrink-0 rounded px-3 py-2 text-xs font-semibold ${
                activeItem === 'rooms' ? 'bg-[#e31313]' : 'hover:bg-white/10'
              }`}
              href="/mis/rooms"
            >
              Rooms
            </a>
          )}
          {canManageSystemUsers && (
            <a
              aria-current={activeItem === 'staff' ? 'page' : undefined}
              className={`shrink-0 rounded px-3 py-2 text-xs font-semibold ${
                activeItem === 'staff' ? 'bg-[#e31313]' : 'hover:bg-white/10'
              }`}
              href="/mis/staff"
            >
              System Users
            </a>
          )}
          {canViewDonations && <MobileLink active={activeItem === 'donations'} href="/mis/donations" label="Donations" />}
          {canViewOutdoor && <MobileLink active={activeItem === 'outdoor-logs'} href="/mis/outdoor-logs" label="Outdoor logs" />}
          {canManageDatabase && <MobileLink active={activeItem === 'database'} href="/mis/database" label="Database" />}
          {canViewActivity && <MobileLink active={activeItem === 'activity'} href="/mis/activity" label="Activity" />}
          {canViewReports && <MobileLink active={activeItem === 'reports'} href="/mis/reports" label="Reports" />}
        </nav>

        <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 sm:py-6 lg:px-7">
          {permissionError && (
            <p aria-live="polite" className="mb-4 rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900" role="alert">
              {permissionError}
            </p>
          )}
          {children}
        </main>
      </div>
    </div>
  )
}
