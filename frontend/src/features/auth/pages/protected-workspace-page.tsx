import { ArrowRight, LoaderCircle, LogOut, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import logo from '../../../assets/logo.png'
import {
  restoreAuthSession,
  signOut,
  type AccessContext,
  type AuthSession,
} from '../api'
import MisLayout from '../../mis/components/mis-layout'

interface ProtectedWorkspacePageProps {
  context: AccessContext
}

const workspaceDetails = {
  mis: {
    title: 'Management Information System',
    heading: 'Your staff workspace',
    description:
      'Resident care and Home operations are organized here according to your assigned role.',
  },
  outdoor: {
    title: 'Outdoor In/Out Portal',
    heading: 'Resident journeys',
    description:
      'Use this dedicated caregiver workspace for resident identification and outdoor departure and return records.',
  },
} as const

type WorkspaceState = 'checking' | 'ready' | 'error'

const dashboardDateLabel = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  year: 'numeric',
  month: 'long',
  day: 'numeric',
}).format(new Date())

export default function ProtectedWorkspacePage({ context }: ProtectedWorkspacePageProps) {
  const [workspaceState, setWorkspaceState] = useState<WorkspaceState>('checking')
  const [session, setSession] = useState<AuthSession | null>(null)
  const [error, setError] = useState('')
  const [retryCount, setRetryCount] = useState(0)
  const [isSigningOut, setIsSigningOut] = useState(false)
  const details = workspaceDetails[context]

  useEffect(() => {
    let active = true

    async function checkAccess() {
      try {
        const restoredSession = await restoreAuthSession()

        if (!active) {
          return
        }

        if (!restoredSession) {
          window.location.replace(`/${context}/login`)
          return
        }

        if (restoredSession.context !== context) {
          window.location.replace(`/${restoredSession.context}`)
          return
        }

        setSession(restoredSession)
        setWorkspaceState('ready')
      } catch {
        if (active) {
          setError('We could not verify your session. Check your connection and try again.')
          setWorkspaceState('error')
        }
      }
    }

    void checkAccess()

    return () => {
      active = false
    }
  }, [context, retryCount])

  async function handleSignOut() {
    setError('')
    setIsSigningOut(true)

    try {
      await signOut()
      window.location.replace(`/${context}/login`)
    } catch (signOutError) {
      setError(
        signOutError instanceof Error
          ? signOutError.message
          : 'We could not end your session. Please try again.',
      )
      setIsSigningOut(false)
    }
  }

  if (workspaceState === 'checking') {
    return (
      <main className="grid min-h-screen place-items-center bg-rose-50 px-4">
        <div aria-live="polite" className="flex items-center gap-3 text-sm font-medium text-wine-900">
          <LoaderCircle aria-hidden="true" className="animate-spin" size={20} />
          Verifying your staff session
        </div>
      </main>
    )
  }

  if (workspaceState === 'error') {
    return (
      <main className="grid min-h-screen place-items-center bg-rose-50 px-4 py-10">
        <section className="w-full max-w-md rounded-3xl border border-rose-200 bg-white p-8 shadow-xl shadow-wine-900/10">
          <img alt="Kanlungan ni Maria" className="h-14 w-auto object-contain" src={logo} />
          <h1 className="mt-8 font-display text-3xl text-wine-950">
            Session check unavailable
          </h1>
          <p className="mt-3 text-sm leading-6 text-stone-600">{error}</p>
          <button
            className="mt-6 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-wine-900 px-4 font-semibold text-white transition hover:bg-wine-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-900"
            onClick={() => {
              setError('')
              setWorkspaceState('checking')
              setRetryCount((count) => count + 1)
            }}
            type="button"
          >
            Try again
            <ArrowRight aria-hidden="true" size={17} />
          </button>
          <a
            className="mt-4 block text-center text-sm font-semibold text-wine-900 underline-offset-4 hover:underline"
            href={`/${context}/login`}
          >
            Return to sign in
          </a>
        </section>
      </main>
    )
  }

  if (!session) {
    return null
  }

  if (context === 'mis') {
    const canManageResidents =
      session.staff.roleKey === 'admin' || session.staff.roleKey === 'social_worker'

    return (
      <MisLayout
        activeItem="dashboard"
        breadcrumbs={['Dashboard']}
        onSignOut={() => void handleSignOut()}
        session={session}
      >
        <div className="space-y-5">
          <section className="flex flex-wrap items-center justify-between gap-5 rounded-lg bg-[#78002f] px-5 py-5 text-white sm:px-7">
            <div>
              <p className="text-xs font-semibold text-rose-100">{dashboardDateLabel}</p>
              <h1 className="mt-1 text-xl font-bold sm:text-2xl">
                Welcome back, {session.staff.fullName}
              </h1>
              <p className="mt-1 text-sm text-rose-100">
                Your Management Information System workspace
              </p>
            </div>
            <div className="rounded-md bg-white/10 px-4 py-3 text-sm">
              <p className="text-xs text-rose-100">Signed-in role</p>
              <p className="mt-1 font-semibold capitalize">
                {session.staff.roleKey.replaceAll('_', ' ')}
              </p>
            </div>
          </section>

          {error && (
            <p aria-live="polite" className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
              {error}
            </p>
          )}

          <section className="grid gap-4 md:grid-cols-2">
            {canManageResidents && (
              <article className="rounded-lg border border-[#f1dddd] bg-white p-5">
                <p className="text-xs font-semibold uppercase tracking-wide text-[#9b1850]">
                  Business operations
                </p>
                <h2 className="mt-2 text-lg font-bold text-ink">Resident management</h2>
                <p className="mt-2 text-sm leading-6 text-stone-600">
                  Review resident care, room occupancy, admissions, case files, and health records.
                </p>
                <a
                  className="mt-4 inline-flex min-h-9 items-center rounded-md bg-[#e31313] px-3 text-sm font-semibold text-white hover:bg-[#c70e0e]"
                  href="/mis/residents"
                >
                  Open resident management
                </a>
              </article>
            )}
            {session.staff.roleKey === 'admin' && (
              <article className="rounded-lg border border-[#f1dddd] bg-white p-5">
                <p className="text-xs font-semibold uppercase tracking-wide text-[#9b1850]">
                  System operations
                </p>
                <h2 className="mt-2 text-lg font-bold text-ink">System users</h2>
                <p className="mt-2 text-sm leading-6 text-stone-600">
                  Manage staff accounts and their assigned system roles.
                </p>
                <a
                  className="mt-4 inline-flex min-h-9 items-center rounded-md border border-[#dfcccc] px-3 text-sm font-semibold text-wine-900 hover:bg-rose-50"
                  href="/mis/staff"
                >
                  Manage staff accounts
                </a>
              </article>
            )}
          </section>
        </div>
      </MisLayout>
    )
  }

  return (
    <main className="min-h-screen bg-rose-50 px-4 py-6 sm:px-8 sm:py-10">
      <div className="mx-auto max-w-6xl overflow-hidden rounded-[2rem] border border-rose-200/80 bg-white shadow-xl shadow-wine-900/10">
        <header className="flex flex-wrap items-center justify-between gap-5 border-b border-rose-100 px-6 py-5 sm:px-10">
          <a aria-label="Return to Kanlungan ni Maria website" className="w-fit" href="/">
            <img alt="Kanlungan ni Maria" className="h-14 w-auto object-contain" src={logo} />
          </a>
          <div className="flex items-center gap-4">
            <div className="hidden text-right sm:block">
              <p className="font-semibold text-ink">{session.staff.fullName}</p>
              <p className="mt-1 text-sm capitalize text-stone-500">
                {session.staff.roleKey.replaceAll('_', ' ')}
              </p>
            </div>
            <button
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-wine-900 px-4 text-sm font-semibold text-wine-900 transition hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-900 disabled:cursor-wait disabled:opacity-70"
              disabled={isSigningOut}
              onClick={handleSignOut}
              type="button"
            >
              {isSigningOut ? (
                <LoaderCircle aria-hidden="true" className="animate-spin" size={17} />
              ) : (
                <LogOut aria-hidden="true" size={17} />
              )}
              Sign out
            </button>
          </div>
        </header>

        <section className="px-6 py-10 sm:px-10 sm:py-14">
          <div className="max-w-3xl">
            <p className="text-sm font-semibold uppercase tracking-[0.16em] text-wine-800">
              {details.title}
            </p>
            <h1 className="mt-3 font-display text-4xl leading-tight text-wine-950 sm:text-5xl">
              {details.heading}
            </h1>
            <p className="mt-4 max-w-2xl text-base leading-7 text-stone-600">
              {details.description}
            </p>
          </div>

          <div className="mt-10 grid gap-5 lg:grid-cols-[1.3fr_0.7fr]">
            <article className="rounded-3xl bg-wine-950 p-7 text-white sm:p-9">
              <span className="grid size-12 place-items-center rounded-2xl bg-white/10 text-rose-100">
                <ShieldCheck aria-hidden="true" size={24} />
              </span>
              <h2 className="mt-6 font-display text-2xl">Outdoor access is verified</h2>
              <p className="mt-3 max-w-xl text-sm leading-6 text-white/80">
                Only caregiver accounts can use this portal. Resident identification and in/out
                recording are kept separate from the MIS.
              </p>
              {session.staff.roleKey === 'caregiver' && (
                <a
                  className="mt-6 inline-flex min-h-10 items-center rounded-md bg-white px-4 text-sm font-semibold text-wine-900 hover:bg-rose-50"
                  href="/outdoor/identification"
                >
                  Identify a resident
                </a>
              )}
            </article>

            <aside className="rounded-3xl border border-rose-200 bg-rose-50/70 p-7 sm:p-9">
              <p className="text-sm font-semibold uppercase tracking-[0.14em] text-wine-800">
                Active account
              </p>
              <p className="mt-4 text-lg font-semibold text-ink">{session.staff.fullName}</p>
              <p className="mt-1 text-sm capitalize text-stone-600">
                {session.staff.roleKey.replaceAll('_', ' ')}
              </p>
              {error && (
                <p aria-live="polite" className="mt-4 text-sm text-red-700" role="alert">
                  {error}
                </p>
              )}
            </aside>
          </div>
        </section>
      </div>
    </main>
  )
}
