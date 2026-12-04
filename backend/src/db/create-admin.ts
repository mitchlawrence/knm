import 'dotenv/config'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline/promises'
import { z } from 'zod'
import { hashPassword } from '../auth/password.js'
import { adminAccountMutationLockKey } from './locks.js'
import { createDirectDatabasePool } from './pool.js'

const adminDetailsSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
})

function promptText(question: string) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  return prompt.question(question).then((answer) => {
    prompt.close()
    return answer.trim()
  })
}

function promptHidden(question: string) {
  const input = process.stdin

  if (!input.isTTY) {
    return Promise.reject(new Error('Run initial administrator setup in an interactive terminal.'))
  }

  return new Promise<string>((resolve, reject) => {
    const previousRawMode = input.isRaw
    let value = ''

    process.stdout.write(question)
    input.setRawMode(true)
    input.resume()

    const finish = () => {
      input.off('data', onData)
      input.setRawMode(previousRawMode ?? false)
      input.pause()
      process.stdout.write('\n')
    }

    const onData = (chunk: Buffer) => {
      for (const character of chunk.toString()) {
        if (character === '\u0003') {
          finish()
          reject(new Error('Initial administrator setup was canceled.'))
          return
        }

        if (character === '\r' || character === '\n') {
          finish()
          resolve(value)
          return
        }

        if (character === '\u007f' || character === '\b') {
          value = [...value].slice(0, -1).join('')
        } else if (character >= ' ') {
          value += character
        }
      }
    }

    input.on('data', onData)
  })
}

async function createInitialAdmin() {
  const fullName = await promptText('Administrator full name: ')
  const email = await promptText('Administrator email: ')
  const parsedDetails = adminDetailsSchema.safeParse({ fullName, email })

  if (!parsedDetails.success) {
    throw new Error('Enter a valid name and email address.')
  }

  const password = await promptHidden('Password (at least 12 characters, maximum 72 UTF-8 bytes): ')
  const passwordConfirmation = await promptHidden('Confirm password (input hidden): ')

  if (password !== passwordConfirmation) {
    throw new Error('The passwords do not match.')
  }

  const passwordHash = await hashPassword(password)
  const pool = createDirectDatabasePool()

  try {
    const client = await pool.connect()

    try {
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock($1)', [adminAccountMutationLockKey])

      const activeAdmins = await client.query(
        `SELECT id
         FROM staff_accounts
         WHERE role_key = 'admin' AND status = 'active'
         LIMIT 1`,
      )

      if (activeAdmins.rowCount) {
        throw new Error('An active administrator already exists.')
      }

      await client.query(
        `INSERT INTO staff_accounts
           (id, full_name, email, role_key, password_hash, status)
         VALUES ($1, $2, $3, 'admin', $4, 'active')`,
        [
          randomUUID(),
          parsedDetails.data.fullName,
          parsedDetails.data.email.toLowerCase(),
          passwordHash,
        ],
      )
      await client.query('COMMIT')
      console.info(`Initial administrator account created for ${parsedDetails.data.email}.`)
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  } finally {
    await pool.end()
  }
}

createInitialAdmin().catch((error: unknown) => {
  console.error('Initial administrator setup failed.', error)
  process.exitCode = 1
})
