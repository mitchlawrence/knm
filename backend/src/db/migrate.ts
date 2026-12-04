import 'dotenv/config'
import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createDatabasePool } from './pool.js'

const migrationDirectory = fileURLToPath(new URL('../../db/migrations/', import.meta.url))
const migrationNamePattern = /^\d{4}_[a-z0-9_]+\.sql$/
const migrationLockKey = 741_206_031

async function applyMigrations() {
  const directDatabaseUrl = process.env.DIRECT_DATABASE_URL

  if (!directDatabaseUrl) {
    throw new Error('DIRECT_DATABASE_URL must be configured for database migrations.')
  }

  if (/-pooler(?:\.|$)/.test(new URL(directDatabaseUrl).hostname)) {
    throw new Error('DIRECT_DATABASE_URL must use Neon direct endpoint, not its pooler.')
  }

  const pool = createDatabasePool(directDatabaseUrl)

  try {
    const client = await pool.connect()
    let lockAcquired = false

    try {
      await client.query('SELECT pg_advisory_lock($1)', [migrationLockKey])
      lockAcquired = true
      await client.query(`
        CREATE TABLE IF NOT EXISTS knm_schema_migrations (
          name TEXT PRIMARY KEY,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `)

      const migrationFiles = (await readdir(migrationDirectory))
        .filter((name) => migrationNamePattern.test(name))
        .sort()

      for (const name of migrationFiles) {
        const { rowCount } = await client.query(
          'SELECT name FROM knm_schema_migrations WHERE name = $1',
          [name],
        )

        if (rowCount) {
          continue
        }

        const sql = await readFile(new URL(`../../db/migrations/${name}`, import.meta.url), 'utf8')
        await client.query('BEGIN')

        try {
          await client.query(sql)
          await client.query('INSERT INTO knm_schema_migrations (name) VALUES ($1)', [name])
          await client.query('COMMIT')
          console.info(`Applied database migration ${name}.`)
        } catch (error) {
          await client.query('ROLLBACK')
          throw error
        }
      }

      console.info('Database migrations are up to date.')
    } finally {
      try {
        if (lockAcquired) {
          await client.query('SELECT pg_advisory_unlock($1)', [migrationLockKey])
        }
      } finally {
        client.release()
      }
    }
  } finally {
    await pool.end()
  }
}

applyMigrations().catch((error: unknown) => {
  console.error('Database migration failed.', error)
  process.exitCode = 1
})
