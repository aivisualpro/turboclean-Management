import process from 'node:process'
import { MongoClient, ServerApiVersion } from 'mongodb'

// Setup global caching for MongoDB client
// Prevents connection exhaustion in both dev (HMR) and production (serverless warm starts)
declare global {
  // eslint-disable-next-line vars-on-top
  var _mongoClientPromise: Promise<MongoClient> | undefined
}

// Dedicated M10 cluster (AWS us-east-1, same region as Vercel's default iad1).
// The connection string lives ONLY in the environment (MONGODB_URI) — never in the code.
const uri = process.env.MONGODB_URI || ''

const options = {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
  // Serverless-friendly timeouts
  serverSelectionTimeoutMS: 10000,
  connectTimeoutMS: 10000,
  // Dedicated cluster: identify the app in Atlas metrics/profiler, retry transient
  // failover blips (e.g. Atlas maintenance on M10), compress traffic on the wire.
  appName: 'zrz-turboclean',
  retryWrites: true,
  retryReads: true,
  compressors: ['zlib' as const],
  // Close idle sockets so frozen serverless instances don't hold connections open
  maxIdleTimeMS: 60000,
}

function getClientPromise(): Promise<MongoClient> {
  // Use global cache in ALL environments to reuse connections
  // across Vercel warm invocations and dev HMR reloads
  if (!globalThis._mongoClientPromise) {
    if (!uri) throw new Error('MONGODB_URI is not set — add it to .env (local) and to Vercel → Settings → Environment Variables')
    const client = new MongoClient(uri, options)
    globalThis._mongoClientPromise = client.connect().catch((err) => {
      // Reset the cache so the next request retries
      globalThis._mongoClientPromise = undefined
      throw err
    })
  }
  return globalThis._mongoClientPromise
}

let _indexesEnsured = false

export async function connectToDatabase() {
  const resolvedClient = await getClientPromise()
  const db = resolvedClient.db('turboClean')

  // Ensure indexes once per process startup (idempotent, no-ops if already exist)
  if (!_indexesEnsured) {
    _indexesEnsured = true
    try {
      const invoices = db.collection('turboCleanInvoices')
      await Promise.all([
        invoices.createIndex({ dealerId: 1, date: -1 }),
        invoices.createIndex({ status: 1, type: 1 }),
        invoices.createIndex({ date: -1 }),
        invoices.createIndex({ dealerName: 1 }),
        invoices.createIndex({ number: 1 }),
      ])
    } catch (e) {
      console.warn('[MongoDB] Index creation skipped:', e)
    }

    // Unique emails for app users (case-insensitive, ignores blank/missing emails).
    // This is the DB-level backstop; the API handlers also check and return a 409.
    try {
      await db.collection('turboCleanAppUsers').createIndex(
        { email: 1 },
        {
          name: 'uniq_email_ci',
          unique: true,
          collation: { locale: 'en', strength: 2 },
          partialFilterExpression: { email: { $gt: '' } },
        },
      )
    } catch (e: any) {
      console.warn('[MongoDB] Could not create unique email index — most likely the App Users collection already contains duplicate emails. Clean them up and restart. Details:', e?.message)
    }

    // Indexes for invoice automations + their run history (run docs expire after 90 days)
    try {
      const runs = db.collection('turboCleanAutomationRuns')
      await Promise.all([
        db.collection('turboCleanInvoiceAutomations').createIndex({ enabled: 1 }),
        runs.createIndex({ automationId: 1, startedAt: -1 }),
        runs.createIndex({ startedAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 }),
        db.collection('turboCleanInvoices').createIndex({ type: 1, status: 1, date: -1 }),
        db.collection('turboCleanWorkOrders').createIndex({ isInvoiced: 1, dealer: 1 }),
      ])
      // At most ONE open (not yet weekly-billed) Draft daily invoice per dealer
      // per date — the merge target for late work orders. Must mirror the merge
      // lookup in invoice-generation.ts exactly (incl. isWeeklyBilled), or
      // rolled-up drafts would wedge supplemental inserts with E11000.
      await db.collection('turboCleanInvoices').createIndex(
        { type: 1, dealerId: 1, date: 1 },
        {
          name: 'uniq_open_daily_draft',
          unique: true,
          partialFilterExpression: {
            type: { $eq: 'Daily' },
            status: { $eq: 'Draft' },
            isWeeklyBilled: { $eq: false },
          },
        },
      ).catch((e: any) => console.warn('[MongoDB] uniq_open_daily_draft index skipped (existing duplicate Draft dailies?):', e?.message))
    } catch (e: any) {
      console.warn('[MongoDB] Automation index creation skipped:', e?.message)
    }

    // Indexes for the AppSheet sync outbox (see server/utils/appsheet-sync.ts).
    // Done entries auto-expire after 7 days; superseded/dead after 30 days.
    try {
      const outbox = db.collection('turboCleanSyncOutbox')
      await Promise.all([
        outbox.createIndex({ status: 1, nextAttemptAt: 1 }),
        outbox.createIndex({ table: 1, rowKey: 1, createdAt: -1 }),
        outbox.createIndex({ doneAt: 1 }, { expireAfterSeconds: 7 * 24 * 3600 }),
        outbox.createIndex(
          { createdAt: 1 },
          {
            name: 'ttl_finished_entries',
            expireAfterSeconds: 30 * 24 * 3600,
            partialFilterExpression: { status: { $eq: 'dead' } },
          },
        ),
        outbox.createIndex(
          { supersededAt: 1 },
          { expireAfterSeconds: 24 * 3600 },
        ),
      ])
    } catch (e: any) {
      console.warn('[MongoDB] Sync outbox index creation skipped:', e?.message)
    }
  }

  return { db, client: resolvedClient }
}

