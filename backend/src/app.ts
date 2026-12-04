import 'dotenv/config'
import cors from 'cors'
import express, { type ErrorRequestHandler } from 'express'
import rateLimit from 'express-rate-limit'
import helmet from 'helmet'
import contactRouter from './routes/contact.js'

const configuredOrigins = process.env.FRONTEND_ORIGINS

if (process.env.NODE_ENV === 'production' && !configuredOrigins) {
  throw new Error('FRONTEND_ORIGINS must be configured in production.')
}

const allowedOrigins = (configuredOrigins ?? 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)

if (allowedOrigins.length === 0) {
  throw new Error('At least one frontend origin must be configured.')
}

const app = express()

app.disable('x-powered-by')
app.set('trust proxy', 1)
app.use(helmet())
app.use(cors({ origin: allowedOrigins, methods: ['GET', 'POST'] }))
app.use(express.json({ limit: '16kb' }))
app.use(
  '/api',
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  }),
)

app.get('/api/health', (_request, response) => {
  response.status(200).json({ status: 'ok' })
})

app.use('/api/contact', contactRouter)
app.use('/api', (_request, response) => {
  response.status(404).json({ error: 'API route not found.' })
})

const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  if (error instanceof SyntaxError && 'body' in error) {
    response.status(400).json({ error: 'Request body must be valid JSON.' })
    return
  }

  if (error instanceof Error && 'type' in error && error.type === 'entity.too.large') {
    response.status(413).json({ error: 'Request body exceeds the allowed size.' })
    return
  }

  console.error('Unhandled API error', error)
  response.status(500).json({ error: 'An unexpected server error occurred.' })
}

app.use(errorHandler)

export default app
