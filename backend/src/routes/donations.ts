import { randomUUID } from 'node:crypto'
import { Router, type NextFunction, type Request, type Response } from 'express'
import rateLimit from 'express-rate-limit'
import type { QueryResultRow } from 'pg'
import { z } from 'zod'
import { requireAccessToken } from '../auth/require-access-token.js'
import { requirePermission } from '../auth/require-permission.js'
import { getDatabasePool } from '../db/pool.js'
import { isValidDateOnly } from '../utils/date.js'

interface DonorRow extends QueryResultRow {
  id: string
  donorNumber: string
  displayName: string
  donorType: 'individual' | 'organization' | 'anonymous'
  email: string | null
  phone: string | null
  address: string | null
  notes: string | null
  status: 'active' | 'deactivated'
  createdAt: Date
}

interface DonationRow extends QueryResultRow {
  id: string
  donationNumber: string
  donorId: string | null
  donorName: string
  donationType: string
  receivedAt: Date
  amountPhp: string | null
  description: string
  referenceNumber: string | null
  status: 'received' | 'void'
  createdByName: string
  items: Array<{
    description: string
    quantity: number
    unitLabel: string
    estimatedValuePhp: number | null
  }>
  giftCheck: {
    id: string
    checkNumber: string | null
    issuingBank: string | null
    expiresOn: string | null
    status: 'available' | 'redeemed' | 'void'
    redeemedAt: Date | null
  } | null
}

const donationTypes = [
  'cash',
  'cheque',
  'bank_transfer',
  'e_wallet',
  'gift_check',
  'in_kind_goods',
  'in_kind_equipment',
] as const

