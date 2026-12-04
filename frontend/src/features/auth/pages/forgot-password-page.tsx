import { ArrowLeft, ArrowRight, LoaderCircle, MailCheck } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import logo from '../../../assets/logo.png'
import { requestPasswordReset } from '../api'

export default function ForgotPasswordPage() {
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)

    const formData = new FormData(event.currentTarget)

    try {
      const email = String(formData.get('email') ?? '')
      setMessage(await requestPasswordReset(email))
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'We could not request a password reset. Please try again.',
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

        {message ? (
          <div className="mt-10">
            <span className="grid size-12 place-items-center rounded-2xl bg-rose-50 text-wine-800">
              <MailCheck aria-hidden="true" size={24} />
            </span>
            <h1 className="mt-6 font-display text-3xl text-wine-950">Check your email</h1>
            <p aria-live="polite" className="mt-3 text-sm leading-6 text-stone-600" role="status">
              {message}
            </p>
          </div>
        ) : (
          <>
            <div className="mt-10">
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-wine-800">
                Account recovery
              </p>
              <h1 className="mt-3 font-display text-3xl text-wine-950 sm:text-4xl">
                Forgot your password?
              </h1>
              <p className="mt-3 text-sm leading-6 text-stone-600">
                Enter your staff email address. If it matches an active account, we will send a
                time-limited password reset link.
              </p>
            </div>

            <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Work email
                <input
                  autoComplete="email"
                  className="min-h-12 rounded-xl border border-stone-300 px-4 font-normal outline-none transition placeholder:text-stone-400 focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  maxLength={254}
                  name="email"
                  placeholder="name@example.com"
                  required
                  type="email"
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
                    Sending instructions
                  </>
                ) : (
                  <>
                    Send reset link
                    <ArrowRight aria-hidden="true" size={18} />
                  </>
                )}
              </button>
            </form>
          </>
        )}

        <a
          className="mt-8 inline-flex items-center gap-2 border-t border-rose-100 pt-5 text-sm font-semibold text-wine-900 underline-offset-4 hover:underline"
          href="/mis/login"
        >
          <ArrowLeft aria-hidden="true" size={16} />
          Return to staff sign in
        </a>
      </section>
    </main>
  )
}