/**
 * MongoDB errors that are temporary: the cluster is switching its primary (Atlas maintenance,
 * auto-scaling, an election), a connection dropped, or no server could be picked in time.
 * Retrying the same write a few seconds later normally succeeds.
 *
 * Seen in production 2026-12-09 and 2026-12-14: AppSheet webhook inserts failed with
 * "not primary and secondaryOk=false" for over an hour and 43 work orders were lost.
 */
const TRANSIENT_MONGO_CODES = new Set([
  6, // HostUnreachable
  7, // HostNotFound
  89, // NetworkTimeout
  91, // ShutdownInProgress
  189, // PrimarySteppedDown
  262, // ExceededTimeLimit
  9001, // SocketException
  10107, // NotWritablePrimary
  11600, // InterruptedAtShutdown
  11602, // InterruptedDueToReplStateChange
  13435, // NotPrimaryNoSecondaryOk
  13436, // NotPrimaryOrSecondary
])

export function isTransientMongoError(e: any): boolean {
  if (!e) return false
  if (typeof e.hasErrorLabel === 'function' && (e.hasErrorLabel('RetryableWriteError') || e.hasErrorLabel('TransientTransactionError'))) return true
  if (TRANSIENT_MONGO_CODES.has(Number(e.code))) return true
  const name = String(e.name || '')
  if (/MongoNetwork|MongoServerSelection|MongoNotConnected|PoolCleared|MongoTopologyClosed/.test(name)) return true
  return /not primary|not master|node is recovering|primary stepped down|connection .* closed|server selection timed out/i.test(String(e.message || ''))
}

/**
 * Forget the cached client so the next connectToDatabase() opens a fresh one that re-discovers the
 * cluster (a long-lived serverless instance can keep a stale view of which node is primary).
 * The old client is closed a minute later, so requests still using it can finish.
 */
export function dropCachedMongoClient() {
  const old = globalThis._mongoClientPromise
  if (!old) return
  globalThis._mongoClientPromise = undefined
  setTimeout(() => { old.then(c => c.close()).catch(() => {}) }, 60_000).unref?.()
}
