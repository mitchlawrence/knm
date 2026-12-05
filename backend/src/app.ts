import 'dotenv/config'
import cors from 'cors'
import express, { type ErrorRequestHandler } from 'express'
import rateLimit from 'express-rate-limit'
import helmet from 'helmet'
import { assertTokenSecretsConfigured } from './auth/tokens.js'
import { enforceModulePermission } from './auth/enforce-module-permission.js'
import { requireAccessToken } from './auth/require-access-token.js'
import authRouter from './routes/auth.ts'
import contactRouter from './routes/contact.js'
import passwordResetRouter from './routes/password-reset.ts'
import residentsRouter from './routes/residents.js'
import admissionsRouter from './routes/admissions.js'
import staffAdminRouter from './routes/staff-admin.js'
import residentWorkflowsRouter from './routes/resident-workflows.js'
import residentIdentificationRouter from './routes/resident-identification.js'
import residentDocumentsRouter from './routes/resident-documents.js'
import maintenanceRouter from './routes/maintenance.js'
import inventoryRouter from './routes/inventory.js'
import assetsRouter from './routes/assets.js'
import donationsRouter from './routes/donations.js'
import outdoorLogsRouter from './routes/outdoor-logs.js'
import databaseManagementRouter from './routes/database-management.js'
import activityLogsRouter from './routes/activity-logs.js'
import reportsRouter from './routes/reports.js'
import permissionsRouter from './routes/permissions.js'
import { auditSuccessfulWrites } from './services/activity-logging.js'

const configuredOrigins = process.env.FRONTEND_ORIGINS

if (process.env.NODE_ENV === 'production' && !configuredOrigins) {
  throw new Error('FRONTEND_ORIGINS must be configured in production.')
}

if (process.env.NODE_ENV === 'production' && !process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL must be configured in production.')
}

if (process.env.NODE_ENV === 'production') {
  assertTokenSecretsConfigured()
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
app.use(cors({ origin: allowedOrigins, credentials: true, methods: ['GET', 'PATCH', 'POST', 'PUT'] }))
app.use(express.json({ limit: '16kb' }))
app.use(
  '/api',
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 1800,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_request, response) => {
      response.status(429).json({ error: 'Too many requests. Please wait before trying again.' })
    },
  }),
)
app.use('/api', auditSuccessfulWrites)

app.get('/api/health', (_request, response) => {
  response.status(200).json({ status: 'ok' })
})

app.use('/api/auth', (request, response, next) => {
  if (request.method === 'POST' && !allowedOrigins.includes(request.get('origin') ?? '')) {
    response.status(403).json({ error: 'Request origin is not allowed.' })
    return
  }

  next()
})

app.use('/api/auth', authRouter)
app.use('/api/auth/password-reset', passwordResetRouter)
app.use('/api/contact', contactRouter)
app.use('/api/admin/staff', staffAdminRouter)
app.use('/api/mis', requireAccessToken, enforceModulePermission)
app.use('/api/mis', residentIdentificationRouter)
app.use('/api/mis', residentDocumentsRouter)
app.use('/api/mis', residentWorkflowsRouter)
app.use('/api/mis/permissions', permissionsRouter)
app.use('/api/mis/maintenance', maintenanceRouter)
app.use('/api/mis/inventory', inventoryRouter)
app.use('/api/mis/assets', assetsRouter)
app.use('/api/mis/residents', residentsRouter)
app.use('/api/mis/admissions', admissionsRouter)
app.use('/api/mis/donations', donationsRouter)
app.use('/api/mis/outdoor', outdoorLogsRouter)
app.use('/api/mis/database', databaseManagementRouter)
app.use('/api/mis/activity', activityLogsRouter)
app.use('/api/mis/reports', reportsRouter)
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
