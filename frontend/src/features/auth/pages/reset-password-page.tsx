import { ArrowLeft, ArrowRight, KeyRound, LoaderCircle } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import logo from '../../../assets/logo.png'
import { confirmPasswordReset } from '../api'

export default function ResetPasswordPage() {
  const [token] = useState(() => new URLSearchParams(window.location.search).get('token') ?? '')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isComplete, setIsComplete] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (token) {
      window.history.replaceState(null, '', window.location.pathname)
    }
  }, [token])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)

    const formData = new FormData(event.currentTarget)
    const password = String(formData.get('password') ?? '')
    const passwordConfirmation = String(formData.get('passwordConfirmation') ?? '')

    if (password !== passwordConfirmation) {
      setError('Passwords do not match.')
      setIsSubmitting(false)
      return
    }

    try {
      await confirmPasswordReset(token, password, passwordConfirmation)
      setIsComplete(true)
    } catch (resetError) {
      setError(
        resetError instanceof Error
          ? resetError.message
          : 'We could not update your password. Please try again.',
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-rose-50 px-4 py-10">
      <section className="w-full max-w-lg rounded-3xl border border-rose-200 bg-white p-6 shadow-xl shadow-wine-900/10 sm:p-10">
        <a aria-label="Return to Kanlungan ni Maria website" className="w-fit" href="/">
          <img alt="Kanlungan ni Maria" className="h-14 w-auto object-contain" src={logo} />
        </a>

        <div className="mt-10">
          <span className="grid size-12 place-items-center rounded-2xl bg-rose-50 text-wine-800">
            <KeyRound aria-hidden="true" size={23} />
          </span>
          <p className="mt-6 text-sm font-semibold uppercase tracking-[0.16em] text-wine-800">
            Account recovery
          </p>
          <h1 className="mt-3 font-display text-3xl text-wine-950 sm:text-4xl">
            {isComplete ? 'Password updated' : 'Set a new password'}
          </h1>
          <p className="mt-3 text-sm leading-6 text-stone-600">
            {isComplete
              ? 'All active staff sessions have been signed out. Sign in again with your new password.'
              : token
                ? 'Choose a password with at least 12 characters. For security, reset links expire after 30 minutes.'
                : 'This reset link is missing or invalid. Request a new link to continue.'}
          </p>
        </div>

        {!isComplete && token && (
          <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
            <label className="grid gap-2 text-sm font-semibold text-ink">
              New password
              <input
                autoComplete="new-password"
                className="min-h-12 rounded-xl border border-stone-300 px-4 font-normal outline-none transition placeholder:text-stone-400 focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                maxLength={72}
                minLength={12}
                name="password"
                required
                type="password"
              />
            </label>

            <label className="grid gap-2 text-sm font-semibold text-ink">
              Confirm new password
              <input
                autoComplete="new-password"
                className="min-h-12 rounded-xl border border-stone-300 px-4 font-normal outline-none transition placeholder:text-stone-400 focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                maxLength={72}
                minLength={12}
                name="passwordConfirmation"
                required
                type="password"
              />
            </label>

            {error && (
              <p aria-live="polite" className="text-sm text-red-700" role="alert">
                {error}
              </p>
            )}

            <button
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-wine-900 px-5 font-semibold text-white transition hover:bg-wine-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-900 disabled:cursor-wait disabled:opacity-70"
              disabled={isSubmitting}
              type="submit"
            >
              {isSubmitting ? (
                <>
                  <LoaderCircle aria-hidden="true" className="animate-spin" size={18} />
                  Updating password
                </>
              ) : (
                <>
                  Update password
                  <ArrowRight aria-hidden="true" size={18} />
                </>
              )}
            </button>
          </form>
        )}

        <div className="mt-8 flex flex-wrap items-center gap-4 border-t border-rose-100 pt-5 text-sm">
          {isComplete ? (
            <>
              <a className="font-semibold text-wine-900 hover:underline" href="/mis/login">
                MIS sign in
              </a>
              <a className="font-semibold text-wine-900 hover:underline" href="/outdoor/login">
                Outdoor portal sign in
              </a>
            </>
          ) : !token ? (
            <a className="font-semibold text-wine-900 hover:underline" href="/forgot-password">
              Request a new reset link
            </a>
          ) : (
            <a className="inline-flex items-center gap-2 font-semibold text-wine-900 hover:underline" href="/mis/login">
              <ArrowLeft aria-hidden="true" size={16} />
              Return to staff sign in
            </a>
          )}
        </div>
      </section>
    </main>
  )
}
