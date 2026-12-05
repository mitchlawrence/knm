import { ArrowRight, Eye, EyeOff, LoaderCircle, ShieldCheck } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import logo from '../../../assets/logo.png'
import visitPhoto from '../../../assets/family-visit-group.jpg'
import {
  authApiUrl,
  readableErrorResponse,
  restoreAuthSession,
  signOut,
  type AccessContext,
  type AuthResponse,
} from '../api'
import { useAuthStore } from '../store'

interface SignInPageProps {
  context: AccessContext
}

const contextDetails = {
  mis: {
    label: 'Management Information System',
    heading: 'Welcome back',
    description: 'Sign in to continue to your staff workspace.',
  },
  outdoor: {
    label: 'Outdoor In/Out Portal',
    heading: 'Careful journeys start here',
    description: "Caregivers sign in before recording a resident's outing.",
  },
} as const

export default function SignInPage({ context }: SignInPageProps) {
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')
  const session = useAuthStore((state) => state.session)
  const setAuthenticated = useAuthStore((state) => state.setAuthenticated)
  const details = contextDetails[context]
  const activeContextDetails = session ? contextDetails[session.context] : null

  useEffect(() => {
    let active = true

    async function restoreSession() {
      try {
        await restoreAuthSession()
      } catch {
        if (active) {
          setError('We could not check your current session. You can still try signing in.')
        }
      }
    }

    void restoreSession()

    return () => {
      active = false
    }
  }, [])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)

    const formData = new FormData(event.currentTarget)

    try {
      const response = await fetch(authApiUrl('/login'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: formData.get('email'),
          password: formData.get('password'),
          context,
        }),
      })

      const result = (await readableErrorResponse(response).json()) as AuthResponse & {
        error?: string
      }

      if (!response.ok) {
        setError(result.error ?? 'We could not sign you in. Please try again.')
        return
      }

      setAuthenticated(result.accessToken, result.session)
      window.location.replace(context === 'mis' ? '/mis' : '/outdoor/identification')
    } catch {
      setError('The sign-in service could not be reached. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleSignOut() {
    setError('')

    try {
      await signOut()
    } catch (signOutError) {
      setError(
        signOutError instanceof Error
          ? signOutError.message
          : 'We could not end your session. Please try again.',
      )
    }
  }

  return (
    <main className="min-h-screen bg-rose-50 px-4 py-6 sm:px-8 sm:py-10">
      <div className="mx-auto grid min-h-[min(760px,calc(100vh-3rem))] max-w-6xl overflow-hidden rounded-[2rem] border border-rose-200/80 bg-white shadow-xl shadow-wine-900/10 lg:grid-cols-[1.05fr_0.95fr]">
        <section className="relative hidden min-h-[680px] overflow-hidden lg:block">
          <img
            alt="Residents and visitors spending time together at Kanlungan ni Maria"
            className="absolute inset-0 size-full object-cover"
            src={visitPhoto}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-wine-950/90 via-wine-900/30 to-wine-950/10" />
          <div className="absolute inset-x-0 bottom-0 p-10 text-white xl:p-14">
            <p className="text-sm font-semibold uppercase tracking-[0.2em] text-rose-100">
              Kanlungan ni Maria
            </p>
            <h1 className="mt-4 max-w-lg font-display text-4xl leading-tight xl:text-5xl">
              A home of care, dignity and belonging.
            </h1>
            <p className="mt-5 max-w-md text-sm leading-6 text-white/85">
              This protected workspace helps authorized staff support the residents and daily life
              of the Home.
            </p>
          </div>
        </section>

        <section className="flex flex-col justify-center px-6 py-10 sm:px-12 lg:px-14">
          <a aria-label="Return to Kanlungan ni Maria website" className="w-fit" href="/">
            <img alt="Kanlungan ni Maria" className="h-16 w-auto object-contain" src={logo} />
          </a>

          <div className="mt-10">
            <p className="text-sm font-semibold uppercase tracking-[0.16em] text-wine-800">
              Secure staff access
            </p>
            <h2 className="mt-3 font-display text-3xl text-wine-950 sm:text-4xl">
              {session ? 'You are signed in' : details.heading}
            </h2>
            <p className="mt-3 max-w-md text-sm leading-6 text-stone-600">
              {session
                ? `Your ${activeContextDetails?.label} session is active.`
                : `${details.description} ${details.label}.`}
            </p>
          </div>

          {session ? (
            <div className="mt-8 rounded-2xl border border-rose-200 bg-rose-50/70 p-5">
              <div className="flex items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white text-wine-800">
                  <ShieldCheck aria-hidden="true" size={20} />
                </span>
                <div className="min-w-0">
                  <p className="font-semibold text-ink">{session.staff.fullName}</p>
                  <p className="mt-1 text-sm capitalize text-stone-600">
                    {session.staff.roleKey.replaceAll('_', ' ')}
                  </p>
                  <p className="mt-3 text-sm leading-5 text-stone-600">
                    Your account is verified for the{' '}
                    {session.context === 'mis' ? 'MIS' : 'Outdoor In/Out'}
                    {' '}portal.
                  </p>
                </div>
              </div>
              <a
                className="mt-5 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-wine-900 px-4 font-semibold text-white transition hover:bg-wine-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-900"
                href={session.context === 'mis' ? '/mis' : '/outdoor/identification'}
              >
                Open {session.context === 'mis' ? 'MIS' : 'Outdoor'} workspace
                <ArrowRight aria-hidden="true" size={17} />
              </a>
              <button
                className="mt-3 min-h-11 w-full rounded-xl border border-wine-900 px-4 font-semibold text-wine-900 transition hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-900"
                onClick={handleSignOut}
                type="button"
              >
                Sign out
              </button>
            </div>
          ) : (
            <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Work email
                <input
                  autoComplete="username"
                  className="min-h-12 rounded-xl border border-stone-300 px-4 font-normal outline-none transition placeholder:text-stone-400 focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  maxLength={254}
                  name="email"
                  placeholder="name@example.com"
                  required
                  type="email"
                />
              </label>

              <div className="grid gap-2">
                <div className="flex items-center justify-between gap-3">
                  <label className="text-sm font-semibold text-ink" htmlFor="staff-password">
                    Password
                  </label>
                  <a
                    className="text-sm font-semibold text-wine-900 underline-offset-4 hover:underline"
                    href="/forgot-password"
                  >
                    Forgot password?
                  </a>
                </div>
                <span className="relative">
                  <input
                    autoComplete="current-password"
                    className="min-h-12 w-full rounded-xl border border-stone-300 px-4 pr-12 font-normal outline-none transition placeholder:text-stone-400 focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                    id="staff-password"
                    maxLength={72}
                    name="password"
                    placeholder="Enter your password"
                    required
                    type={passwordVisible ? 'text' : 'password'}
                  />
                  <button
                    aria-label={passwordVisible ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-r-xl text-stone-500 transition hover:text-wine-900 focus-visible:outline-2 focus-visible:outline-wine-900"
                    onClick={() => setPasswordVisible((visible) => !visible)}
                    type="button"
                  >
                    {passwordVisible ? (
                      <EyeOff aria-hidden="true" size={18} />
                    ) : (
                      <Eye aria-hidden="true" size={18} />
                    )}
                  </button>
                </span>
              </div>

              <p className="text-sm leading-5 text-stone-600">
                System accounts are created by an administrator. Public registration is not
                available.
              </p>

              <p aria-live="polite" className="min-h-5 text-sm text-red-700" role="alert">
                {error}
              </p>

              <button
                className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-wine-900 px-5 font-semibold text-white transition hover:bg-wine-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-900 disabled:cursor-wait disabled:opacity-70"
                disabled={isSubmitting}
                type="submit"
              >
                {isSubmitting ? (
                  <>
                    <LoaderCircle aria-hidden="true" className="animate-spin" size={18} />
                    Signing in
                  </>
                ) : (
                  <>
                    Sign in
                    <ArrowRight aria-hidden="true" size={18} />
                  </>
                )}
              </button>
            </form>
          )}

          <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-rose-100 pt-5 text-sm">
            <a className="font-semibold text-wine-900 underline-offset-4 hover:underline" href="/">
              Return to the public website
            </a>
            <a
              className="text-stone-600 underline-offset-4 hover:text-wine-900 hover:underline"
              href={context === 'mis' ? '/outdoor/login' : '/mis/login'}
            >
              {context === 'mis' ? 'Outdoor portal' : 'MIS sign in'}
            </a>
          </div>
        </section>
      </div>
    </main>
  )
}
