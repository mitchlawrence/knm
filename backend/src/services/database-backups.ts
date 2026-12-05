import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, stat, unlink } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { createDatabasePool, getDatabasePool } from '../db/pool.js'

interface BackupMetadata {
  id: string
  filename: string
  sizeBytes: string
  sha256: string
  createdAt: Date
  expiresAt: Date
}

const backupLockKey = 761_920_431
let backupPool: ReturnType<typeof createDatabasePool> | undefined

function backupDirectory() {
  return resolve(process.env.BACKUP_DIRECTORY ?? 'var/backups')
}

function backupConnectionString() {
  const connectionString = process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL

  if (!connectionString) {
    throw new Error('DIRECT_DATABASE_URL or DATABASE_URL must be configured for database backups.')
  }

  const url = new URL(connectionString)

  if (/-pooler(?:\.|$)/.test(url.hostname)) {
    throw new Error('Database backups require a direct PostgreSQL connection, not a transaction pooler.')
  }

  return connectionString
}

function getBackupPool() {
  backupPool ??= createDatabasePool(backupConnectionString())
  return backupPool
}

function postgresEnvironment() {
  const url = new URL(backupConnectionString())

  return {
    ...process.env,
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGSSLMODE: url.searchParams.get('sslmode') ?? 'require',
    PGCONNECT_TIMEOUT: '10',
  }
}

function runPostgresTool(command: 'pg_dump' | 'pg_restore', arguments_: string[]) {
  const environment = postgresEnvironment()

  return new Promise<void>((resolvePromise, rejectPromise) => {
    const process = spawn(command, arguments_, {
      env: environment,
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    let errorOutput = ''

    process.stderr.setEncoding('utf8')
    process.stderr.on('data', (chunk: string) => {
      errorOutput = `${errorOutput}${chunk}`.slice(-8000)
    })
    process.once('error', rejectPromise)
    process.once('close', (exitCode) => {
      if (exitCode === 0) {
        resolvePromise()
      } else {
        rejectPromise(
          new Error(`${command} exited with code ${exitCode ?? 'unknown'}: ${errorOutput.trim()}`),
        )
      }
    })
  })
}

async function fileSha256(filePath: string) {
  const hash = createHash('sha256')

  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk)
  }

  return hash.digest('hex')
}

async function lockBackupOperation() {
  const client = await getBackupPool().connect()
  try {
    const result = await client.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock($1) AS locked',
      [backupLockKey],
    )

    if (!result.rows[0]?.locked) {
      throw new Error('Another backup or restore operation is already in progress.')
    }
  } catch (error) {
    client.release()
    throw error
  }

  return async () => {
    try {
      await client.query('SELECT pg_advisory_unlock($1)', [backupLockKey])
    } finally {
      client.release()
    }
  }
}

async function writeDatabaseBackup(createdBy: string | null) {
  const id = randomUUID()
  const filename = `knm-${id}.dump`
  const filePath = resolve(backupDirectory(), filename)
  let metadataSaved = false

  try {
    await mkdir(backupDirectory(), { recursive: true, mode: 0o700 })
    await runPostgresTool('pg_dump', [
      '--format=custom',
      '--no-owner',
      '--no-acl',
      '--file',
      filePath,
    ])

    const backupStat = await stat(filePath)
    if (!backupStat.isFile() || backupStat.size === 0) {
      throw new Error('The database backup file is empty or invalid.')
    }

    const sha256 = await fileSha256(filePath)
    const result = await getDatabasePool().query<BackupMetadata>(
      `INSERT INTO database_backups
         (id, filename, size_bytes, sha256, created_by, expires_at)
       VALUES (
         $1, $2, $3, $4, $5,
         now() + make_interval(days => (
           SELECT numeric_value
           FROM system_settings
           WHERE setting_key = 'backup_retention_days'
         ))
       )
       RETURNING id, filename, size_bytes AS "sizeBytes", sha256,
                 created_at AS "createdAt", expires_at AS "expiresAt"`,
      [id, filename, backupStat.size, sha256, createdBy],
    )
    metadataSaved = true
    return result.rows[0]
  } catch (error) {
    if (!metadataSaved) {
      try {
        await unlink(filePath)
      } catch (cleanupError) {
        if (!(cleanupError instanceof Error && 'code' in cleanupError && cleanupError.code === 'ENOENT')) {
          console.error('Incomplete backup file cleanup failed.', cleanupError)
        }
      }
    }

    throw error
  }
}

