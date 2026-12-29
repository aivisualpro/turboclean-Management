import { timingSafeEqual } from 'node:crypto'
import { getCrmDb, str } from '../../../../utils/crm'
import { internalToken, keepAlive, runBatchItem } from '../../../../utils/scanner-batch'
import { reserveCrawl } from '../../../../utils/scanner-session'

/**
 * POST /api/scanner/batches/:id/run-item { dealershipId } — INTERNAL (signed by advanceBatch).
 * Answers at once and keeps scanning in this invocation (waitUntil) with its own browser and time budget.
 * 409 = this server instance has no room for another crawl right now; the batch tries again shortly.
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const got = Buffer.from(String(getHeader(event, 'x-zrz-internal') || ''))
  const want = Buffer.from(internalToken(id))
  if (got.length !== want.length || !timingSafeEqual(got, want)) throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  const body = (await readBody(event)) || {}
  const db = await getCrmDb()
  const dealershipId = str(body.dealershipId, 40)
  const release = reserveCrawl(`${id}:${dealershipId}`)
  if (!release) throw createError({ statusCode: 409, statusMessage: 'This server is busy with another crawl' })
  keepAlive(runBatchItem(db, id, dealershipId, release).catch(() => {}), event)
  setResponseStatus(event, 202)
  return { started: true }
})
