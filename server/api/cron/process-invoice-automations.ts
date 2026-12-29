import { connectToDatabase } from '../../utils/mongodb'
import { processDueInvoiceAutomations } from '../../utils/invoice-automation'

// ─────────────────────────────────────────────────────────────────────────────
// SELF-GATING DAILY & WEEKLY INVOICE AUTOMATIONS
// Called every 5 minutes by Vercel's cron (see nuxt.config.ts). Each enabled
// automation fires at most ONCE per scheduled day (claimed atomically via
// lastRunKey), on its own time and timezone. Safe to call as often as you like.
// Use ?force=true to run ALL enabled automations immediately (testing).
// ─────────────────────────────────────────────────────────────────────────────

export default defineEventHandler(async (event) => {
  try {
    const query = getQuery(event)
    const force = query.force === 'true' || query.force === '1'

    const { db } = await connectToDatabase()
    const { processed, results } = await processDueInvoiceAutomations(db, { force })

    for (const r of results.filter(x => !x.skipped)) console.log(`[Invoice Automations Cron] "${r.automation}" ${r.status}: ${r.summary}`)

    const skipped = results.filter(r => r.skipped).length
    const emailsSent = results.reduce((s, r) => s + (r.run?.emailsSent || 0), 0)

    return {
      success: true,
      message: `Invoice automations processed: ${processed} ran, ${skipped} skipped, ${emailsSent} emails sent.`,
      // Anyone can call this address, so only a forced run (signed in) gets the details
      ...(force
        ? { results: results.map(r => ({ automation: r.automation, skipped: r.skipped, reason: r.reason, status: r.status, summary: r.summary })) }
        : {}),
    }
  }
  catch (error: any) {
    console.error('[Invoice Automations Cron] Fatal error:', error)
    throw createError({ statusCode: 500, statusMessage: 'Invoice automations failed' })
  }
})