export async function createDatabaseBackup(createdBy: string | null) {
  const unlock = await lockBackupOperation()

  try {
    return await writeDatabaseBackup(createdBy)
  } finally {
    await unlock()
  }
}

export async function listDatabaseBackups() {
  const result = await getDatabasePool().query<BackupMetadata>(
    `SELECT id, filename, size_bytes AS "sizeBytes", sha256,
            created_at AS "createdAt", expires_at AS "expiresAt"
     FROM database_backups
     ORDER BY created_at DESC
     LIMIT 100`,
  )
  return result.rows
}

export async function getDatabaseBackup(id: string) {
  const result = await getDatabasePool().query<BackupMetadata>(
    `SELECT id, filename, size_bytes AS "sizeBytes", sha256,
            created_at AS "createdAt", expires_at AS "expiresAt"
     FROM database_backups
     WHERE id = $1`,
    [id],
  )
  const backup = result.rows[0]

  if (!backup || !/^knm-[0-9a-f-]{36}\.dump$/.test(backup.filename)) {
    return null
  }

  return { ...backup, filePath: resolve(backupDirectory(), backup.filename) }
}

export async function verifyDatabaseBackup(backup: Awaited<ReturnType<typeof getDatabaseBackup>>) {
  if (!backup) {
    return false
  }

  try {
    const file = await stat(backup.filePath)
    return (
      file.isFile() &&
      String(file.size) === String(backup.sizeBytes) &&
      (await fileSha256(backup.filePath)) === backup.sha256
    )
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false
    }

    throw error
  }
}

export async function restoreDatabaseBackup(filePath: string) {
  const unlock = await lockBackupOperation()

  try {
    await runPostgresTool('pg_restore', [
      '--clean',
      '--if-exists',
      '--no-owner',
      '--no-acl',
      '--exit-on-error',
      '--exclude-table=public.database_backups',
      filePath,
    ])
  } finally {
    await unlock()
  }
}

export async function pruneExpiredDatabaseBackups() {
  const result = await getDatabasePool().query<Pick<BackupMetadata, 'id' | 'filename'>>(
    `SELECT id, filename
     FROM database_backups
     WHERE expires_at <= now()`,
  )

  for (const backup of result.rows) {
    if (!/^knm-[0-9a-f-]{36}\.dump$/.test(backup.filename)) {
      throw new Error(`Refusing to remove a backup with an invalid filename: ${backup.filename}`)
    }

    const filePath = resolve(backupDirectory(), backup.filename)

    try {
      await unlink(filePath)
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
        throw error
      }
    }

    await getDatabasePool().query(`DELETE FROM database_backups WHERE id = $1`, [backup.id])
  }
}

export async function runScheduledDatabaseBackup() {
  const unlock = await lockBackupOperation()

  try {
    const settings = await getDatabasePool().query<{
      enabled: number
      latestBackupAt: Date | null
    }>(
      `SELECT
         (SELECT numeric_value FROM system_settings WHERE setting_key = 'backup_schedule_enabled') AS enabled,
         (SELECT max(created_at) FROM database_backups) AS "latestBackupAt"`,
    )
    const schedule = settings.rows[0]
    const now = new Date()
    const scheduledTimeReached = now.getUTCHours() >= 2
    const backupCreatedToday =
      schedule?.latestBackupAt &&
      new Date(schedule.latestBackupAt).toISOString().slice(0, 10) === now.toISOString().slice(0, 10)

    if (schedule?.enabled !== 1 || !scheduledTimeReached || backupCreatedToday) {
      return false
    }

    await writeDatabaseBackup(null)
    await pruneExpiredDatabaseBackups()
    return true
  } finally {
    await unlock()
  }
}
