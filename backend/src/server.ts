import 'dotenv/config'
import app from './app.js'
import { startDatabaseBackupScheduler } from './services/database-backup-scheduler.js'

const port = Number(process.env.PORT ?? 3000)

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be a valid TCP port number.')
}

app.listen(port, '0.0.0.0', () => {
  console.info(`KNM API listening on port ${port}.`)
  startDatabaseBackupScheduler()
})
