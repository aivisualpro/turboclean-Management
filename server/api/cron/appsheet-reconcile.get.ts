/**
 * GET /api/cron/appsheet-reconcile  — safety net for the AppSheet → app sync.
 *
 * Runs every hour (Vercel cron, see nuxt.config.ts). Reads the last few days of WorkOrders from
 * AppSheet and adds any that never reached the app (e.g. the webhook's save failed while MongoDB was
 * switching its primary — 43 work orders were lost that way on 2026-12-09 / 12-14).
 *
 * Same rules as Settings → General → AppSheet Sync: only ADDS, never changes or deletes anything,
 * and skips rows that look re-entered by hand (same dealer + day + stock/VIN + service).
 *
 * Who may call it: Vercel's cron (or `Authorization: Bearer CRON_SECRET` when that is set),
 * or a signed-in user. `?days=` (1–31, default 3) widens the window.
 */
import { connectToDatabase } from '../../utils/mongodb'
import { addMissingFromAppSheet } from '../../utils/appsheet-missing'
import { getUserSession } from '../../utils/auth'

export default defineEventHandler(async (event) => {
  const auth = String(getHeader(event, 'authorization') || '')
  const ua = String(getHeader(event, 'user-agent') || '')
  const cronOk = process.env.CRON_SECRET ? auth === `Bearer ${process.env.CRON_SECRET}` : /vercel-cron/i.test(ua)
  if (!cronOk && !(await getUserSession(event))) throw createError({ statusCode: 401, statusMessage: 'Sign in first' })

  const days = Math.min(31, Math.max(1, Number(getQuery(event).days) || 3))
  const today = new Date()
  const since = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - days))

  const { db } = await connectToDatabase()
  const report = await addMissingFromAppSheet(db, { since, tables: ['WorkOrders'] })
  const wo = report.tables.find(t => t.table === 'WorkOrders')
  const summary = {
    since: report.since,
    checked: wo?.checked ?? 0,
    alreadyInApp: wo?.alreadyInApp ?? 0,
    added: wo?.added ?? 0,
    skippedLookAlikes: wo?.missing.filter(m => m.warning).map(m => ({ id: m.id, label: m.label, warning: m.warning })) ?? [],
    // a duplicate key just means the webhook delivered it at the same moment — not a failure
    failed: (wo?.failed ?? []).filter(f => !/duplicate key/i.test(f.error)),
    error: wo?.error,
  }
  if (summary.error) console.error('[AppSheet reconcile] failed:', summary.error)
  else if (summary.added || summary.failed.length || summary.skippedLookAlikes.length) console.warn('[AppSheet reconcile]', JSON.stringify(summary).slice(0, 1000))
  else console.log(`[AppSheet reconcile] OK — ${summary.checked} work orders since ${summary.since}, none missing`)
  return { success: !summary.error && !summary.failed.length, ...summary }
})
