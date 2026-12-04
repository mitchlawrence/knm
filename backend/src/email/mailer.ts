import nodemailer, { type SendMailOptions } from 'nodemailer'

type OutgoingEmail = Pick<SendMailOptions, 'to' | 'subject' | 'text' | 'replyTo'>

function requiredSetting(name: string) {
  const value = process.env[name]?.trim()

  if (!value) {
    throw new Error(`${name} must be configured.`)
  }

  return value
}

export function createEmailService() {
  const host = requiredSetting('SMTP_HOST')
  const port = Number(requiredSetting('SMTP_PORT'))
  const username = requiredSetting('SMTP_USER')
  const password = requiredSetting('SMTP_PASSWORD')
  const sender = requiredSetting('MAIL_FROM')

  if (![465, 587].includes(port)) {
    throw new Error('SMTP_PORT must be 465 or 587.')
  }

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: port === 587,
    auth: { user: username, pass: password },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  })

  return {
    send(message: OutgoingEmail) {
      return transporter.sendMail({ from: sender, ...message })
    },
  }
}
