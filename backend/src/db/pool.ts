import { Pool } from 'pg'

let applicationPool: Pool | undefined

export function createDatabasePool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) {
    throw new Error('DATABASE_URL must be configured before using the database.')
  }

  const databaseUrl = new URL(connectionString)

  if (!['postgres:', 'postgresql:'].includes(databaseUrl.protocol)) {
    throw new Error('DATABASE_URL must use the PostgreSQL protocol.')
  }

  if (
    process.env.NODE_ENV === 'production' &&
    databaseUrl.searchParams.get('sslmode') !== 'require'
  ) {
    throw new Error('DATABASE_URL must require SSL in production.')
  }

  return new Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
  })
}

export function createDirectDatabasePool(connectionString = process.env.DIRECT_DATABASE_URL) {
  if (!connectionString) {
    throw new Error('DIRECT_DATABASE_URL must be configured for direct database operations.')
  }

  if (/-pooler(?:\.|$)/.test(new URL(connectionString).hostname)) {
    throw new Error('DIRECT_DATABASE_URL must use Neon direct endpoint, not its pooler.')
  }

  return createDatabasePool(connectionString)
}

export function getDatabasePool() {
  applicationPool ??= createDatabasePool()
  return applicationPool
}