const donorCreateSchema = z
  .object({
    displayName: z.string().trim().min(2).max(160),
    donorType: z.enum(['individual', 'organization', 'anonymous']),
    email: z.string().trim().email().max(254).optional().or(z.literal('')),
    phone: z.string().trim().max(32).optional(),
    address: z.string().trim().max(300).optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict()

const donationItemSchema = z
  .object({
    description: z.string().trim().min(2).max(200),
    quantity: z.number().positive().max(1_000_000),
    unitLabel: z.string().trim().min(1).max(40),
    estimatedValuePhp: z.number().nonnegative().max(999_999_999.99).optional(),
  })
  .strict()

const donationCreateSchema = z
  .object({
    donorId: z.string().uuid().optional(),
    donorName: z.string().trim().min(2).max(160).optional(),
    donationType: z.enum(donationTypes),
    receivedAt: z.string().trim().min(1).max(40).optional(),
    amountPhp: z.number().positive().max(999_999_999.99).optional(),
    description: z.string().trim().min(2).max(1000),
    referenceNumber: z.string().trim().max(120).optional(),
    items: z.array(donationItemSchema).max(100).optional(),
    giftCheck: z
      .object({
        checkNumber: z.string().trim().max(80).optional(),
        issuingBank: z.string().trim().max(120).optional(),
        expiresOn: z.string().refine(isValidDateOnly, 'Enter a valid expiry date.').optional(),
        notes: z.string().trim().max(500).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((input, context) => {
    if (!input.donorId && !input.donorName) {
      context.addIssue({
        code: 'custom',
        path: ['donorName'],
        message: 'Select a donor or provide the donor name.',
      })
    }

    if (input.receivedAt && Number.isNaN(Date.parse(input.receivedAt))) {
      context.addIssue({
        code: 'custom',
        path: ['receivedAt'],
        message: 'Enter a valid received date and time.',
      })
    }

    if (
      ['cash', 'cheque', 'bank_transfer', 'e_wallet', 'gift_check'].includes(
        input.donationType,
      ) &&
      input.amountPhp === undefined
    ) {
      context.addIssue({
        code: 'custom',
        path: ['amountPhp'],
        message: 'Enter the amount for this monetary donation.',
      })
    }

    if (
      ['in_kind_goods', 'in_kind_equipment'].includes(input.donationType) &&
      !input.items?.length
    ) {
      context.addIssue({
        code: 'custom',
        path: ['items'],
        message: 'Add at least one item for an in-kind donation.',
      })
    }

    if (input.donationType === 'gift_check' && !input.giftCheck) {
      context.addIssue({
        code: 'custom',
        path: ['giftCheck'],
        message: 'Gift check details are required.',
      })
    }

    if (input.donationType !== 'gift_check' && input.giftCheck) {
      context.addIssue({
        code: 'custom',
        path: ['giftCheck'],
        message: 'Gift check details only apply to gift-check donations.',
      })
    }
  })

const voidSchema = z
  .object({
    reason: z.string().trim().min(2).max(500),
  })
  .strict()

const incomeCreateSchema = z
  .object({
    categoryKey: z.string().trim().min(1).max(64),
    receivedOn: z.string().refine(isValidDateOnly, 'Enter a valid received date.'),
    amountPhp: z.number().positive().max(999_999_999.99),
    sourceName: z.string().trim().max(160).optional(),
    description: z.string().trim().min(2).max(1000),
  })
  .strict()

const donorColumns = `id, donor_number AS "donorNumber", display_name AS "displayName",
                      donor_type AS "donorType", email, phone, address, notes, status,
                      created_at AS "createdAt"`
const donationColumns = `donation.id, donation.donation_number AS "donationNumber",
                         donation.donor_id AS "donorId",
                         donation.donor_name_snapshot AS "donorName",
                         donation.donation_type AS "donationType",
                         donation.received_at AS "receivedAt",
                         donation.amount_php::text AS "amountPhp",
                         donation.description, donation.reference_number AS "referenceNumber",
                         donation.status, staff.full_name AS "createdByName",
                         COALESCE(items.item_json, '[]'::json) AS items,
                         gift_check.gift_json AS "giftCheck"`

const donationsRouter = Router()
const donationsRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
})

function requireModuleAccess(request: Request, response: Response, next: NextFunction) {
  if (!request.auth) {
    response.status(401).json({ error: 'Authentication is required.' })
    return
  }

  next()
}

function parseUuid(value: string | string[]) {
  return z.string().uuid().safeParse(typeof value === 'string' ? value : '')
}

function formatNumber(prefix: string, value: string | number) {
  return `${prefix}-${String(value).padStart(4, '0')}`
}

donationsRouter.use(donationsRateLimit, requireAccessToken, requireModuleAccess)

donationsRouter.get(
  '/summary',
  requirePermission('donations.view'),
  async (_request, response) => {
    try {
      const [totals, monthly, types] = await Promise.all([
        getDatabasePool().query(
          `SELECT
             count(*) FILTER (WHERE status = 'received') AS "donationCount",
             COALESCE(sum(amount_php) FILTER (WHERE status = 'received'), 0)::text AS "donationTotal",
             count(*) FILTER (
               WHERE status = 'received'
                 AND received_at >= date_trunc('month', now())
             ) AS "monthCount",
             COALESCE(sum(amount_php) FILTER (
               WHERE status = 'received'
                 AND received_at >= date_trunc('month', now())
             ), 0)::text AS "monthTotal"
           FROM donations`,
        ),
        getDatabasePool().query(
          `SELECT to_char(month_start, 'YYYY-MM') AS month,
                  COALESCE(donations.amount, 0)::text AS "donationsPhp",
                  COALESCE(income.amount, 0)::text AS "otherIncomePhp"
           FROM generate_series(
             date_trunc('month', now()) - interval '5 months',
             date_trunc('month', now()),
             interval '1 month'
           ) AS month_start
           LEFT JOIN LATERAL (
             SELECT sum(amount_php) AS amount
             FROM donations
             WHERE status = 'received'
               AND received_at >= month_start
               AND received_at < month_start + interval '1 month'
           ) AS donations ON true
           LEFT JOIN LATERAL (
             SELECT sum(amount_php) AS amount
             FROM other_income
             WHERE status = 'received'
               AND received_on >= month_start::date
               AND received_on < (month_start + interval '1 month')::date
           ) AS income ON true
           ORDER BY month_start`,
        ),
        getDatabasePool().query(
          `SELECT donation_type AS "donationType", count(*) AS count,
                  COALESCE(sum(amount_php), 0)::text AS "amountPhp"
           FROM donations
           WHERE status = 'received'
           GROUP BY donation_type
           ORDER BY donation_type`,
        ),
      ])

      response.status(200).json({
        totals: totals.rows[0],
        monthly: monthly.rows,
        byType: types.rows,
      })
    } catch (error) {
      console.error('Donation summary request failed.', error)
      response.status(503).json({ error: 'Donation and income totals are temporarily unavailable.' })
    }
  },
)

donationsRouter.get(
  '/references',
  requirePermission('donations.view'),
  async (_request, response) => {
    try {
      const result = await getDatabasePool().query(
        `SELECT list_key AS "listKey", value_key AS "valueKey", label
         FROM system_reference_values
         WHERE list_key IN ('donation_types', 'income_categories')
           AND active = true
         ORDER BY list_key, label`,
      )

      response.status(200).json({ references: result.rows })
    } catch (error) {
      console.error('Donation reference request failed.', error)
      response.status(503).json({ error: 'Donation categories are temporarily unavailable.' })
    }
  },
)

donationsRouter.get(
  '/donors',
  requirePermission('donations.view'),
  async (request, response) => {
    const search = String(request.query.search ?? '').trim().slice(0, 100)
    const status = String(request.query.status ?? '')

    if (status && !['active', 'deactivated'].includes(status)) {
      response.status(400).json({ error: 'Choose a valid donor status.' })
      return
    }

    try {
      const result = await getDatabasePool().query<DonorRow>(
        `SELECT ${donorColumns}
         FROM donors
         WHERE ($1 = '' OR display_name ILIKE '%' || $1 || '%' OR donor_number ILIKE '%' || $1 || '%')
           AND ($2 = '' OR status = $2)
         ORDER BY display_name
         LIMIT 500`,
        [search, status],
      )

      response.status(200).json({ donors: result.rows })
    } catch (error) {
      console.error('Donor list request failed.', error)
      response.status(503).json({ error: 'Donor records are temporarily unavailable.' })
    }
  },
)

donationsRouter.post(
  '/donors',
  requirePermission('donations.manage'),
  async (request, response) => {
    const parsed = donorCreateSchema.safeParse(request.body)

    if (!parsed.success || !request.auth) {
      response.status(400).json({
        error: 'Check the donor details and try again.',
        fields: parsed.success ? undefined : parsed.error.flatten().fieldErrors,
      })
      return
    }

    const client = await getDatabasePool().connect()
    let transactionStarted = false

    try {
      await client.query('BEGIN')
      transactionStarted = true
      const number = await client.query<{ number: string }>(
        `SELECT nextval('donor_number_seq')::text AS number`,
      )
      const result = await client.query<DonorRow>(
        `INSERT INTO donors (
           id, donor_number, display_name, donor_type, email, phone, address, notes, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING ${donorColumns}`,
        [
          randomUUID(),
          formatNumber('DNR', number.rows[0]?.number ?? '1'),
          parsed.data.displayName,
          parsed.data.donorType,
          parsed.data.email?.toLowerCase() || null,
          parsed.data.phone || null,
          parsed.data.address || null,
          parsed.data.notes || null,
          request.auth.accountId,
        ],
      )

      await client.query('COMMIT')
      transactionStarted = false
      response.status(201).json({ donor: result.rows[0] })
    } catch (error) {
      if (transactionStarted) await client.query('ROLLBACK')
      console.error('Donor creation failed.', error)
      response.status(503).json({ error: 'The donor could not be saved right now.' })
    } finally {
      client.release()
    }
  },
)

donationsRouter.patch(
  '/donors/:donorId/status',
  requirePermission('donations.manage'),
  async (request, response) => {
    const donorId = parseUuid(request.params.donorId)
    const parsed = z.object({ status: z.enum(['active', 'deactivated']) }).strict().safeParse(request.body)

    if (!donorId.success || !parsed.success) {
      response.status(400).json({ error: 'Choose a valid donor status.' })
      return
    }

    try {
      const result = await getDatabasePool().query<DonorRow>(
        `UPDATE donors
         SET status = $1, updated_at = now()
         WHERE id = $2
         RETURNING ${donorColumns}`,
        [parsed.data.status, donorId.data],
      )

      if (!result.rows[0]) {
        response.status(404).json({ error: 'Donor record not found.' })
        return
      }

      response.status(200).json({ donor: result.rows[0] })
    } catch (error) {
      console.error('Donor status update failed.', error)
      response.status(503).json({ error: 'Donor status could not be changed right now.' })
    }
  },
)

donationsRouter.get(
  '/',
  requirePermission('donations.view'),
  async (request, response) => {
    const search = String(request.query.search ?? '').trim().slice(0, 100)
    const type = String(request.query.type ?? '')
    const status = String(request.query.status ?? '')
    const from = String(request.query.from ?? '')
    const to = String(request.query.to ?? '')

    if (
      (type && !donationTypes.includes(type as (typeof donationTypes)[number])) ||
      (status && !['received', 'void'].includes(status)) ||
      (from && !isValidDateOnly(from)) ||
      (to && !isValidDateOnly(to))
    ) {
      response.status(400).json({ error: 'Choose valid donation filters.' })
      return
    }

    try {
      const result = await getDatabasePool().query<DonationRow>(
        `SELECT ${donationColumns}
         FROM donations AS donation
         JOIN staff_accounts AS staff ON staff.id = donation.created_by
         LEFT JOIN LATERAL (
           SELECT json_agg(json_build_object(
             'description', item.item_description,
             'quantity', item.quantity,
             'unitLabel', item.unit_label,
             'estimatedValuePhp', item.estimated_value_php
           ) ORDER BY item.created_at) AS item_json
           FROM donation_items AS item
           WHERE item.donation_id = donation.id
         ) AS items ON true
         LEFT JOIN LATERAL (
           SELECT json_build_object(
             'id', gift.id,
             'checkNumber', gift.check_number,
             'issuingBank', gift.issuing_bank,
             'expiresOn', gift.expires_on,
             'status', gift.status,
             'redeemedAt', gift.redeemed_at
           ) AS gift_json
           FROM gift_checks AS gift
           WHERE gift.donation_id = donation.id
         ) AS gift_check ON true
         WHERE ($1 = '' OR donation.donation_number ILIKE '%' || $1 || '%'
                OR donation.donor_name_snapshot ILIKE '%' || $1 || '%'
                OR donation.description ILIKE '%' || $1 || '%')
           AND ($2 = '' OR donation.donation_type = $2)
           AND ($3 = '' OR donation.status = $3)
           AND ($4 = '' OR donation.received_at::date >= $4::date)
           AND ($5 = '' OR donation.received_at::date <= $5::date)
         ORDER BY donation.received_at DESC, donation.donation_number DESC
         LIMIT 500`,
        [search, type, status, from, to],
      )

      response.status(200).json({ donations: result.rows })
    } catch (error) {
      console.error('Donation list request failed.', error)
      response.status(503).json({ error: 'Donation records are temporarily unavailable.' })
    }
  },
)

donationsRouter.post(
  '/',
  requirePermission('donations.manage'),
  async (request, response) => {
    const parsed = donationCreateSchema.safeParse(request.body)

    if (!parsed.success || !request.auth) {
      response.status(400).json({
        error: 'Check the donation details and try again.',
        fields: parsed.success ? undefined : parsed.error.flatten().fieldErrors,
      })
      return
    }

    const client = await getDatabasePool().connect()
    let transactionStarted = false

    try {
      await client.query('BEGIN')
      transactionStarted = true
      let donorName = parsed.data.donorName ?? 'Anonymous donor'

      if (parsed.data.donorId) {
        const donor = await client.query<{ display_name: string; status: string }>(
          `SELECT display_name, status
           FROM donors
           WHERE id = $1
           FOR SHARE`,
          [parsed.data.donorId],
        )

        if (!donor.rows[0] || donor.rows[0].status !== 'active') {
          await client.query('ROLLBACK')
          transactionStarted = false
          response.status(409).json({ error: 'Choose an active donor record.' })
          return
        }

        donorName = donor.rows[0].display_name
      }

      const number = await client.query<{ number: string }>(
        `SELECT nextval('donation_number_seq')::text AS number`,
      )
      const receivedAt = parsed.data.receivedAt
        ? new Date(parsed.data.receivedAt).toISOString()
        : null
      const donationId = randomUUID()
      const donation = await client.query<DonationRow>(
        `INSERT INTO donations (
           id, donation_number, donor_id, donor_name_snapshot, donation_type,
           received_at, amount_php, description, reference_number, created_by
         )
         VALUES ($1, $2, $3, $4, $5, COALESCE($6::timestamptz, now()), $7, $8, $9, $10)
         RETURNING id, donation_number AS "donationNumber",
                   donor_id AS "donorId", donor_name_snapshot AS "donorName",
                   donation_type AS "donationType", received_at AS "receivedAt",
                   amount_php::text AS "amountPhp", description,
                   reference_number AS "referenceNumber", status`,
        [
          donationId,
          formatNumber('DON', number.rows[0]?.number ?? '1'),
          parsed.data.donorId ?? null,
          donorName,
          parsed.data.donationType,
          receivedAt,
          parsed.data.amountPhp ?? null,
          parsed.data.description,
          parsed.data.referenceNumber || null,
          request.auth.accountId,
        ],
      )

      for (const item of parsed.data.items ?? []) {
        await client.query(
          `INSERT INTO donation_items (
             id, donation_id, item_description, quantity, unit_label, estimated_value_php
           )
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            randomUUID(),
            donationId,
            item.description,
            item.quantity,
            item.unitLabel,
            item.estimatedValuePhp ?? null,
          ],
        )
      }

      if (parsed.data.giftCheck) {
        await client.query(
          `INSERT INTO gift_checks (
             id, donation_id, check_number, issuing_bank, expires_on, notes
           )
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            randomUUID(),
            donationId,
            parsed.data.giftCheck.checkNumber || null,
            parsed.data.giftCheck.issuingBank || null,
            parsed.data.giftCheck.expiresOn ?? null,
            parsed.data.giftCheck.notes || null,
          ],
        )
      }

      await client.query('COMMIT')
      transactionStarted = false
      response.status(201).json({ donation: donation.rows[0] })
    } catch (error) {
      if (transactionStarted) await client.query('ROLLBACK')
      console.error('Donation creation failed.', error)
      response.status(503).json({ error: 'The donation could not be recorded right now.' })
    } finally {
      client.release()
    }
  },
)

donationsRouter.patch(
  '/:donationId/void',
  requirePermission('donations.manage'),
  async (request, response) => {
    const donationId = parseUuid(request.params.donationId)
    const parsed = voidSchema.safeParse(request.body)

    if (!donationId.success || !parsed.success || !request.auth) {
      response.status(400).json({
        error: 'Enter a valid reason for voiding this donation.',
        fields: parsed.success ? undefined : parsed.error.flatten().fieldErrors,
      })
      return
    }

    const client = await getDatabasePool().connect()
    let transactionStarted = false

    try {
      await client.query('BEGIN')
      transactionStarted = true
      const current = await client.query<{ status: string }>(
        `SELECT status FROM donations WHERE id = $1 FOR UPDATE`,
        [donationId.data],
      )

      if (current.rows[0]?.status !== 'received') {
        await client.query('ROLLBACK')
        transactionStarted = false
        response.status(409).json({ error: 'The donation was not found or is already void.' })
        return
      }

      const giftCheck = await client.query<{ status: string }>(
        `SELECT status FROM gift_checks WHERE donation_id = $1 FOR UPDATE`,
        [donationId.data],
      )

      if (giftCheck.rows[0]?.status === 'redeemed') {
        await client.query('ROLLBACK')
        transactionStarted = false
        response.status(409).json({ error: 'A redeemed gift check cannot be voided.' })
        return
      }

      const result = await client.query(
        `UPDATE donations
         SET status = 'void', void_reason = $1, voided_by = $2, voided_at = now()
         WHERE id = $3 AND status = 'received'
         RETURNING id, donation_number AS "donationNumber", status`,
        [parsed.data.reason, request.auth.accountId, donationId.data],
      )
      await client.query(
        `UPDATE gift_checks SET status = 'void', redeemed_at = NULL
         WHERE donation_id = $1 AND status = 'available'`,
        [donationId.data],
      )
      await client.query('COMMIT')
      transactionStarted = false
      response.status(200).json({ donation: result.rows[0] })
    } catch (error) {
      if (transactionStarted) {
        try {
          await client.query('ROLLBACK')
        } catch (rollbackError) {
          console.error('Donation void rollback failed.', rollbackError)
        }
      }

      console.error('Donation void request failed.', error)
      response.status(503).json({ error: 'The donation status could not be changed right now.' })
    } finally {
      client.release()
    }
  },
)

donationsRouter.get(
  '/gift-checks',
  requirePermission('donations.view'),
  async (request, response) => {
    const status = String(request.query.status ?? '')

    if (status && !['available', 'redeemed', 'void'].includes(status)) {
      response.status(400).json({ error: 'Choose a valid gift-check status.' })
      return
    }

    try {
      const result = await getDatabasePool().query(
        `SELECT gift.id, donation.donation_number AS "donationNumber",
                donation.donor_name_snapshot AS "donorName", donation.received_at AS "receivedAt",
                donation.amount_php::text AS "amountPhp", gift.check_number AS "checkNumber",
                gift.issuing_bank AS "issuingBank", gift.expires_on AS "expiresOn",
                gift.status, gift.redeemed_at AS "redeemedAt", gift.notes
         FROM gift_checks AS gift
         JOIN donations AS donation ON donation.id = gift.donation_id
         WHERE donation.status = 'received'
           AND ($1 = '' OR gift.status = $1)
         ORDER BY gift.expires_on NULLS LAST, donation.received_at DESC
         LIMIT 500`,
        [status],
      )

      response.status(200).json({ giftChecks: result.rows })
    } catch (error) {
      console.error('Gift-check list request failed.', error)
      response.status(503).json({ error: 'Gift-check records are temporarily unavailable.' })
    }
  },
)

donationsRouter.patch(
  '/gift-checks/:giftCheckId/redeem',
  requirePermission('donations.manage'),
  async (request, response) => {
    const giftCheckId = parseUuid(request.params.giftCheckId)

    if (!giftCheckId.success) {
      response.status(400).json({ error: 'Choose a valid gift check.' })
      return
    }

    try {
      const result = await getDatabasePool().query(
        `UPDATE gift_checks
         SET status = 'redeemed', redeemed_at = now()
         WHERE id = $1 AND status = 'available'
         RETURNING id, status, redeemed_at AS "redeemedAt"`,
        [giftCheckId.data],
      )

      if (!result.rows[0]) {
        response.status(409).json({ error: 'The gift check is not available for redemption.' })
        return
      }

      response.status(200).json({ giftCheck: result.rows[0] })
    } catch (error) {
      console.error('Gift-check redemption failed.', error)
      response.status(503).json({ error: 'The gift check could not be redeemed right now.' })
    }
  },
)

donationsRouter.get(
  '/income',
  requirePermission('donations.view'),
  async (request, response) => {
    const search = String(request.query.search ?? '').trim().slice(0, 100)
    const status = String(request.query.status ?? '')
    const category = String(request.query.category ?? '')

    if (status && !['received', 'void'].includes(status)) {
      response.status(400).json({ error: 'Choose a valid income status.' })
      return
    }

    try {
      const result = await getDatabasePool().query(
        `SELECT income.id, income.income_number AS "incomeNumber",
                income.category_key AS "categoryKey", category.label AS "categoryLabel",
                income.received_on AS "receivedOn", income.amount_php::text AS "amountPhp",
                income.source_name AS "sourceName", income.description, income.status,
                income.created_at AS "createdAt"
         FROM other_income AS income
         JOIN system_reference_values AS category
           ON category.list_key = 'income_categories'
          AND category.value_key = income.category_key
         WHERE ($1 = '' OR income.income_number ILIKE '%' || $1 || '%'
                OR income.description ILIKE '%' || $1 || '%'
                OR COALESCE(income.source_name, '') ILIKE '%' || $1 || '%')
           AND ($2 = '' OR income.status = $2)
           AND ($3 = '' OR income.category_key = $3)
         ORDER BY income.received_on DESC, income.income_number DESC
         LIMIT 500`,
        [search, status, category],
      )

      response.status(200).json({ income: result.rows })
    } catch (error) {
      console.error('Other income list request failed.', error)
      response.status(503).json({ error: 'Other income records are temporarily unavailable.' })
    }
  },
)

donationsRouter.post(
  '/income',
  requirePermission('donations.manage'),
  async (request, response) => {
    const parsed = incomeCreateSchema.safeParse(request.body)

    if (!parsed.success || !request.auth) {
      response.status(400).json({
        error: 'Check the income details and try again.',
        fields: parsed.success ? undefined : parsed.error.flatten().fieldErrors,
      })
      return
    }

    try {
      const category = await getDatabasePool().query(
        `SELECT 1
         FROM system_reference_values
         WHERE list_key = 'income_categories'
           AND value_key = $1
           AND active = true`,
        [parsed.data.categoryKey],
      )

      if (!category.rows[0]) {
        response.status(400).json({ error: 'Choose an active income category.' })
        return
      }

      const result = await getDatabasePool().query(
        `INSERT INTO other_income (
           id, income_number, category_key, received_on, amount_php, source_name,
           description, created_by
         )
         VALUES (
           $1, 'INC-' || lpad(nextval('income_number_seq')::text, 4, '0'),
           $2, $3, $4, $5, $6, $7
         )
         RETURNING id, income_number AS "incomeNumber", category_key AS "categoryKey",
                   received_on AS "receivedOn", amount_php::text AS "amountPhp",
                   source_name AS "sourceName", description, status`,
        [
          randomUUID(),
          parsed.data.categoryKey,
          parsed.data.receivedOn,
          parsed.data.amountPhp,
          parsed.data.sourceName || null,
          parsed.data.description,
          request.auth.accountId,
        ],
      )

      response.status(201).json({ income: result.rows[0] })
    } catch (error) {
      console.error('Other income creation failed.', error)
      response.status(503).json({ error: 'The income record could not be saved right now.' })
    }
  },
)

donationsRouter.patch(
  '/income/:incomeId/void',
  requirePermission('donations.manage'),
  async (request, response) => {
    const incomeId = parseUuid(request.params.incomeId)
    const parsed = voidSchema.safeParse(request.body)

    if (!incomeId.success || !parsed.success || !request.auth) {
      response.status(400).json({
        error: 'Enter a valid reason for voiding this income record.',
        fields: parsed.success ? undefined : parsed.error.flatten().fieldErrors,
      })
      return
    }

    try {
      const result = await getDatabasePool().query(
        `UPDATE other_income
         SET status = 'void', void_reason = $1, voided_by = $2, voided_at = now()
         WHERE id = $3 AND status = 'received'
         RETURNING id, income_number AS "incomeNumber", status`,
        [parsed.data.reason, request.auth.accountId, incomeId.data],
      )

      if (!result.rows[0]) {
        response.status(409).json({ error: 'The income record was not found or is already void.' })
        return
      }

      response.status(200).json({ income: result.rows[0] })
    } catch (error) {
      console.error('Other income void request failed.', error)
      response.status(503).json({ error: 'The income status could not be changed right now.' })
    }
  },
)

export default donationsRouter
