/**
 * Decides when a monthly invoice automation is owed, and runs the owed ones.
 *
 * Called every few minutes by the Vercel cron (nuxt.config.ts → /api/cron/process-monthly).
 * Safe to call as often as you like:
 *  - each automation sends at most once per scheduled month (lastRunKey);
 *  - a lock on the record stops two overlapping runs from emailing a dealer twice;
 *  - a run missed because of an outage is caught up for a few days, billed for the month it was
 *    scheduled in;
 *  - nothing scheduled before `autoSendFrom` is ever sent. It is set the first time the cron sees an
 *    automation, and again when its schedule changes or it is switched back on, so old invoices
 *    never go out by surprise.
 */
import type { Db } from 'mongodb'
import { getScheduledDay, nowInTimezone, runMonthlyAutomation } from './monthly-automation'

const COLLECTION = 'turboCleanMonthlyAutomations'
const CATCH_UP_DAYS = 3
const MAX_ATTEMPTS = 3
const RETRY_AFTER_MS = 30 * 60_000
// Longer than Vercel's 800 s function limit, so a live run can never lose its lock
const LOCK_MS = 15 * 60_000

const pad = (n: number) => String(n).padStart(2, '0')

export interface OwedMonthlyRun { year: number, month: number, key: string, date: string }

/** The latest scheduled send that has come due and may still go out, or null */
export function owedMonthlyRun(automation: any, at = new Date()): OwedMonthlyRun | null {
  if (!automation.autoSendFrom) return null
  const tz = automation.timezone || 'America/New_York'
  const civil = (d: Date) => {
    const c = nowInTimezone(tz, d)
    return `${c.year}-${pad(c.month)}-${pad(c.day)}T${pad(c.hour)}:${pad(c.minute)}`
  }
  const now = nowInTimezone(tz, at)
  const nowStr = civil(at)
  const [h, m] = String(automation.time || '09:00').split(':').map(Number)
  const time = `${pad(h || 0)}:${pad(m || 0)}`

  // This month's send, or last month's when it was due in the final days and got missed
  for (const back of [0, 1]) {
    const first = new Date(Date.UTC(now.year, now.month - 1 - back, 1))
    const year = first.getUTCFullYear()
    const month = first.getUTCMonth() + 1
    const day = getScheduledDay(automation, year, month)
    const key = `${year}-${pad(month)}`
    const date = `${key}-${pad(day)}`
    if (`${date}T${time}` > nowStr) continue

    const daysLate = (Date.UTC(now.year, now.month - 1, now.day) - Date.UTC(year, month - 1, day)) / 86_400_000
    if (daysLate > CATCH_UP_DAYS) return null
    if (`${date}T${time}` < civil(new Date(automation.autoSendFrom))) return null
    if (automation.endDate && date > automation.endDate) return null
    if ((automation.lastRunKey || '') >= key) return null
    return { year, month, key, date }
  }
  return null
}

/** Takes the send lock. False when another run is already sending this automation. */
export async function lockMonthlyAutomation(db: Db, automation: any, extra: Record<string, any> = {}): Promise<boolean> {
  const now = new Date()
  const res = await db.collection(COLLECTION).updateOne(
    {
      _id: automation._id,
      ...extra,
      $or: [{ sendLockUntil: { $exists: false } }, { sendLockUntil: { $lte: now.toISOString() } }],
    },
    { $set: { sendLockUntil: new Date(now.getTime() + LOCK_MS).toISOString() } },
  )
  return res.modifiedCount === 1
}

export async function unlockMonthlyAutomation(db: Db, automation: any) {
  await db.collection(COLLECTION).updateOne({ _id: automation._id }, { $unset: { sendLockUntil: '' } })
}

export async function processDueMonthlyAutomations(db: Db, opts: { force?: boolean } = {}) {
  const col = db.collection(COLLECTION)
  const automations = await col.find({ enabled: true }).toArray()
  const results: any[] = []

  for (const automation of automations) {
    const label = automation.name || automation._id.toString()
    const skip = (reason: string) => results.push({ automation: label, skipped: true, reason })

    // One broken record (e.g. an invalid timezone) must not stop the others
    try {
      const nowIso = new Date().toISOString()

      if (!opts.force && !automation.autoSendFrom) {
        await col.updateOne({ _id: automation._id, autoSendFrom: { $exists: false } }, { $set: { autoSendFrom: nowIso } })
        skip('Now being watched. It sends from its next scheduled date.')
        continue
      }

      const owed = opts.force ? null : owedMonthlyRun(automation)

      if (!owed) {
        const c = nowInTimezone(automation.timezone || 'America/New_York')
        if (automation.endDate && automation.endDate < `${c.year}-${pad(c.month)}-${pad(c.day)}`) {
          await col.updateOne(
            { _id: automation._id },
            { $set: { enabled: false, disabledReason: `End date ${automation.endDate} reached`, updatedAt: nowIso } },
          )
          skip(`End date ${automation.endDate} reached, automation disabled.`)
          continue
        }
        if (!opts.force) {
          skip('Not due.')
          continue
        }
      }

      const previous = owed && automation.autoAttempt?.key === owed.key ? automation.autoAttempt : null
      if (previous && previous.at > new Date(Date.now() - RETRY_AFTER_MS).toISOString()) {
        skip(`Attempt ${previous.count} failed. It tries again within 30 minutes.`)
        continue
      }

      // Only lock the record we just read: if another run finished it, or it was edited, leave it for the next tick
      const unchanged = { enabled: true, updatedAt: automation.updatedAt ?? null, lastRunAt: automation.lastRunAt ?? null }
      if (!(await lockMonthlyAutomation(db, automation, unchanged))) {
        skip('Already being sent, or just changed.')
        continue
      }

      try {
        let result: any
        try {
          result = await runMonthlyAutomation(db, automation, owed ? { scheduled: owed } : { force: true })
        }
        catch (err: any) {
          result = { success: false, error: err?.message || String(err) }
        }

        if (owed) {
          const complete = result.success && !result.emailsFailed
          const count = (previous?.count || 0) + 1
          const done = complete || count >= MAX_ATTEMPTS
          await col.updateOne({ _id: automation._id }, {
            $set: {
              autoAttempt: { key: owed.key, count, at: new Date().toISOString(), error: complete ? '' : (result.error || result.errors?.[0]?.error || 'Email failed') },
              ...(done ? { lastRunKey: owed.key } : {}),
              ...(result.success ? {} : { lastRunStatus: 'Failed', lastRunAt: new Date().toISOString() }),
            },
          })
          if (!complete) console.error(`[Monthly Cron] "${label}" ${owed.key} attempt ${count}/${MAX_ATTEMPTS} failed:`, result.error || JSON.stringify(result.errors))
          else console.log(`[Monthly Cron] "${label}" ${owed.key} sent as ${result.invoiceNumber}`)
        }
        results.push({ automation: label, ...result })
      }
      finally {
        await unlockMonthlyAutomation(db, automation)
      }
    }
    catch (err: any) {
      console.error(`[Monthly Cron] Automation "${label}" failed:`, err)
      results.push({ automation: label, success: false, error: err?.message })
    }
  }

  return results
}
