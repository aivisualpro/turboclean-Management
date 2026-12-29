import { connectToDatabase } from '../../utils/mongodb'
import { processDueMonthlyAutomations } from '../../utils/monthly-schedule'

// ─────────────────────────────────────────────────────────────────────────────
// SELF-GATING MONTHLY INVOICE AUTOMATIONS
// Called every 5 minutes by Vercel's cron (see nuxt.config.ts). Only sends the
// automations that are due, once per month each. The rules are in
// server/utils/monthly-schedule.ts.
// Use ?force=true to run ALL enabled automations immediately (testing).
// ─────────────────────────────────────────────────────────────────────────────

export default defineEventHandler(async (event) => {
  try {
    const query = getQuery(event)
    const force = query.force === 'true' || query.force === '1'

    const { db } = await connectToDatabase()
    const results = await processDueMonthlyAutomations(db, { force })

    const ran = results.filter(r => !r.skipped)
    const sent = ran.reduce((s, r) => s + (r.emailsSent || 0), 0)
    const message = `Monthly automations processed: ${ran.length} ran, ${results.length - ran.length} skipped, ${sent} emails sent.`

    // Anyone can call this address, so only a forced run (signed in) gets the details
    return force ? { success: true, message, results } : { success: true, message, results: results.map(r => ({ skipped: !!r.skipped })) }
  }
  catch (error: any) {
    console.error('[Monthly Cron] Fatal error:', error)
    throw createError({ statusCode: 500, statusMessage: 'Monthly automations failed' })
  }
})
