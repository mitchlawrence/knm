import { ArrowRight } from 'lucide-react'
import { useState, type FormEvent } from 'react'

type SubmissionState = 'idle' | 'sending' | 'sent' | 'error'

export default function ContactForm() {
  const [submissionState, setSubmissionState] = useState<SubmissionState>('idle')

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const formData = new FormData(form)
    const payload = {
      name: formData.get('name'),
      email: formData.get('email'),
      phone: formData.get('phone'),
      topic: formData.get('topic'),
      message: formData.get('message'),
    }

    setSubmissionState('sending')

    try {
      const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? ''
      const response = await fetch(`${apiBaseUrl}/api/contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      if (!response.ok) {
        setSubmissionState('error')
        return
      }

      form.reset()
      setSubmissionState('sent')
    } catch {
      setSubmissionState('error')
    }
  }

  return (
    <form
      className="rounded-3xl border border-rose-200 bg-white p-6 shadow-sm sm:p-8"
      onSubmit={handleSubmit}
    >
      <h3 className="font-display text-2xl text-wine-900">Send a message</h3>
      <p className="mt-2 text-sm leading-6 text-stone-600">
        Ask about a visit, volunteering or how to support the Home.
      </p>

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <label className="grid gap-2 text-sm font-semibold text-ink">
          Your name
          <input
            autoComplete="name"
            className="min-h-12 rounded-xl border border-stone-300 px-3 font-normal outline-none transition focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
            maxLength={100}
            name="name"
            required
          />
        </label>
        <label className="grid gap-2 text-sm font-semibold text-ink">
          Email
          <input
            autoComplete="email"
            className="min-h-12 rounded-xl border border-stone-300 px-3 font-normal outline-none transition focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
            maxLength={254}
            name="email"
            required
            type="email"
          />
        </label>
        <label className="grid gap-2 text-sm font-semibold text-ink">
          Phone <span className="font-normal text-stone-500">(optional)</span>
          <input
            autoComplete="tel"
            className="min-h-12 rounded-xl border border-stone-300 px-3 font-normal outline-none transition focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
            maxLength={40}
            name="phone"
            type="tel"
          />
        </label>
        <label className="grid gap-2 text-sm font-semibold text-ink">
          Topic
          <select
            className="min-h-12 rounded-xl border border-stone-300 bg-white px-3 font-normal outline-none transition focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
            defaultValue=""
            name="topic"
            required
          >
            <option disabled value="">
              Choose a topic
            </option>
            <option value="visit">Visit</option>
            <option value="volunteer">Volunteer</option>
            <option value="donation">Donation inquiry</option>
            <option value="general">General question</option>
          </select>
        </label>
      </div>

      <label className="mt-4 grid gap-2 text-sm font-semibold text-ink">
        Message
        <textarea
          className="min-h-36 resize-y rounded-xl border border-stone-300 p-3 font-normal outline-none transition focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
          maxLength={5000}
          minLength={10}
          name="message"
          required
        />
      </label>

      <div className="mt-5 flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
        <p aria-live="polite" className="min-h-5 text-sm text-stone-600" role="status">
          {submissionState === 'sending' && 'Sending your message...'}
          {submissionState === 'sent' && 'Thank you. Your message has been sent.'}
          {submissionState === 'error' &&
            'We could not send your message. Please try again or contact the Home by phone.'}
        </p>
        <button
          className="inline-flex min-h-12 shrink-0 items-center gap-3 rounded-xl bg-wine-900 px-5 font-semibold text-white transition hover:bg-wine-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-900 disabled:cursor-wait disabled:opacity-70"
          disabled={submissionState === 'sending'}
          type="submit"
        >
          {submissionState === 'sending' ? 'Sending' : 'Send message'}
          <ArrowRight aria-hidden="true" size={18} />
        </button>
      </div>
    </form>
  )
}
