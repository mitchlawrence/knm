import { runScheduledDatabaseBackup } from './database-backups.js'

export function startDatabaseBackupScheduler() {
  if (process.env.NODE_ENV === 'test' || process.env.ENABLE_SCHEDULED_BACKUPS === 'false') {
    return
  }

  const run = () => {
    void runScheduledDatabaseBackup().catch((error: unknown) => {
      console.error('Scheduled database backup failed.', error)
    })
  }

  run()
  const timer = setInterval(run, 60 * 60 * 1000)
  timer.unref()
}
