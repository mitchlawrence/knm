import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { z } from 'zod'
import { createEmailService } from '../email/mailer.js'

const contactMessageSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    email: z.string().trim().email().max(254),
    phone: z.string().trim().max(40).optional(),
    topic: z.enum(['donation', 'visit', 'volunteer', 'general']),
    message: z.string().trim().min(10).max(5000),
  })
  .strict()

const topicLabels = {
  donation: 'Donation inquiry',
  visit: 'Visit',
  volunteer: 'Volunteer',
  general: 'General question',
} as const

const contactRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})

const contactRouter = Router()

contactRouter.post('/', contactRateLimit, async (request, response) => {
  const parsed = contactMessageSchema.safeParse(request.body)

  if (!parsed.success) {
    response.status(400).json({
      error: 'Please check the contact form and correct the highlighted fields.',
      fields: parsed.error.flatten().fieldErrors,
    })
    return
  }

  const recipient = process.env.CONTACT_EMAIL?.trim()

  if (!recipient || !z.string().email().safeParse(recipient).success) {
    response.status(503).json({ error: 'Contact email delivery is not configured.' })
    return
  }

  let emailService: ReturnType<typeof createEmailService>

  try {
    emailService = createEmailService()
  } catch (error) {
    console.error('Contact email settings are incomplete.', error)
    response.status(503).json({ error: 'Contact email delivery is not configured.' })
    return
  }

  const message = parsed.data

  try {
    await emailService.send({
      to: recipient,
      replyTo: message.email,
      subject: `Website inquiry: ${topicLabels[message.topic]}`,
      text: [
        `Name: ${message.name}`,
        `Email: ${message.email}`,
        `Phone: ${message.phone || 'Not provided'}`,
        `Topic: ${topicLabels[message.topic]}`,
        '',
        message.message,
      ].join('\n'),
    })
  } catch (error) {
    console.error('Contact email delivery failed', error)
    response.status(502).json({ error: 'The message could not be delivered.' })
    return
  }

  response.status(201).json({ message: 'Your message has been sent.' })
})

export default contactRouter
