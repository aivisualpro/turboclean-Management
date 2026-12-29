/**
 * Inventory Scanner — the scan engine (stateless; built for serverless hosting such as Vercel).
 *
 * Every request stands on its own and starts its own headless Chromium, so nothing lives in
 * server memory between requests:
 *  - preview  → opens the dealer site at desktop size (1440×900), returns a full-page screenshot,
 *               the page title, inventory shortcuts and how many vehicle cards it can see.
 *  - run      → one long streaming request (Server-Sent Events): scroll to load every card → collect
 *               → next page / load more → repeat → download every main photo → analyse → verdicts.
 *               Progress and low-res live frames stream to the browser while it works.
 *  - the scan itself is written to MongoDB (turboCleanScannerScans) as it goes, so results survive
 *    a dropped connection and the review / save steps are plain requests against the stored scan.
 *
 * No images are stored anywhere: photos are downloaded only to measure them, then discarded. The
 * review screen shows the dealer's own image URLs.
 *
 * Time budget: Vercel Pro allows up to 800 s per request. Collection stops at ~55% of the budget and
 * photo checks at ~88%, so there is always time left to classify and save what was found.
 */
import { statfs } from 'node:fs/promises'
import { freemem, tmpdir } from 'node:os'
import process from 'node:process'
import type { Db } from 'mongodb'
import type { SessionActor } from './crm'
import { CRM_COLLECTIONS, str } from './crm'
import { BrowserGoneError, instanceMemory, isBrowserGone, isServerless, openBrowser, SCANNER_VIEWPORT, scannerProxy } from './scanner-cdp'
import type { BrowserHandle, CdpConnection } from './scanner-cdp'
import { ANALYZE_FN_JS, EXTRACT_JS, FIND_NEXT_JS, HOTSPOTS_JS, NAV_LINKS_JS, SCANNER_BOOTSTRAP_JS, SCROLL_STEP_JS, extractWith } from './scanner-page'
import type { CardLayout } from './scanner-page'
import { forgetLayout, learnLayout, readingProblem, savedLayout, unreliableResult } from './scanner-layout'
import { buildBackdrops, classify, countable, downloadImage, FINAL_VERDICTS, finalVerdict, isAd, listRules, RULES_COLLECTION, sharpnessScore, summarize, VERDICT_LABEL } from './scanner-images'
import type { ImageCluster, ImageInfo, PhotoVerdict, ScanVehicle } from './scanner-images'
import { checkScanPage, healthFromScope, inList, landing, matchScanPage, scopeKey, scopeOf, scopePath } from './scanner-scope'
import type { ScopeEntry } from './scanner-scope'
import { createVehicleIndex, foldTwinVehicles } from './scanner-identity'

export const SCANS_COLLECTION = 'turboCleanScannerScans'
export const ENGINE_VERSION = '2.0'
const MAX_PAGES = 60
const MAX_VEHICLES = 2500
/** A running scan that has not written a heartbeat for this long was cut off (deploy, timeout, crash). */
const STALE_MS = 120_000

/** Seconds one scan may take: Vercel Pro max is 800 s (maxDuration in nuxt.config.ts). */
function budgetMs() {
  const s = Number(process.env.SCANNER_MAX_SECONDS) || (isServerless() ? 780 : 1500)
  return Math.max(60, s) * 1000
}

export type ScanPhase = 'collecting' | 'analyzing' | 'done' | 'stopped' | 'error'
export interface ScanProgress { phase: ScanPhase, page: number, vehicles: number, advertised: number | null, analyzed: number, toAnalyze: number, message: string, startedAt: string, finishedAt: string | null, pagesVisited: string[]
  /** Set when the finished reading cannot be right (cards without titles / photos) — shown for review, never saved by itself. */
  unreliable?: string | null
  /** Checkpoints — a resumed scan skips finished inventory pages and re-opens the exact result page it was on. */
  doneUrls?: string[], resumeAt?: { url: string, href: string, page: number, clicks?: number } | null, memMb?: number, restarts?: number
  /** What each inventory list says it has ("42 vehicles") — coverage = collected vs these. */
  advertisedByUrl?: Record<string, number>
  /** Result pages the dealer's site refused (bot protection) — retried later from this exact page. */
  blocked?: { url: string, href: string, page: number, at: string }[]
  /** Lists whose "next page" never moved although the site lists more vehicles. */
  stuck?: { url: string, page: number }[]
  /** The AI photo check of this crawl: who looked, how many photos — or why it did not run. */
  photoCheck?: { provider: string | null, checked: number, cached: number, failed: number, off: string } | null
  /** The crawl plan: every saved scan page this crawl covers and what happened to it. Nothing outside it is read. */
  scope?: ScopeEntry[] }
export type ScanStatus = 'running' | 'done' | 'stopped' | 'failed' | 'saved' | 'interrupted'

const g = globalThis as any
const live: Set<BrowserHandle> = g.__zrzScannerBrowsers ||= new Set()

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

// ───────────────────────── URL safety ─────────────────────────
export function safeUrl(raw: string) {
  let u: URL
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`) }
  catch { throw createError({ statusCode: 400, statusMessage: 'That is not a valid web address' }) }
  if (!/^https?:$/.test(u.protocol)) throw createError({ statusCode: 400, statusMessage: 'Only http(s) websites can be scanned' })
  const h = u.hostname.toLowerCase()
  if (process.env.SCANNER_ALLOW_PRIVATE === '1') return u.href
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(h) || h === '[::1]' || h === '::1')
    throw createError({ statusCode: 400, statusMessage: 'Private network addresses cannot be scanned' })
  return u.href
}

export async function loadDealership(db: Db, dealershipId: string) {
  const { ObjectId } = await import('mongodb')
  if (!ObjectId.isValid(dealershipId)) throw createError({ statusCode: 400, statusMessage: 'Invalid dealership' })
  const d = await db.collection(CRM_COLLECTIONS.dealerships).findOne({ _id: new ObjectId(dealershipId) })
  if (!d) throw createError({ statusCode: 404, statusMessage: 'Dealership not found' })
  return d
}

// ───────────────────────── Browser tab ─────────────────────────
export interface Tab { browser: BrowserHandle, conn: CdpConnection, sid: string, targetId: string, loading: boolean, url: string, status: number | null, mainFrameId: string
  /** This tab has a browser to itself (crawls): closing the tab closes that browser. */
  own?: boolean, gone?: boolean }

/**
 * One warm browser per server instance, shared by PREVIEWS and page detection (each gets its own tab).
 * Crawls never use it — each crawl has a browser to itself (`openTab({ own: true })`), because in a shared
 * one a crash on one dealer's site killed the other dealers' crawls too.
 * Starting Chromium costs 2–4 s and every fresh start looks like a new bot to the dealer's site —
 * reusing it makes clicking around the snapshot fast and far less likely to trip "too many requests".
 * The browser closes after a short idle time.
 */
const WARM_IDLE_MS = 90_000
const MAX_TABS = 3
const pool: { browser: BrowserHandle | null, tabs: number, idleTimer: ReturnType<typeof setTimeout> | null, opening: Promise<BrowserHandle> | null } = g.__zrzScannerPool ||= { browser: null, tabs: 0, idleTimer: null, opening: null }

async function warmBrowser(): Promise<BrowserHandle> {
  if (pool.browser && !pool.browser.conn.closed) return pool.browser
  if (pool.opening) return pool.opening
  pool.opening = (async () => {
    const b = await openBrowser()
    live.add(b)
    b.conn.once('disconnected', () => { live.delete(b); if (pool.browser === b) { pool.browser = null; pool.tabs = 0 } })
    b.conn.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {})
    pool.browser = b
    pool.tabs = 0
    return b
  })()
  try { return await pool.opening }
  finally { pool.opening = null }
}
function scheduleIdleClose() {
  if (pool.idleTimer) clearTimeout(pool.idleTimer)
  pool.idleTimer = setTimeout(async () => {
    if (pool.tabs > 0 || !pool.browser) return
    const b = pool.browser
    pool.browser = null
    live.delete(b)
    await b.close().catch(() => {})
  }, WARM_IDLE_MS)
}

const BLOCKED_URLS = [
  '*.mp4*', '*.webm*', '*.m3u8*', '*.mov*', '*.woff*', '*.ttf*', '*.otf*', '*.eot*',
  '*googletagmanager.com*', '*google-analytics.com*', '*doubleclick.net*', '*googleadservices.com*', '*googlesyndication.com*',
  '*facebook.net*', '*connect.facebook*', '*hotjar.com*', '*clarity.ms*', '*bing.com/bat*', '*tiktok*', '*snapchat*', '*pinterest*', '*linkedin*', '*twitter*',
  '*youtube.com*', '*vimeo.com*', '*fullstory*', '*segment.io*', '*segment.com*', '*newrelic*', '*nr-data*', '*quantserve*', '*adroll*', '*criteo*', '*taboola*', '*outbrain*',
  '*carnow.com*', '*gubagoo*', '*contactatonce*', '*activengage*', '*podium.com*', '*livechat*', '*drift.com*', '*intercom*', '*zopim*', '*tawk.to*', '*olark*',
  '*trueCar*', '*cdk-ga*', '*dealerfire*/tracking*', '*cdn.cookielaw*', '*onetrust*', '*recaptcha*', '*gstatic.com/recaptcha*', '*maps.googleapis.com*', '*maps.gstatic.com*',
]

export async function openTab(opts: { own?: boolean, isolatePages?: boolean } = {}): Promise<Tab> {
  if (opts.own) {
    const browser = await openBrowser({ isolatePages: opts.isolatePages })
    live.add(browser)
    browser.conn.once('disconnected', () => live.delete(browser))
    browser.conn.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {})
    // (the same object: the browser's events update this very tab)
    try { return Object.assign(await setUpTab(browser), { own: true }) }
    catch (e) { live.delete(browser); await browser.close().catch(() => {}); throw e }
  }
  if (pool.tabs >= MAX_TABS) throw createError({ statusCode: 429, statusMessage: 'The scanner is busy', message: 'The scanner is busy with other pages — wait a moment and try again' })
  const browser = await warmBrowser()
  pool.tabs++
  if (pool.idleTimer) { clearTimeout(pool.idleTimer); pool.idleTimer = null }
  try { return await setUpTab(browser) }
  catch (e) {
    if (pool.browser === browser) pool.tabs = Math.max(0, pool.tabs - 1)
    scheduleIdleClose()
    throw e
  }
}

async function setUpTab(browser: BrowserHandle): Promise<Tab> {
  let targetId = ''
  try {
    const { conn } = browser
    ;({ targetId } = await conn.send('Target.createTarget', { url: 'about:blank' }))
    const { sessionId: sid } = await conn.send('Target.attachToTarget', { targetId, flatten: true })
    const t: Tab = { browser, conn, sid, targetId, loading: false, url: '', status: null, mainFrameId: '' }
    const version = await conn.send('Browser.getVersion')
    const ua = String(version.userAgent || '').replace(/HeadlessChrome/g, 'Chrome')
    // Client hints must tell the same story as the user agent (Windows desktop Chrome) — bot managers
    // (Akamai, Cloudflare) block visitors whose Sec-CH-UA-Platform says "Linux" but whose UA says Windows.
    const full = ua.match(/Chrome\/([\d.]+)/)?.[1] || '130.0.0.0'
    const major = full.split('.')[0]!
    const brands = [{ brand: 'Chromium', version: major }, { brand: 'Google Chrome', version: major }, { brand: 'Not?A_Brand', version: '99' }]
    const userAgentMetadata = { brands, fullVersionList: brands.map(b => ({ brand: b.brand, version: b.brand === 'Not?A_Brand' ? '99.0.0.0' : full })), fullVersion: full, platform: 'Windows', platformVersion: '15.0.0', architecture: 'x86', model: '', mobile: false, bitness: '64', wow64: false }
    await Promise.all([
      conn.send('Page.enable', {}, sid),
      conn.send('Runtime.enable', {}, sid),
      conn.send('Network.enable', {}, sid),
      // Present as a normal desktop Chrome on Windows — the most common dealer-site visitor.
      conn.send('Network.setUserAgentOverride', { userAgent: ua.replace(/\(X11; Linux x86_64\)/, '(Windows NT 10.0; Win64; x64)'), acceptLanguage: 'en-US,en;q=0.9', platform: 'Win32', userAgentMetadata }, sid),
      conn.send('Emulation.setDeviceMetricsOverride', { width: SCANNER_VIEWPORT.width, height: SCANNER_VIEWPORT.height, deviceScaleFactor: 1, mobile: false }, sid),
      conn.send('Page.addScriptToEvaluateOnNewDocument', { source: SCANNER_BOOTSTRAP_JS }, sid),
      // Skip what a crawler never needs (videos, fonts, chat widgets, trackers, ads): dealer sites load
      // 5–15 MB of it per page, and it is what runs a cloud browser out of memory mid-crawl.
      conn.send('Network.setBlockedURLs', { urls: BLOCKED_URLS }, sid).catch(() => {}),
      conn.send('Network.setCacheDisabled', { cacheDisabled: false }, sid).catch(() => {}),
    ])
    // SCANNER_PROXY with a user name / password: answer the proxy's login for every request of this tab.
    if (browser.proxyAuth) {
      const auth = browser.proxyAuth
      conn.on(`${sid}:Fetch.requestPaused`, (p: any) => { conn.send('Fetch.continueRequest', { requestId: p.requestId }, sid).catch(() => {}) })
      conn.on(`${sid}:Fetch.authRequired`, (p: any) => {
        const own = p.authChallenge?.source === 'Proxy'
        conn.send('Fetch.continueWithAuth', { requestId: p.requestId, authChallengeResponse: own ? { response: 'ProvideCredentials', username: auth.username, password: auth.password } : { response: 'CancelAuth' } }, sid).catch(() => {})
      })
      await conn.send('Fetch.enable', { handleAuthRequests: true, patterns: [{ urlPattern: '*', requestStage: 'Request' }] }, sid)
    }
    const tree = await conn.send('Page.getFrameTree', {}, sid).catch(() => null)
    t.mainFrameId = tree?.frameTree?.frame?.id || ''
    conn.on(`${sid}:Page.frameStartedLoading`, (p: any) => { if (!t.mainFrameId || p.frameId === t.mainFrameId) { t.loading = true; t.status = null } })
    conn.on(`${sid}:Page.loadEventFired`, () => { t.loading = false })
    conn.on(`${sid}:Page.frameNavigated`, (p: any) => { if (!p.frame?.parentId) { t.url = p.frame.url; t.mainFrameId = p.frame.id } })
    // Same-page navigations (history.pushState) start "loading" but never fire a load event.
    conn.on(`${sid}:Page.navigatedWithinDocument`, (p: any) => { t.url = p.url })
    conn.on(`${sid}:Page.frameStoppedLoading`, (p: any) => { if (!t.mainFrameId || p.frameId === t.mainFrameId) t.loading = false })
    conn.on(`${sid}:Network.responseReceived`, (p: any) => { if (p.type === 'Document' && (!p.frameId || p.frameId === t.mainFrameId)) t.status = Number(p.response?.status) || null })
    conn.on(`${sid}:Page.javascriptDialogOpening`, () => { conn.send('Page.handleJavaScriptDialog', { accept: true }, sid).catch(() => {}) })
    return t
  }
  catch (e) {
    if (targetId) browser.conn.send('Target.closeTarget', { targetId }).catch(() => {})
    throw e
  }
}

export async function closeTab(t: Tab) {
  if (t.gone) return
  t.gone = true
  if (t.own) { live.delete(t.browser); await t.browser.close().catch(() => {}); return }
  // Only tabs of the browser that is open now count (a tab of a crashed browser was forgotten with it —
  // counting it again closed the new browser while another tab was still using it).
  if (pool.browser === t.browser) pool.tabs = Math.max(0, pool.tabs - 1)
  await t.conn.send('Target.closeTarget', { targetId: t.targetId }, undefined, 5000).catch(() => {})
  scheduleIdleClose()
}

export async function evaluate<T = any>(t: Tab, expression: string, timeoutMs = 30_000): Promise<T> {
  const r = await t.conn.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }, t.sid, timeoutMs)
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] || r.exceptionDetails.text || 'Script error')
  return r.result?.value as T
}

/** A browser that stopped answering is as good as crashed: end it, so the crawl restarts instead of blaming the dealer's site. */
async function assertResponsive(t: Tab) {
  if (!t.conn.isDead(t.sid)) {
    try { await t.conn.send('Browser.getVersion', {}, undefined, 8_000); return }
    catch (e) { if (!isBrowserGone(e)) t.conn.dispose('it stopped answering') }
  }
  throw new BrowserGoneError(t.conn.goneReason(t.sid))
}

async function waitForSettle(t: Tab, ms = 15_000) {
  const start = Date.now()
  while (Date.now() - start < ms) { if (!t.loading) break; await sleep(250) }
  await sleep(900)
}

/** Sites that say "too many requests" (429) or "busy" (503) get a polite pause and up to two retries. */
const RATE_LIMIT_WAITS = [4000, 9000]
export async function goto(t: Tab, url: string, timeoutMs = 25_000, log?: (s: string) => void, referrer?: string) {
  for (let attempt = 0; ; attempt++) {
    t.loading = true
    t.status = null
    let r: any
    try { r = await t.conn.send('Page.navigate', referrer ? { url, referrer } : { url }, t.sid, timeoutMs) }
    catch (e: any) {
      // Some dealer sites take ages to answer (bot checks, slow CDNs). Give the page one more
      // stretch; if anything rendered we carry on, otherwise it's a clear "did not respond".
      if (!/timed out/i.test(String(e?.message))) throw e
      log?.(`${url.replace(/^https?:\/\//, '')} is slow to answer — waiting a little longer`)
      await waitForSettle(t, 20_000)
      const alive = await evaluate<boolean>(t, '!!document.body && document.body.innerText.trim().length > 0', 5_000).catch(() => false)
      if (!alive) await assertResponsive(t)
      if (!alive) throw createError({ statusCode: 504, statusMessage: 'The website did not respond', message: `${url.replace(/^https?:\/\//, '')} did not respond within ${Math.round((timeoutMs + 20_000) / 1000)} s. Try again later or check the address.` })
      return
    }
    if (r?.errorText) {
      if (process.env.SCANNER_PROXY && /PROXY|TUNNEL|TOO_MANY_RETRIES|SOCKS/i.test(r.errorText)) throw createError({ statusCode: 502, statusMessage: 'The proxy refused the connection', message: `SCANNER_PROXY did not work (${r.errorText}) — check the proxy address, user name and password in Vercel, and that the plan has traffic left.` })
      throw createError({ statusCode: 502, statusMessage: 'Could not open the site', message: `Could not open ${url.replace(/^https?:\/\//, '')} (${r.errorText})` })
    }
    await waitForSettle(t, timeoutMs)
    if (t.conn.isDead(t.sid)) throw new BrowserGoneError(t.conn.goneReason(t.sid))
    // Akamai / Cloudflare "Access Denied": the site's bot protection refused this visitor.
    if (t.status === 403) {
      const title = await evaluate<string>(t, 'document.title', 5_000).catch(() => '')
      // Cloudflare's "Just a moment…" is a visitor check, not a refusal: it usually lets the browser
      // through by itself after a few seconds (the page reloads on its own). Give it that time.
      if (/just a moment|checking your browser|verifying you are human|one more step/i.test(title)) {
        log?.('The site is checking the visitor ("Just a moment…") — waiting for it to finish')
        for (let i = 0; i < 8; i++) {
          await sleep(1_200)
          if (t.loading) await waitForSettle(t, 10_000)
          if (!(await isBlockedPage(t))) { log?.('The visitor check passed'); return }
        }
      }
      const where = process.env.SCANNER_PROXY ? 'even through SCANNER_PROXY — try another proxy location / a residential proxy, or try again later'
        : isServerless() ? 'from our cloud server — many dealer sites block cloud (data-centre) addresses. Set SCANNER_PROXY to a US residential proxy in Vercel so the crawler visits like a normal US home visitor'
          : 'from this computer — dealer websites usually block traffic from outside the US. Run it from zrzops.com, or set SCANNER_PROXY to a US residential proxy'
      throw createError({ statusCode: 403, statusMessage: 'The website blocked this visit', message: `${url.replace(/^https?:\/\//, '')} answered "Access Denied" (HTTP 403${title ? `, "${title}"` : ''}) ${where}.` })
    }
    const limited = t.status === 429 || t.status === 503 || t.status === 509
    if (!limited || attempt >= RATE_LIMIT_WAITS.length) {
      if (limited) throw createError({ statusCode: 503, statusMessage: 'The website is rate-limiting us', message: `The dealer's website answered "too many requests" (HTTP ${t.status}) three times. Wait a minute, then try again.` })
      return
    }
    const wait = RATE_LIMIT_WAITS[attempt]!
    log?.(`The website answered HTTP ${t.status} (too many requests) — waiting ${Math.round(wait / 1000)} s and trying again`)
    await sleep(wait)
  }
}

/** A real (trusted) mouse click on the element marked [data-zrz-next] — what a visitor's click looks like. */
async function trustedClick(t: Tab) {
  // Only when the point really lands on the link (no cookie bar / chat bubble / sticky footer on top of it).
  const box = await evaluate<{ x: number, y: number } | null>(t, `(() => { const el = document.querySelector('[data-zrz-next]'); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return null; const x = r.left + r.width / 2, y = r.top + r.height / 2; const hit = document.elementFromPoint(x, y); if (!hit || !(hit === el || el.contains(hit) || hit.contains(el))) return null; return { x: x, y: y } })()`, 5_000).catch(() => null)
  if (!box) return false
  await sleep(250 + Math.round(Math.random() * 450))
  await t.conn.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x - 30, y: box.y - 12 }, t.sid).catch(() => {})
  await sleep(80 + Math.round(Math.random() * 120))
  await t.conn.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y }, t.sid).catch(() => {})
  await t.conn.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 }, t.sid)
  await sleep(60 + Math.round(Math.random() * 80))
  await t.conn.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 }, t.sid)
  return true
}
/** Did the site answer with a bot-protection block ("Access Denied", HTTP 403, a challenge page)? */
async function isBlockedPage(t: Tab) {
  if (t.status === 403 || t.status === 401) return true
  const r = await evaluate<{ title: string, text: string }>(t, '({ title: document.title || "", text: (document.body ? document.body.innerText : "").slice(0, 400) })', 5_000).catch(() => null)
  if (!r) return false
  return /^access denied$|attention required|just a moment|request blocked|pardon our interruption|are you a robot|verify you are human/i.test(r.title.trim()) || (/access denied/i.test(r.text) && /reference #|you don.t have permission/i.test(r.text))
}
/** A fingerprint of what the result list shows (address + first vehicle links) — tells whether "next" really moved. */
const PAGE_SIG_JS = `(() => { var hs = []; var vs = document.querySelectorAll('[data-vin]'); for (var j = 0; j < vs.length && hs.length < 12; j++) { var v = vs[j].getAttribute('data-vin'); if (v && hs.indexOf(v) < 0) hs.push(v) } var as = document.querySelectorAll('a[href]'); for (var i = 0; i < as.length && hs.length < 24; i++) { var h = as[i].href; if (/vin|vehicle|inventory\\/[^?#]*\\d|detail|vdp|stock|\\/(used|new|certified)[-/][^?#]*\\d{4}/i.test(h) && hs.indexOf(h) < 0 && !as[i].closest('nav, header, footer, [role="navigation"], [class*="menu"], [class*="navbar"], [id*="menu"]')) hs.push(h) } return location.href + '|' + hs.join('|') })()`
async function pageSig(t: Tab) { return evaluate<string>(t, PAGE_SIG_JS, 5_000).catch(() => '') }
/** After a click: wait (up to ~8 s) until the list really changed — single-page sites swap the cards without a page load. */
async function waitForChange(t: Tab, before: string) {
  for (let i = 0; i < 16; i++) {
    await sleep(500)
    if (t.loading) await waitForSettle(t, 3_000)
    const now = await pageSig(t)
    if (now && now !== before && now.split('|').slice(1).join('|') !== before.split('|').slice(1).join('|')) { await sleep(600); return true }
  }
  return false
}
/** Wait for a navigation the page itself started (link click / location change) to finish. */
async function settleAfterInPageNav(t: Tab, urlBefore: string) {
  for (let i = 0; i < 20 && t.url === urlBefore && !t.loading; i++) await sleep(150)
  await sleep(600)
  await waitForSettle(t, 25_000)
}

/**
 * Open the next result page the way a visitor would, and get past bot protection when it blocks us.
 * 1. a real click on the link (same-site referrer, trusted event) — or the page's own navigation
 * 2. blocked → pause, re-open the last good page (lets the site's bot check run), slow scroll, try again
 * 3. still blocked → fresh session (cookies cleared) on the list itself, then the result page
 * Returns false when the site keeps refusing — the caller keeps a checkpoint so a later retry continues here.
 */
/** Forget everything the site stored (cookies, cache, local/session storage) and open `url` as a first visit from Google. */
async function freshVisit(t: Tab, url: string, log: (s: string) => void) {
  try {
    const origin = new URL(url).origin
    await t.conn.send('Network.clearBrowserCookies', {}, t.sid).catch(() => {})
    await t.conn.send('Network.clearBrowserCache', {}, t.sid).catch(() => {})
    await t.conn.send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' }, t.sid).catch(() => {})
    await goto(t, 'about:blank', 10_000).catch(() => {})
    await sleep(2_000 + Math.round(Math.random() * 2_000))
    await goto(t, url, 25_000, log, 'https://www.google.com/')
    await sleep(1_500)
    return !(await isBlockedPage(t))
  } catch (e: any) { if (isBrowserGone(e)) throw e; return false }
}

/** The same page address? (the order of ?a=1&b=2, a trailing slash and #anchors do not matter) */
function sameAddress(a: string, b: string) {
  const norm = (u: string) => { try { const x = new URL(u); return `${x.origin}${x.pathname.replace(/\/+$/, '')}?${[...x.searchParams.entries()].map(([k, v]) => `${k}=${v}`).sort().join('&')}` } catch { return String(u || '').split('#')[0] } }
  return norm(a) === norm(b)
}
async function followNextLink(t: Tab, href: string, lastGood: string, log: (s: string) => void): Promise<boolean | 'same'> {
  const attempt = async (how: 'click' | 'assign'): Promise<boolean | 'same'> => {
    const before = await pageSig(t)
    const urlBefore = t.url
    const limited = () => t.status === 429 || t.status === 503 || t.status === 509
    /** "Too many requests" on the way to the next page: wait politely and load it again (goto does the waiting). */
    const reload = async (): Promise<boolean> => {
      try { await goto(t, href, 25_000, log, urlBefore) }
      catch (e: any) { if (isBrowserGone(e)) throw e; return false }
      return !(await isBlockedPage(t))
    }
    t.status = null
    const clicked = how === 'click' ? await trustedClick(t) : false
    if (!clicked) await evaluate(t, `location.assign(${JSON.stringify(href)})`, 5_000).catch(() => {})
    await settleAfterInPageNav(t, urlBefore)
    if (limited()) return reload()
    if (await isBlockedPage(t)) return false
    if (await waitForChange(t, before)) return true
    // The click did nothing (an overlay, a dead link) — open the address from the page itself.
    if (how === 'click') {
      t.status = null
      await evaluate(t, `location.assign(${JSON.stringify(href)})`, 5_000).catch(() => {})
      await settleAfterInPageNav(t, t.url)
      if (limited()) return reload()
      if (await isBlockedPage(t)) return false
      if (await waitForChange(t, before)) return true
    }
    // The address did change but the cards look the same so far: a slow list, or the site answered
    // "too many requests" to its own background call. Load the page properly once — what is on it
    // then decides (a page with nothing new ends the list), instead of giving up on the list here.
    const here = (await evaluate<string>(t, 'location.href', 5_000).catch(() => '')) || t.url
    if (sameAddress(here, href) && !sameAddress(urlBefore, href)) return reload()
    return 'same'
  }
  const first = await attempt('click')
  if (first === 'same') return 'same'
  if (first) return true
  // The first page of a list always loads on a fresh visit — so open the blocked page the same way:
  // as a brand-new visitor (no cookies, cache or site storage), arriving straight from a search.
  log('The dealer\'s site blocked that page (bot protection) — opening it as a fresh first visit')
  if (await freshVisit(t, href, log)) { log('Got through as a fresh visitor'); return true }
  log('Still blocked — pausing, then trying again like a returning visitor')
  await sleep(8_000 + Math.round(Math.random() * 4_000))
  try { await goto(t, lastGood, 25_000, log, new URL(lastGood).origin + '/') } catch {}
  await evaluate(t, SCROLL_STEP_JS).catch(() => {}); await sleep(1_500); await evaluate(t, SCROLL_STEP_JS).catch(() => {}); await sleep(3_000)
  if (!(await isBlockedPage(t)) && (await attempt('assign')) === true) { log('Got through on the second try'); return true }
  // Last try: forget the site's cookies and arrive on the list itself as a new visitor — never through the home page.
  log('Still blocked — opening the list again as a brand-new visitor')
  await sleep(5_000)
  try {
    if ((await freshVisit(t, lastGood, log)) && (await attempt('assign')) === true) { log('Got through with a fresh session'); return true }
  } catch (e: any) { if (isBrowserGone(e)) throw e }
  return false
}

/**
 * A scan page the site refused on the very first request: come back as a brand-new visitor (twice,
 * with a pause; once for a preview, where someone is waiting). Only this address is opened — the crawler does not wander to the home page.
 */
async function reopenRefused(t: Tab, url: string, log: (s: string) => void, tries = 2) {
  const pauseMs = 9_000
  log('The dealer\'s site refused this page (bot protection) — opening it as a fresh first visit')
  if (await freshVisit(t, url, log)) { log('Got through as a fresh visitor'); return true }
  if (tries < 2) return false
  log('Still refused — pausing, then one more fresh visit')
  await sleep(pauseMs + Math.round(Math.random() * 4_000))
  if (await freshVisit(t, url, log)) { log('Got through on the second try'); return true }
  return false
}

// ───────────────────────── Preview ─────────────────────────
/**
 * Open the page once and return a full-page screenshot (scrollable in the popup but not clickable),
 * the inventory shortcuts on it and how many vehicle cards are visible.
 */
export async function previewSite(db: Db, dealershipId: string, urlInput: string | undefined) {
  const d = await loadDealership(db, dealershipId)
  const raw = str(urlInput, 2000) || d.website
  if (!raw) throw createError({ statusCode: 400, statusMessage: 'This dealership has no website — add one first' })
  const url = safeUrl(raw)
  const t = await openTab()
  try {
    // Open it exactly the way a crawl does — arriving from the site itself, and when the site's
    // bot protection refuses the first request, again as a brand-new visitor. (A crawl got through
    // where the preview used to give up after one try, which made the crawler look broken.)
    try { await goto(t, url, 25_000, undefined, `${new URL(url).origin}/`) }
    catch (e: any) {
      if (e?.statusCode !== 403 || !(await reopenRefused(t, url, () => {}, 1))) throw e
    }
    // Nudge lazy-loaded images in the first few screens, then back to the top.
    for (let y = 0; y < 3600; y += 900) { await evaluate(t, `window.scrollTo(0, ${y})`).catch(() => {}); await sleep(220) }
    await evaluate(t, 'window.scrollTo(0, 0)').catch(() => {})
    await sleep(700)
    const [title, navLinks, cards, metrics] = await Promise.all([
      evaluate<string>(t, 'document.title').catch(() => ''),
      evaluate<any[]>(t, NAV_LINKS_JS).catch(() => []),
      evaluate<any>(t, extractWith(await savedLayout(db, url).catch(() => null)), 30_000).catch(() => null),
      t.conn.send('Page.getLayoutMetrics', {}, t.sid).catch(() => null),
    ])
    const fullH = Math.round(metrics?.cssContentSize?.height || metrics?.contentSize?.height || SCANNER_VIEWPORT.height)
    let height = Math.max(SCANNER_VIEWPORT.height, Math.min(fullH, 4000))
    let shot = await t.conn.send('Page.captureScreenshot', { format: 'jpeg', quality: 60, captureBeyondViewport: true, clip: { x: 0, y: 0, width: SCANNER_VIEWPORT.width, height, scale: 1 } }, t.sid, 30_000)
    // Stay well inside the 4.5 MB response limit of serverless hosting.
    if (shot.data.length > 3_000_000) {
      height = Math.min(height, 2700)
      shot = await t.conn.send('Page.captureScreenshot', { format: 'jpeg', quality: 45, captureBeyondViewport: true, clip: { x: 0, y: 0, width: SCANNER_VIEWPORT.width, height, scale: 1 } }, t.sid, 30_000)
    }
    const finalUrl = (await evaluate<string>(t, 'location.href').catch(() => '')) || t.url || url
    // Is the page on screen one of the saved scan pages? (Only those are crawled.)
    const { pages: savedPages } = scopeOf(d)
    const onScan = matchScanPage(finalUrl, savedPages) || matchScanPage(url, savedPages)
    const fit = checkScanPage(finalUrl)
    // Link positions → the snapshot becomes clickable; menu links → a Pages list.
    const hot = await evaluate<{ spots: any[], pages: any[] }>(t, HOTSPOTS_JS(height), 15_000).catch(() => ({ spots: [], pages: [] }))
    return {
      url: finalUrl,
      title: String(title || ''),
      screenshot: `data:image/jpeg;base64,${shot.data}`,
      width: SCANNER_VIEWPORT.width,
      height,
      pageHeight: fullH,
      httpStatus: t.status,
      navLinks: Array.isArray(navLinks) ? navLinks : [],
      hotspots: Array.isArray(hot?.spots) ? hot.spots : [],
      pages: Array.isArray(hot?.pages) ? hot.pages : [],
      detected: { cards: cards?.cards?.length || 0, advertised: cards?.total || null, strategy: cards?.strategy || null },
      scope: { isScanPage: !!onScan, scanPageUrl: onScan?.url || null, canSave: fit.ok, problem: fit.ok ? '' : fit.message, forwarded: landing(url, finalUrl) },
    }
  }
  finally { await closeTab(t) }
}

// ───────────────────────── Stored scans ─────────────────────────
export interface ScanDoc {
  _id?: any
  scannerVersion: string
  dealershipId: string
  dealershipName: string
  status: ScanStatus
  stopRequested: boolean
  startUrl: string
  /** Every inventory page to scan (each one is paginated on its own). */
  urls: string[]
  allPages: boolean
  /** Batch run: auto-save the audit when done and report back to the batch. */
  batchId: string | null
  autoSave: boolean
  progress: ScanProgress
  log: { at: string, text: string }[]
  vehicles: ScanVehicle[]
  images: ImageInfo[]
  clusters: ImageCluster[]
  countStockAsMissing: boolean
  auditId: string | null
  /** The audit a reviewed (re-labelled) result will correct when saved again. */
  revisesAuditId?: string | null
  error: string | null
  heartbeatAt: string
  /** Latest live-view frame (server-run batches; overwritten every few seconds). */
  frame?: { data: string, ts: number } | null
  createdAt: string
  createdBy: { id: string, name: string }
  savedAt?: string | null
  savedBy?: { id: string, name: string } | null
  /** Small copies of the photos the top flagged listings showed (image id → base64 JPEG) — evidence for emails. */
  evidenceThumbs?: Record<string, string>
}

const statusOf = (doc: ScanDoc): ScanStatus => doc.status === 'running' && Date.now() - new Date(doc.heartbeatAt).getTime() > STALE_MS ? 'interrupted' : doc.status

export function scanMeta(doc: ScanDoc) {
  return {
    id: String(doc._id), dealershipId: doc.dealershipId, status: statusOf(doc), startUrl: doc.startUrl, allPages: doc.allPages,
    progress: doc.progress, log: (doc.log || []).slice(-30), error: doc.error, auditId: doc.auditId, createdAt: doc.createdAt, createdBy: doc.createdBy,
    savedAt: doc.savedAt || null, vehicles: doc.vehicles?.length || 0,
  }
}

function backdropGroups(doc: ScanDoc) {
  const groups = new Map<string, { id: string, vehicles: number, models: Set<string>, url: string }>()
  for (const v of doc.vehicles) {
    if (!v.backdropId || isAd(v)) continue
    const g = groups.get(v.backdropId) || { id: v.backdropId, vehicles: 0, models: new Set<string>(), url: v.image?.url || '' }
    g.vehicles++; g.models.add(`${v.make} ${v.model}`.trim() || v.title)
    groups.set(v.backdropId, g)
  }
  return [...groups.values()].filter(g => g.vehicles >= 2).sort((a, b) => b.vehicles - a.vehicles).map(g => ({ id: g.id, vehicles: g.vehicles, models: g.models.size, url: g.url }))
}

export function resultsOf(doc: ScanDoc) {
  const summary = summarize(doc.vehicles, doc.clusters, { countStockAsMissing: doc.countStockAsMissing })
  const used = new Set(doc.vehicles.map(v => v.imageId).filter(Boolean) as string[])
  const images: Record<string, any> = {}
  for (const i of doc.images) {
    if (!used.has(i.id)) continue
    images[i.id] = { id: i.id, url: i.url, ok: i.ok, error: i.error || null, w: i.w || null, h: i.h || null, hash: i.hash || null, hash2: i.hash2 || null, text: i.text || '', ocr: !!i.ocr, sharp: sharpnessScore(i) }
  }
  const cmap = new Map(doc.clusters.map(c => [c.id, c]))
  return {
    scanId: String(doc._id), summary, countStockAsMissing: doc.countStockAsMissing, advertised: advertisedTotal(doc), pages: doc.progress.pagesVisited,
    // The reading cannot be right (see scanner-layout.ts): shown as a warning, saving is refused.
    unreliable: unreliableResult(doc.vehicles, summary),
    // Did the AI look at the photos of this crawl? (off = verdicts come from the built-in checks only)
    photoCheck: doc.progress.photoCheck || null,
    // Coverage: how much of what the site lists we could actually check (blocked pages are retried from their checkpoint).
    coverage: { checked: countable(doc.vehicles).length, advertised: advertisedTotal(doc), blocked: (doc.progress.blocked || []).map(b => ({ url: b.url, page: b.page })) },
    vehicles: doc.vehicles.map(v => ({ ...v, listUrl: listKey(v, doc), final: finalVerdict(v, cmap) })), clusters: doc.clusters, images,
    // Stock images placed on one shared background: each group with one example picture.
    backdrops: backdropGroups(doc),
    // Results per crawl page (URL) — the review screen can filter by page.
    crawlPages: pageBreakdown(doc, null, cmap).map(p => ({ url: p.url, label: p.label, total: p.total, withoutReal: p.withoutReal, withoutRealPct: p.withoutRealPct })),
    // Scope: the saved scan pages this crawl covered — status, result pages and numbers for each. Nothing else was read.
    scope: scopeReport(doc, cmap),
    savedAuditId: doc.auditId, revisesAuditId: doc.revisesAuditId || null, labels: VERDICT_LABEL, finishedAt: doc.progress.finishedAt,
  }
}

export async function getScan(db: Db, id: string) {
  const { ObjectId } = await import('mongodb')
  if (!ObjectId.isValid(id)) throw createError({ statusCode: 400, statusMessage: 'Invalid scan' })
  const doc = await db.collection<ScanDoc>(SCANS_COLLECTION).findOne({ _id: new ObjectId(id) as any })
  if (!doc || doc.scannerVersion !== ENGINE_VERSION) throw createError({ statusCode: 404, statusMessage: 'Scan not found' })
  return finalizeIfInterrupted(db, doc as ScanDoc)
}

/**
 * A scan whose server process was cut off (deploy, time limit, crash) still has the vehicles it
 * collected. Turn it into a usable "stopped" result: photos it did not get to are judged by their
 * web address and card text only.
 */
async function finalizeIfInterrupted(db: Db, doc: ScanDoc) {
  if (statusOf(doc) !== 'interrupted') return doc
  const now = new Date().toISOString()
  if (!doc.vehicles?.length) {
    doc.status = 'failed'
    doc.error = doc.error || 'The scan was cut off before it found any vehicles'
    Object.assign(doc.progress, { phase: 'error', message: doc.error, finishedAt: now })
    await db.collection(SCANS_COLLECTION).updateOne({ _id: doc._id }, { $set: { status: 'failed', error: doc.error, progress: doc.progress } }).catch(() => {})
    if (doc.batchId) batchNote(db, doc, 'failed', { error: doc.error }).catch(() => {})
    return doc
  }
  doc.images = doc.images || []
  doc.clusters = doc.clusters || []
  doc.vehicles = foldTwinVehicles(doc.vehicles).vehicles
  // Give every vehicle an image entry (no download) so URL / text rules can run.
  const byUrl = new Map(doc.images.map(i => [i.url, i]))
  for (const v of doc.vehicles) {
    const u = v.image?.url
    if (!u) continue
    let i = byUrl.get(u)
    if (!i) { i = { id: `i${doc.images.length + 1}`, url: u, ok: false, error: 'Not checked (scan was cut off)' }; doc.images.push(i); byUrl.set(u, i) }
    v.imageId = i.id
  }
  await reclassify(db, doc)
  const sum = summarize(doc.vehicles, doc.clusters, { countStockAsMissing: doc.countStockAsMissing })
  doc.status = 'stopped'
  doc.log = [...(doc.log || []), { at: now, text: 'The server cut this scan off — keeping the vehicles found so far; photos judged by address and text only' }].slice(-60)
  Object.assign(doc.progress, { phase: 'stopped', message: `Cut off early — ${sum.total} vehicles · ${sum.withoutReal} without a real photo (${sum.withoutRealPct ?? 0}%)`, finishedAt: now })
  await db.collection(SCANS_COLLECTION).updateOne({ _id: doc._id }, { $set: { status: 'stopped', error: 'Cut off by the server', progress: doc.progress, log: doc.log, vehicles: doc.vehicles, images: doc.images, clusters: doc.clusters, heartbeatAt: now } }).catch(() => {})
  if (doc.batchId) batchNote(db, doc, 'stopped', { summary: batchSummary(doc, sum), error: 'Cut off by the server' }).catch(() => {})
  return doc
}

const hasResults = (doc: ScanDoc) => ['done', 'stopped', 'saved'].includes(doc.status) && doc.vehicles.length > 0

/** The scan + its results (when finished). */
export function scanPayload(doc: ScanDoc) {
  return { scan: scanMeta(doc), results: hasResults(doc) ? resultsOf(doc) : null }
}

/** Most recent scan for a dealership (running or finished). */
export async function latestScan(db: Db, dealershipId: string) {
  const doc = await db.collection<ScanDoc>(SCANS_COLLECTION).find({ dealershipId, scannerVersion: ENGINE_VERSION }).sort({ createdAt: -1 }).limit(1).next()
  return doc ? scanPayload(await finalizeIfInterrupted(db, doc as ScanDoc)) : { scan: null, results: null }
}

export async function requestStop(db: Db, id: string, reason: 'stop' | 'pause' = 'stop') {
  const doc = await getScan(db, id)
  if (doc.status !== 'running') return { stopping: false }
  await db.collection(SCANS_COLLECTION).updateOne({ _id: doc._id }, { $set: { stopRequested: true, stopReason: reason } })
  return { stopping: true }
}

// ───────────────────────── The scan ─────────────────────────
type Emit = (event: string, data: any) => void

/**
 * The crawl plan for a dealership: its saved scan pages (all of them, or the ones asked for).
 * An address that is not a saved scan page is refused — there is no "crawl the website" fallback.
 */
export function crawlPlan(d: any, requested: string[] = []) {
  const { pages: saved, rejected } = scopeOf(d)
  const fail = (statusMessage: string, message: string) => createError({ statusCode: 422, statusMessage, message, data: { code: 'scope', rejected } })
  if (!saved.length) {
    if (rejected.length) throw fail('Scan page is not an inventory page', `${rejected.length === 1 ? 'The saved scan page' : 'The saved scan pages'} for ${d.name || 'this dealership'} cannot be crawled: ${rejected[0]!.message}. Open Scan pages and pick the page that lists the vehicles.`)
    throw fail('No scan pages yet', `${d.name || 'This dealership'} has no scan pages. Crawls only read saved scan pages — add its inventory pages first (Scan pages → Detect, or paste the address).`)
  }
  const notes: string[] = rejected.map(r => `Left out: ${scopePath(r.url)} — ${r.message.split(' — ')[0]}`)
  let picked = saved
  if (requested.length) {
    picked = []
    const outside: string[] = []
    for (const r of requested) { const m = matchScanPage(r, saved); if (m) { if (!picked.includes(m)) picked.push(m) } else outside.push(r) }
    if (!picked.length) throw fail('Not a scan page', `“${scopePath(outside[0]!)}” is not one of ${d.name || 'this dealership'}'s scan pages. Crawls only read saved scan pages — save it as a scan page first.`)
    for (const o of outside) notes.push(`Left out: ${scopePath(o)} — not a saved scan page`)
  }
  const pages: { url: string, label: string, crawlUrl: string }[] = []
  for (const p of picked) { try { pages.push({ url: p.url, label: p.label, crawlUrl: safeUrl(p.url) }) } catch { notes.push(`Left out: ${scopePath(p.url)} — not a public web address`) } }
  if (!pages.length) throw fail('No scan pages yet', 'None of the saved scan pages is a public web address.')
  return { pages, notes }
}

/**
 * Start a scan: validates, creates the stored scan and returns it plus a `run(emit)` function that
 * does the work and streams events. `appendTo` continues an earlier scan (e.g. New after Used).
 */
export async function createScan(db: Db, body: any, actor: SessionActor) {
  const d = await loadDealership(db, str(body?.dealershipId, 40))
  // ── Scope: a crawl reads the dealership's saved scan pages and nothing else (never the bare website). ──
  const plan = crawlPlan(d, [...(Array.isArray(body?.urls) ? body.urls : []), body?.url].map((u: any) => str(u, 2000)).filter(Boolean).slice(0, 40))
  const urls = plan.pages.map(p => p.crawlUrl)
  const url = urls[0]!
  const dealershipId = String(d._id)
  const col = db.collection<ScanDoc>(SCANS_COLLECTION)
  const busy = await col.findOne({ dealershipId, scannerVersion: ENGINE_VERSION, status: 'running', heartbeatAt: { $gt: new Date(Date.now() - STALE_MS).toISOString() } })
  if (busy) throw createError({ statusCode: 409, statusMessage: 'Already scanning', message: 'A scan is already running for this dealership — wait for it or stop it first' })

  const base = body?.appendTo ? await getScan(db, str(body.appendTo, 40)) : null
  if (base && base.dealershipId !== dealershipId) throw createError({ statusCode: 400, statusMessage: 'That scan belongs to another dealership' })
  const now = new Date().toISOString()
  // Checkpoints and results of a continued scan only count for pages that are still in scope.
  const inPlan = (u: string) => urls.includes(u)
  const prior = new Map((base?.progress.scope || []).map(e => [e.url, e]))
  const scope: ScopeEntry[] = plan.pages.map((p) => {
    const was = prior.get(p.crawlUrl)
    const done = !!base?.progress.doneUrls?.includes(p.crawlUrl)
    return { url: p.crawlUrl, savedUrl: p.url, label: p.label || '', status: done ? (was?.status === 'empty' ? 'empty' : 'done') : 'pending', vehicles: was?.vehicles || 0, resultPages: was?.resultPages || 0, advertised: was?.advertised ?? null, landedUrl: was?.landedUrl || null, note: done ? (was?.note || '') : '' } as ScopeEntry
  })
  const progress: ScanProgress = {
    phase: 'collecting', page: 0, vehicles: base?.vehicles.length || 0, advertised: base?.progress.advertised ?? null, analyzed: 0, toAnalyze: 0,
    message: urls.length === 1 ? 'Opening the scan page…' : `Opening ${urls.length} scan pages…`, startedAt: now, finishedAt: null,
    pagesVisited: base ? [...base.progress.pagesVisited] : [], doneUrls: base ? (base.progress.doneUrls || []).filter(inPlan) : [],
    resumeAt: base?.progress.resumeAt && inPlan(base.progress.resumeAt.url) ? base.progress.resumeAt : null,
    advertisedByUrl: Object.fromEntries(Object.entries(base?.progress.advertisedByUrl || {}).filter(([u]) => inPlan(u))), blocked: (base?.progress.blocked || []).filter(b => inPlan(b.url)), scope,
  }
  const doc: ScanDoc = {
    scannerVersion: ENGINE_VERSION, dealershipId, dealershipName: d.name || '', status: 'running', stopRequested: false, startUrl: url, urls, allPages: body?.allPages !== false,
    batchId: str(body?.batchId, 40) || null, autoSave: !!body?.autoSave,
    progress, log: [], vehicles: base ? base.vehicles.map(v => ({ ...v })) : [], images: base ? base.images.map(i => ({ ...i })) : [], clusters: base ? base.clusters.map(c => ({ ...c })) : [],
    countStockAsMissing: base ? base.countStockAsMissing : true, auditId: null, error: null, heartbeatAt: now, createdAt: now, createdBy: { id: actor.id, name: actor.name },
  }
  if (base?.evidenceThumbs) doc.evidenceThumbs = { ...base.evidenceThumbs }
  const at = new Date().toISOString()
  for (const note of plan.notes) doc.log.push({ at, text: note })
  if (base) {
    // Continue the same scan record so one audit covers both lists.
    await col.updateOne({ _id: base._id }, { $set: { status: 'running', stopRequested: false, startUrl: url, urls, progress, heartbeatAt: now, auditId: null, revisesAuditId: base.auditId || base.revisesAuditId || null, error: null, batchId: doc.batchId, autoSave: doc.autoSave } })
    doc._id = base._id
    doc.log = [...(base.log || []), ...doc.log]
    doc.revisesAuditId = base.auditId || base.revisesAuditId || null
  }
  else {
    const r = await col.insertOne(doc as any)
    doc._id = r.insertedId
  }
  // Only the newest scan of a dealership keeps evidence pictures (keeps the scans collection small).
  col.updateMany({ dealershipId, _id: { $ne: doc._id }, evidenceThumbs: { $exists: true } } as any, { $unset: { evidenceThumbs: '' } }).catch(() => {})
  return { doc, run: (emit: Emit, opts: { isClosed: () => boolean }) => runScan(db, doc, emit, opts) }
}

async function runScan(db: Db, doc: ScanDoc, emit: Emit, opts: { isClosed: () => boolean }) {
  const col = db.collection<ScanDoc>(SCANS_COLLECTION)
  const t0 = Date.now()
  const budget = budgetMs()
  const collectUntil = t0 + budget * 0.55
  const analyzeUntil = t0 + budget * 0.88
  let stop = false
  /** Paused (not stopped): keep everything for the resume, don't save a half audit. */
  let pausing = false
  let lastPersist = 0

  const log = (text: string) => {
    const entry = { at: new Date().toISOString(), text }
    doc.log.push(entry)
    if (doc.log.length > 120) doc.log.shift()
    emit('log', entry)
  }
  /** Throttled heartbeat: progress + log to the DB, and pick up a Stop pressed in another request. */
  const persist = async (force = false) => {
    if (!force && Date.now() - lastPersist < 3000) return
    lastPersist = Date.now()
    try {
      // Vehicles go with every heartbeat, so a scan cut off by the server keeps what it found.
      doc.progress.memMb = Math.round(process.memoryUsage().rss / 1e6)
      const r = await col.findOneAndUpdate({ _id: doc._id }, { $set: { progress: doc.progress, log: doc.log.slice(-60), vehicles: doc.vehicles, ...(doc.progress.phase === 'analyzing' ? { images: doc.images.map(lightImage) } : {}), heartbeatAt: new Date().toISOString() } }, { projection: { stopRequested: 1, stopReason: 1 }, returnDocument: 'after' })
      if ((r as any)?.stopRequested && !stop) {
        stop = true
        pausing = (r as any)?.stopReason === 'pause'
        log(pausing ? 'Pausing — everything found so far is saved; it continues from here when resumed' : 'Stopping — checking the photos found so far…')
      }
    } catch {}
  }
  const setProgress = (patch: Partial<ScanProgress>) => {
    Object.assign(doc.progress, patch)
    emit('progress', doc.progress)
    persist().catch(() => {})
  }

  let t: Tab | null = null
  let frameTimer: ReturnType<typeof setInterval> | null = null
  try {
    emit('scan', { id: String(doc._id) })
    emit('progress', doc.progress)
    log(`Starting a private browser${isServerless() ? ' in the cloud' : ''}${scannerProxy() ? ` · through proxy ${scannerProxy()!.host}` : ''}…`)
    t = await openTab({ own: true })
    let tab = t
    let restarts = 0
    let lastRestartAt = ''
    let stalledRestarts = 0
    /** Chromium can die mid-scan (memory, host teardown); start a fresh one and carry on — the vehicles found so far stay. */
    const restartBrowser = async (e: any) => {
      if (!isBrowserGone(e)) return false
      // Keep restarting as long as each run gets further than the last (checkpoints make every restart cheaper).
      const at = `${doc.progress.doneUrls?.length || 0}:${doc.progress.resumeAt?.page || 0}:${doc.vehicles.length}`
      if (at === lastRestartAt) stalledRestarts++
      else stalledRestarts = 0
      lastRestartAt = at
      if (restarts >= 12 || stalledRestarts >= 2) return false
      restarts++
      doc.progress.restarts = restarts
      const isolatePages = stalledRestarts > 0 && isServerless()
      log(`The browser crashed (${(tab.conn.goneReason(tab.sid) || String(e?.message || e)).slice(0, 90)} · server memory ${Math.round(freemem() / 1e6)} of ${Math.round(instanceMemory() / 1e6)} MB free) — starting a fresh one and continuing${isolatePages ? ', with every page in its own process' : ''}`)
      console.warn('[Scanner] browser crashed', JSON.stringify({ dealership: doc.dealershipName, reason: String(e?.message || e).slice(0, 160), restarts, ...(await serverRoom()) }))
      await closeTab(tab).catch(() => {})
      await sleep(1500)
      t = tab = await openTab({ own: true, isolatePages }).catch((err) => {
        if (!isolatePages) throw err
        log('Page isolation is not available on this server — starting the browser the usual way')
        return openTab({ own: true })
      })
      return true
    }

    // Live view: a small frame every ~2.5 s while collecting (non-interactive), capped in total size.
    let frameBytes = 0
    let framing = false
    const FRAME_CAP = 4_000_000
    frameTimer = setInterval(async () => {
      if (framing || doc.progress.phase !== 'collecting') return
      const streaming = !opts.isClosed() && frameBytes <= FRAME_CAP
      // Server-run batches have no stream: the latest frame is kept on the scan for the live view.
      if (!streaming && !doc.batchId) return
      framing = true
      try {
        const cur = tab
        const shot = await cur.conn.send('Page.captureScreenshot', { format: 'jpeg', quality: streaming ? 40 : 30 }, cur.sid, 8000)
        if (streaming) { frameBytes += shot.data.length; emit('frame', { data: shot.data, w: SCANNER_VIEWPORT.width, h: SCANNER_VIEWPORT.height, ts: Date.now() }) }
        if (doc.batchId) await col.updateOne({ _id: doc._id }, { $set: { frame: { data: shot.data, ts: Date.now() } } }).catch(() => {})
      } catch {}
      framing = false
    }, 3000)

    if (doc.batchId) batchNote(db, doc, 'running').catch(() => {})
    // ── Collect ──
    // A continued scan made before vehicles were matched by their page: fold the VIN-less twins first.
    { const f = foldTwinVehicles(doc.vehicles); if (f.folded) { doc.vehicles = f.vehicles; log(`${f.folded} vehicle${f.folded === 1 ? ' was' : 's were'} listed twice from an earlier run — counted once now`) } }
    // One record per vehicle, however its card reads at the moment (see scanner-identity.ts).
    const known = createVehicleIndex(doc.vehicles)
    let advertised: number | null = doc.progress.advertised
    const startCount = doc.vehicles.length
    const urls = doc.urls?.length ? doc.urls : [doc.startUrl]
    let pageNo = 0
    // ── Scope: one entry per saved scan page; the crawl reads these lists and nothing else. ──
    doc.progress.scope ||= []
    const scopeEntry = (url: string): ScopeEntry => {
      let e = doc.progress.scope!.find(x => x.url === url)
      if (!e) { e = { url, label: '', status: 'pending', vehicles: 0, resultPages: 0, advertised: null }; doc.progress.scope!.push(e) }
      return e
    }
    const mark = (e: ScopeEntry, patch: Partial<ScopeEntry>) => { Object.assign(e, patch); emit('progress', doc.progress) }
    const restartedList = new Set<string>()
    /** Scan pages this run could not finish for a reason that is worth a retry (crash, no answer, out of time). */
    const unfinished: string[] = []
    if (urls.length > 1) log(`Crawl plan: ${urls.length} scan pages — only these lists are read`)
    for (let u = 0; u < urls.length && !stop; u++) {
    try {
    const startUrl = urls[u]!
    const countBefore = doc.vehicles.length
    doc.progress.doneUrls ||= []
    const entry = scopeEntry(startUrl)
    const listCount = () => doc.vehicles.reduce((n, v) => n + (v.listUrl === startUrl ? 1 : 0), 0)
    /** Every vehicle read on this list — also the ones another list already had (a certified car is in the pre-owned list too). */
    const readHere = new Set<ScanVehicle>()
    /** How far this list was read, for "the site lists more than we got". */
    const readCount = () => Math.max(listCount(), readHere.size)
    /** Result pages of this list live under this address (the scan page, or where the site forwarded it). */
    let listBase = startUrl
    let emptyHere = false
    /** Vehicles were read here before, but this time the page showed none: not finished, and not "empty". */
    let vanished = false
    /** Height of the list before "Load more" was clicked. */
    let heightBefore = 0
    let timeUp = false
    if (doc.progress.doneUrls.includes(startUrl)) { log(`Already collected: ${startUrl.replace(/^https?:\/\/[^/]+/, '') || '/'} — skipping (saved earlier)`); continue }
    const resumeAt = doc.progress.resumeAt?.url === startUrl ? doc.progress.resumeAt : null
    log(urls.length > 1 ? `Scan page ${u + 1} of ${urls.length}: ${startUrl.replace(/^https?:\/\/[^/]+/, '') || '/'}` : `Opening scan page ${startUrl.replace(/^https?:\/\//, '')}`)
    mark(entry, { status: 'running', note: '' })
    setProgress({ message: urls.length > 1 ? `Scan page ${u + 1} of ${urls.length}: loading…` : 'Loading the scan page…' })
    // Result pages are numbered per list: page 1 is the scan page itself.
    pageNo = 0
    if (resumeAt) { log(`Continuing from result page ${resumeAt.page} where the last run stopped`); pageNo = resumeAt.page - 1 }
    let openBlocked = false
    try {
      const target = resumeAt?.href || startUrl
      const wasBlocked = (doc.progress.blocked || []).some(b => b.url === startUrl)
      if (wasBlocked && target !== startUrl) {
        // This result page was refused last time: arrive the way a visitor does — list first, then the page.
        log('This page was blocked last time — going through the list page first')
        await goto(tab, startUrl, 25_000, log, `${new URL(startUrl).origin}/`)
        if ((await followNextLink(tab, target, startUrl, log)) !== true) openBlocked = true
      }
      else {
        try { await goto(tab, target, 25_000, log, `${new URL(target).origin}/`) }
        catch (e: any) {
          if (e?.statusCode !== 403) throw e
          // Refused straight away: come back to this same address as a new visitor (no detour through the home page).
          if (!(await reopenRefused(tab, target, log))) openBlocked = true
        }
      }
      if (openBlocked) {
        doc.progress.blocked = [...(doc.progress.blocked || []).filter(b => b.url !== startUrl), { url: startUrl, href: target, page: resumeAt?.page || 1, at: new Date().toISOString() }]
        log(`The site refused ${target.replace(/^https?:\/\/[^/]+/, '') || '/'} — kept as a checkpoint for a retry`)
        mark(entry, { status: 'blocked', vehicles: listCount(), note: resumeAt?.page ? `The site refused result page ${resumeAt.page}` : 'The site refused this page (bot protection)' })
        await persist(true)
        continue
      }
      // ── Scope guard: did the address land on the list we were asked to read? ──
      const landed = (await evaluate<string>(tab, 'location.href', 5_000).catch(() => '')) || tab.url || target
      const where = /^https?:/i.test(landed) ? landing(startUrl, landed) : 'same'
      if (where === 'home' || where === 'offsite') {
        if (resumeAt && !restartedList.has(startUrl)) {
          // The saved result page no longer exists — read the list from its first page instead.
          restartedList.add(startUrl)
          doc.progress.resumeAt = null
          log('The saved result page no longer opens — starting this list from its first page')
          u--
          continue
        }
        const note = where === 'home' ? 'The site forwards this address to its home page — it is not an inventory page' : `The site forwards this address to another website (${(() => { try { return new URL(landed).hostname } catch { return 'unknown' } })()})`
        mark(entry, { status: 'redirected', landedUrl: landed, vehicles: listCount(), note })
        log(`✗ ${scopePath(startUrl)} — ${note}. Nothing was read from it.`)
        await persist(true)
        continue
      }
      if (where === 'moved') {
        // Two saved addresses that end on the same list are read once.
        const twin = doc.progress.scope!.find(x => x !== entry && ['done', 'stuck', 'blocked'].includes(x.status) && (scopeKey(x.url) === scopeKey(landed) || (!!x.landedUrl && scopeKey(x.landedUrl) === scopeKey(landed))))
        if (twin && !resumeAt) {
          const name = twin.label || scopePath(twin.url)
          log(`The site forwards this address to ${scopePath(landed)} — the same list as “${name}”, already read`)
          doc.progress.doneUrls.push(startUrl)
          mark(entry, { status: 'done', landedUrl: landed, vehicles: 0, note: `Same list as “${name}” — read once` })
          await persist(true)
          continue
        }
        listBase = landed
        entry.landedUrl = landed
        log(`The site forwards this address to ${scopePath(landed)} — reading that list`)
      }
      // Click-paginated lists (no page address): fast-forward to the saved result page without re-reading the ones before it.
      if (resumeAt?.clicks) {
        log(`Fast-forwarding ${resumeAt.clicks} result page${resumeAt.clicks === 1 ? '' : 's'} to the checkpoint`)
        for (let k = 0; k < resumeAt.clicks; k++) {
          // (the button appears only after the vehicles did — give a slow page time to show it)
          let ok = false
          for (let w = 0; w < 10 && !ok; w++) {
            if (w) await sleep(1000)
            ok = await evaluate<boolean>(tab, `(() => { const n = ${FIND_NEXT_JS}; if (!n) return false; if (n.kind === 'href') { location.href = n.href; return true } const el = document.querySelector('[data-zrz-next]'); if (el) { el.click(); return true } return false })()`).catch(() => false)
            if (tab.conn.isDead(tab.sid)) throw new BrowserGoneError(tab.conn.goneReason(tab.sid))
          }
          if (!ok) { log('Could not fast-forward any further — collecting from here'); break }
          await sleep(1200)
          await waitForSettle(tab, 15_000)
        }
      }
    }
    catch (e: any) {
      if (isBrowserGone(e)) throw e
      const note = String(e?.message || e).slice(0, 160)
      mark(entry, { status: e?.statusCode === 403 ? 'blocked' : 'error', note })
      if (e?.statusCode !== 403) unfinished.push(`${scopePath(startUrl)}: ${note}`)
      log(`Skipped: ${e?.message || e}`)
      continue
    }
    // The card layout learned for this website on an earlier crawl (if the built-in reading needed help).
    let layout: CardLayout | null = await savedLayout(db, startUrl).catch(() => null)
    let layoutChecked = false
    let ckBase = resumeAt?.href || startUrl
    let ckClicks = resumeAt?.clicks || 0
    let blockedHere: { url: string, href: string, page: number, at: string } | null = null
    const followed = new Set<string>()
    let stuckPage = 0
    let zeroStreak = 0
    for (let p = 1; p <= MAX_PAGES && !stop; p++) {
      const page = ++pageNo
      setProgress({ page, message: page === 1 ? 'Loading every vehicle on this page…' : `Page ${page}: loading vehicles…` })
      let res: any = null
      let added = 0
      let pageCards = 0
      const addedHere: ScanVehicle[] = []
      const collect = async (final = false) => {
        let r = await evaluate<any>(tab, extractWith(layout), 45_000).catch(() => null)
        if (!r) return
        // Once per list, before anything is kept: is this a real reading of the cards? A reading that
        // cannot be right (a button per vehicle instead of the card) is handed to the AI layout reader.
        if (!layoutChecked && ((r.cards?.length || 0) > 0 || final)) {
          layoutChecked = true
          if (layout && (r.strategy !== 'learned' || readingProblem(r.cards || []))) {
            log('The layout remembered for this website no longer fits (the site changed) — reading it afresh')
            await forgetLayout(db, startUrl)
            layout = null
            r = (await evaluate<any>(tab, EXTRACT_JS, 45_000).catch(() => null)) || r
          }
          const now: any[] = r.cards || []
          if (!layout && (!now.length || readingProblem(now))) {
            const learned = await learnLayout(db, startUrl, (expr, ms) => evaluate(tab, expr, ms), log, now).catch((e: any) => { if (isBrowserGone(e)) throw e; return null })
            if (learned) { layout = learned.layout; r = learned.result }
          }
        }
        res = r
        pageCards = Math.max(pageCards, r.cards?.length || 0)
        if (r.total) { advertised = Math.max(advertised || 0, r.total); (doc.progress.advertisedByUrl ||= {})[startUrl] = advertised }
        known.noteReading(r.cards || [])
        for (const c of r.cards || []) {
          // Seen before (on an earlier reading of this page, or another result page)? Keep what this reading adds.
          const had = known.find(c, startUrl)
          if (had) { known.merge(had, c); readHere.add(had); continue }
          const v: ScanVehicle = {
            key: known.keyFor(c), title: c.title || '', year: c.year ?? null, make: c.make || '', model: c.model || '', vin: c.vin || '', stock: c.stock || '', price: c.price || '',
            condition: (['new', 'used', 'certified'].includes(c.condition) ? c.condition : '') as any, url: c.url || '', image: c.image || null, imageId: null,
            imageCount: c.imageCount || 0, photoCountText: c.photoCountText || '', noPhotoText: c.noPhotoText || '', cardText: String(c.text || '').slice(0, 240), page, sourceUrl: r.url, listUrl: startUrl,
            verdict: 'review', suggested: 'real', confidence: 0, reasons: [], clusterId: null, override: null,
          }
          known.add(v)
          readHere.add(v)
          addedHere.push(v)
          doc.vehicles.push(v)
          added++
        }
        setProgress({ vehicles: doc.vehicles.length, advertised, message: `${doc.vehicles.length} vehicles found` })
      }
      // Scroll top → bottom so lazy images and infinite-scroll batches load; collect as we go so
      // virtualised lists (cards removed once off-screen) are captured too.
      // A "Load more" click adds vehicles below the ones already read: carry on from there instead of the top.
      const height = await evaluate<number>(tab, 'document.documentElement.scrollHeight').catch(() => 0)
      const from = heightBefore && height > heightBefore * 1.1 ? Math.max(0, heightBefore - 2 * SCANNER_VIEWPORT.height) : 0
      heightBefore = 0
      await evaluate(tab, `window.scrollTo({ top: ${from}, behavior: "instant" })`).catch(() => {})
      await sleep(300)
      let stableAtBottom = 0
      let lastH = 0
      for (let i = 0; i < 220 && !stop && Date.now() < collectUntil; i++) {
        const r = await evaluate<{ y: number, h: number, atBottom: boolean }>(tab, SCROLL_STEP_JS).catch(() => null)
        if (!r) break
        await sleep(r.atBottom ? 1100 : 300)
        if (i % 4 === 3) await collect()
        if (r.atBottom) {
          if (r.h === lastH) stableAtBottom++
          else stableAtBottom = 0
          if (stableAtBottom >= 2) break
        }
        lastH = r.h
      }
      // Some sites fill the list seconds after the page has loaded: no cards yet is not the same as no vehicles.
      if (p === 1 && !pageCards) await collect()
      for (let w = 0; w < 10 && p === 1 && !pageCards && !stop && !tab.conn.isDead(tab.sid); w++) { await sleep(1200); await collect() }
      await collect(true)
      if (!res || tab.conn.isDead(tab.sid)) await assertResponsive(tab)
      // After a browser restart (or a resumed scan) pages are seen again: nothing "new" is normal then.
      const revisit = doc.progress.pagesVisited.includes(res?.url || tab.url)
      if (!revisit) doc.progress.pagesVisited.push(res?.url || tab.url)
      await persist(true)
      log(`${urls.length > 1 ? 'Result page' : 'Page'} ${page}: ${pageCards} cards on screen, ${added} new — ${res?.strategy === 'known' ? 'recognised layout' : res?.strategy === 'learned' ? 'layout read by AI' : 'detected by structure'}`)
      mark(entry, { vehicles: listCount(), resultPages: Math.max(entry.resultPages, page), advertised: doc.progress.advertisedByUrl?.[startUrl] ?? entry.advertised })
      if (pageCards === 0 && p === 1) { log('No vehicle cards on this page — moving on'); vanished = listCount() > 0; emptyHere = !resumeAt && !vanished; break }
      // A pre-owned list does not turn into new cars on a later result page (and the other way round):
      // when it does, the site's "next" left the list's filter. Those cards are not part of this list.
      if (p > 1 && addedHere.length >= 4) {
        const kind = pageKind(startUrl, [])
        const off = (v: ScanVehicle) => kind === 'new' ? (v.condition === 'used' || v.condition === 'certified') : (kind === 'used' || kind === 'certified') ? v.condition === 'new' : false
        const earlier = doc.vehicles.filter(v => v.listUrl === startUrl && !addedHere.includes(v))
        if ((kind === 'new' || kind === 'used' || kind === 'certified') && addedHere.filter(off).length / addedHere.length >= 0.7 && earlier.length >= 4 && earlier.filter(off).length / earlier.length <= 0.2) {
          const gone = new Set(addedHere)
          doc.vehicles = doc.vehicles.filter(v => !gone.has(v))
          for (const v of addedHere) { known.remove(v); readHere.delete(v) }
          log(`Result page ${page} shows ${kind === 'new' ? 'pre-owned' : 'new'} vehicles — the site's "next" left this ${kind === 'new' ? 'new' : 'pre-owned'} list. Those ${addedHere.length} cards are not counted.`)
          mark(entry, { vehicles: listCount(), resultPages: Math.max(1, page - 1) })
          setProgress({ vehicles: doc.vehicles.length })
          doc.progress.resumeAt = null
          // The rest of this list could not be reached that way: say so instead of calling it complete.
          const adv = doc.progress.advertisedByUrl?.[startUrl]
          if (adv && readCount() < adv - Math.max(1, Math.round(adv * 0.02))) stuckPage = page
          break
        }
      }
      if (!doc.allPages || doc.vehicles.length >= MAX_VEHICLES) break
      if (Date.now() >= collectUntil) { log('Time limit for collecting reached — checking the photos found so far'); timeUp = true; break }
      // Nothing new twice in a row = going in circles (also right after a restart, where one repeat is normal).
      zeroStreak = added === 0 && p > 1 ? zeroStreak + 1 : 0
      if (added === 0 && p > 1 && (!revisit || zeroStreak >= 2)) {
        // Nothing new although the site lists clearly more: the list was not read to its end — say so.
        const adv = doc.progress.advertisedByUrl?.[startUrl]
        if (adv && readCount() < adv - Math.max(1, Math.round(adv * 0.02))) stuckPage = page
        break
      }
      if (advertised && doc.vehicles.length - countBefore >= advertised) break

      const next = await evaluate<any>(tab, FIND_NEXT_JS).catch(() => null)
      if (tab.conn.isDead(tab.sid)) throw new BrowserGoneError(tab.conn.goneReason(tab.sid))
      if (!next) {
        // No way forward although the site lists clearly more than was read: the list is incomplete — say so.
        const adv = doc.progress.advertisedByUrl?.[startUrl]
        if (adv && readCount() < adv - Math.max(1, Math.round(adv * 0.02))) stuckPage = page + 1
        break
      }
      // Turn the pages at a visitor's pace — sites answer "too many requests" to a reader that never pauses.
      await sleep(600 + Math.round(Math.random() * 900))
      /** More vehicles are advertised than we have: leaving now means this list is only partly read. */
      const shortOfAdvertised = () => { const adv = doc.progress.advertisedByUrl?.[startUrl]; return !!adv && readCount() < adv }
      if (next.kind === 'href') {
        // Scope guard: a "next" link is only followed while it stays inside this list.
        if (!inList(listBase, String(next.href))) {
          log(`The “${next.label}” link leads outside this list (${scopePath(String(next.href))}) — not followed`)
          if (shortOfAdvertised()) stuckPage = page + 1
          break
        }
        log(`${next.label} → ${String(next.href).replace(/^https?:\/\/[^/]+/, '')}`)
        // Checkpoint: a restart re-opens this exact result page instead of page 1.
        const lastGood = tab.url || ckBase
        ckBase = String(next.href); ckClicks = 0
        doc.progress.resumeAt = { url: startUrl, href: ckBase, page: page + 1, clicks: 0 }
        await persist(true)
        if (followed.has(String(next.href))) { log('The “next” link points to a page already read — end of this list'); break }
        followed.add(String(next.href))
        const through = await followNextLink(tab, String(next.href), lastGood, log).catch((e: any) => { if (isBrowserGone(e)) throw e; log(`Could not open the next page (${e?.message})`); return false })
        if (through === 'same') {
          log('The site did not move to the next page — end of this list')
          if (shortOfAdvertised()) stuckPage = page + 1
          break
        }
        if (!through) { blockedHere = { url: startUrl, href: ckBase, page: page + 1, at: new Date().toISOString() }; break }
        if (/^https?:/i.test(tab.url) && !inList(listBase, tab.url)) {
          log(`The next page left this list (${scopePath(tab.url)}) — stopping this list here; nothing is read from that page`)
          doc.progress.resumeAt = null
          if (shortOfAdvertised()) stuckPage = page + 1
          break
        }
      }
      else {
        log(`Clicking “${next.label}”`)
        await sleep(400)
        const urlBefore = tab.url
        heightBefore = await evaluate<number>(tab, 'document.documentElement.scrollHeight').catch(() => 0)
        // A real click first (trusted event); the element's own click() if that is not possible.
        if (!(await trustedClick(tab))) await evaluate(tab, `(() => { const el = document.querySelector('[data-zrz-next]'); if (el) el.click(); return !!el })()`)
        await sleep(1500)
        await waitForSettle(tab, 15_000)
        // Checkpoint: if the click changed the address use it; otherwise remember how many clicks from the last address.
        const urlAfter = tab.url
        if (urlAfter && urlAfter !== urlBefore && /^https?:/.test(urlAfter) && !inList(listBase, urlAfter)) {
          log(`“${next.label}” left this list (${scopePath(urlAfter)}) — stopping this list here; nothing is read from that page`)
          if (shortOfAdvertised()) stuckPage = page + 1
          break
        }
        if (urlAfter && urlAfter !== urlBefore && /^https?:/.test(urlAfter)) { ckBase = urlAfter; ckClicks = 0 }
        else ckClicks++
        if (urlAfter !== urlBefore) heightBefore = 0
        doc.progress.resumeAt = { url: startUrl, href: ckBase, page: page + 1, clicks: ckClicks }
        await persist(true)
      }
    }
    // Each inventory page advertises its own total; the next one starts fresh.
    advertised = null
    if (stuckPage) doc.progress.stuck = [...(doc.progress.stuck || []).filter(b => b.url !== startUrl), { url: startUrl, page: stuckPage }]
    if (blockedHere) {
      // Keep the checkpoint: a retry (autopilot does it automatically) continues from this exact result page.
      doc.progress.blocked = [...(doc.progress.blocked || []).filter(b => b.url !== startUrl), blockedHere]
      log(`The site kept refusing result page ${blockedHere.page} — kept what was collected; a retry continues from page ${blockedHere.page}`)
      mark(entry, { status: 'blocked', vehicles: listCount(), note: `The site refused result page ${blockedHere.page} (bot protection)` })
      await persist(true)
    }
    else if (timeUp) {
      // Not finished: the checkpoint stays, and autopilot continues from this result page.
      unfinished.push(`${scopePath(startUrl)}: time limit reached on result page ${pageNo}`)
      mark(entry, { status: 'stuck', vehicles: listCount(), note: 'Time limit reached before the end of this list' })
      await persist(true)
      break
    }
    else if (vanished && !stop) {
      // Keep what was read earlier and go back for the rest.
      unfinished.push(`${scopePath(startUrl)}: the list did not load this time`)
      mark(entry, { status: 'stuck', vehicles: listCount(), note: 'The list did not load this time — the retry reads it again' })
      await persist(true)
    }
    else if (!stop) {
      doc.progress.doneUrls.push(startUrl); doc.progress.resumeAt = null; doc.progress.blocked = (doc.progress.blocked || []).filter(b => b.url !== startUrl)
      mark(entry, {
        vehicles: listCount(),
        status: emptyHere ? 'empty' : stuckPage ? 'stuck' : 'done',
        note: emptyHere ? 'No vehicle cards on this page' : stuckPage ? `Could not get past result page ${stuckPage - 1}` : '',
      })
      await persist(true)
    }
    else mark(entry, { status: 'stuck', vehicles: listCount(), note: pausing ? 'Paused — continues from here' : 'Stopped before the end of this list' })
    }
    catch (e: any) {
      // Same inventory page again on a fresh browser (already-collected vehicles are de-duplicated).
      if (await restartBrowser(e)) { u--; continue }
      if (!isBrowserGone(e)) throw e
      // This page keeps crashing the browser. Leave it for the retry and still read the other scan pages.
      const url = urls[u]!
      const entry = scopeEntry(url)
      log(`The browser keeps crashing on ${scopePath(url)} — leaving this page for a retry`)
      mark(entry, { status: 'error', note: String(e?.message || e).slice(0, 160) })
      unfinished.push(`${scopePath(url)}: ${String(e?.message || e).slice(0, 120)}`)
      await persist(true)
      if (restarts >= 12) break
      stalledRestarts = 0
      lastRestartAt = ''
      await closeTab(tab).catch(() => {})
      t = tab = await openTab({ own: true })
    }
    }
    // Pages after a time limit / repeated crashes were not read either.
    if (unfinished.length && !stop) for (const e of doc.progress.scope || []) if (e.status === 'pending') Object.assign(e, { status: 'skipped', note: 'Not reached yet — the retry reads it' })
    // Scan pages the crawl never reached (stopped / paused early) say so instead of staying "pending".
    for (const e of doc.progress.scope || []) {
      if (e.status === 'pending') Object.assign(e, { status: 'skipped', note: pausing ? 'Not reached yet — continues when resumed' : 'Not reached — the crawl was stopped early' })
      else if (e.status === 'running') Object.assign(e, { status: 'stuck', note: e.note || 'Stopped before the end of this list' })
    }
    if (doc.vehicles.length === startCount && startCount > 0) log('Nothing new on these pages — keeping the vehicles found earlier')
    if (pausing) {
      doc.status = 'stopped'
      Object.assign(doc.progress, { phase: 'stopped', message: `Paused — ${doc.vehicles.length} vehicles saved, continues from here`, finishedAt: new Date().toISOString() })
      log(`Paused with ${doc.vehicles.length} vehicles saved`)
      await col.updateOne({ _id: doc._id }, { $set: { status: 'stopped', progress: doc.progress, log: doc.log.slice(-60), vehicles: doc.vehicles, images: doc.images.map(stripImage), heartbeatAt: new Date().toISOString() } })
      emit('progress', doc.progress)
      if (doc.batchId) await batchNote(db, doc, 'stopped', { error: null }).catch(() => {})
      return
    }
    if (doc.vehicles.length === 0) throw createError({ statusCode: 422, statusMessage: 'No vehicle cards found', message: unfinished.length ? incompleteMessage(unfinished) : emptyScopeMessage(doc) })
    // Keep what was collected even if the photo step is cut short.
    await col.updateOne({ _id: doc._id }, { $set: { vehicles: doc.vehicles, progress: doc.progress, heartbeatAt: new Date().toISOString() } }).catch(() => {})

    // ── Photos ──
    stalledRestarts = 0
    lastRestartAt = ''
    for (;;) {
      try { await analyzePhotos(tab, doc, { setProgress, log, deadline: analyzeUntil, db }); break }
      catch (e: any) {
        if (await restartBrowser(e)) continue // (photos measured before the crash are kept)
        if (!isBrowserGone(e)) throw e
        let left = 0
        for (const i of doc.images) if (!i.hash && !i.error) { i.ok = false; i.error = 'Not checked (the browser crashed)'; left++ }
        log(`The browser keeps crashing during the photo check — ${left} photos judged by their web address and text only`)
        break
      }
    }
    await reclassify(db, doc, log)
    keepEvidencePictures(doc)
    refreshScopeCounts(doc)
    await recordPageHealth(db, doc)
    const off = (doc.progress.scope || []).filter(e => e.status === 'redirected' || e.status === 'empty' || e.status === 'error')
    if (off.length) log(`${off.length} scan page${off.length === 1 ? '' : 's'} need${off.length === 1 ? 's' : ''} attention: ${off.map(e => `${e.label || scopePath(e.url)} (${SCOPE_WORD[e.status] || e.status})`).join(' · ')}`)

    const sum = summarize(doc.vehicles, doc.clusters, { countStockAsMissing: doc.countStockAsMissing })
    const blockedPages = doc.progress.blocked || []
    doc.status = stop || blockedPages.length ? 'stopped' : 'done'
    const stuck = doc.progress.stuck || []
    doc.error = blockedPages.length ? `Blocked by the dealer's site on result page ${blockedPages.map(b => b.page).join(', ')} — ${coverageText(doc)}; a retry continues from there`
      : stuck.length ? `Could not get past result page ${stuck.map(b => b.page - 1).join(', ')} — ${coverageText(doc)}` : null
    if (!blockedPages.length && stuck.length) doc.status = 'stopped'
    // Pages that could not be read are never passed off as a finished crawl — autopilot goes back for them.
    if (!blockedPages.length && !stop && unfinished.length) { doc.status = 'stopped'; doc.error = `${incompleteMessage(unfinished)} — ${coverageText(doc)}` }
    // A reading that cannot be right ("every card without a title or a photo") is not a finding:
    // it is shown for review, never saved to the CRM or emailed by itself.
    const unreliable = unreliableResult(doc.vehicles, sum)
    if (unreliable) { doc.status = 'stopped'; doc.error = unreliable; log(unreliable) }
    doc.progress.unreliable = unreliable || null
    Object.assign(doc.progress, { phase: doc.status, message: unreliable ? 'The vehicle cards could not be read properly — the numbers are not reliable' : `${stop ? 'Stopped early — ' : blockedPages.length ? 'Partly blocked — ' : unfinished.length ? 'Not complete yet — ' : ''}${sum.total} vehicles · ${sum.withoutReal} without a real photo (${sum.withoutRealPct ?? 0}%)`, finishedAt: new Date().toISOString() })
    log(`Done in ${Math.round((Date.now() - t0) / 1000)}s`)
    await col.updateOne({ _id: doc._id }, { $set: { status: doc.status, error: doc.error, progress: doc.progress, log: doc.log.slice(-60), vehicles: doc.vehicles, images: doc.images.map(stripImage), clusters: doc.clusters, evidenceThumbs: doc.evidenceThumbs || {}, heartbeatAt: new Date().toISOString() } })
    emit('progress', doc.progress)
    let auditId: string | null = null
    if (doc.autoSave && unreliable) log('Not saved to the CRM — the reading is not reliable')
    if (doc.autoSave && !unreliable) {
      try {
        const r = await saveScan(db, String(doc._id), { id: doc.createdBy.id, name: doc.createdBy.name, email: '' })
        auditId = r.audit?.id || null
        doc.auditId = auditId
        log('Saved to the CRM as an inventory audit')
        emit('saved', { auditId })
      }
      catch (e: any) { log(`Could not save the audit: ${e?.message || e}`) }
    }
    emit('done', { id: String(doc._id), status: doc.status, summary: sum, auditId })
    // (an unreadable site counts as failed in a batch: its numbers stay out of the totals and no email is drafted)
    if (doc.batchId) batchNote(db, doc, unreliable ? 'failed' : doc.status === 'stopped' ? 'stopped' : 'done', { summary: batchSummary(doc, sum), auditId, error: doc.error || null, scope: scopeBrief(doc) }).catch(() => {})
  }
  catch (e: any) {
    const message = e?.message || e?.statusMessage || 'Scan failed'
    doc.status = 'failed'
    for (const e of doc.progress.scope || []) if (e.status === 'pending' || e.status === 'running') Object.assign(e, { status: e.status === 'running' ? 'error' : 'skipped', note: e.status === 'running' ? message.slice(0, 160) : 'Not reached' })
    Object.assign(doc.progress, { phase: 'error', message, finishedAt: new Date().toISOString() })
    await recordPageHealth(db, doc).catch(() => {})
    log(`Scan failed: ${message}`)
    await col.updateOne({ _id: doc._id }, { $set: { status: 'failed', error: message, progress: doc.progress, log: doc.log.slice(-60), vehicles: doc.vehicles, heartbeatAt: new Date().toISOString() } }).catch(() => {})
    emit('progress', doc.progress)
    emit('failure', { message })
    if (doc.batchId) batchNote(db, doc, 'failed', { error: message, scope: scopeBrief(doc) }).catch(() => {})
  }
  finally {
    if (frameTimer) clearInterval(frameTimer)
    if (t) await closeTab(t)
  }
}

/** Starts with "Incomplete" — autopilot recognises it (scanner-batch.ts) and retries only the pages still missing. */
const incompleteMessage = (unfinished: string[]) => `Incomplete — ${unfinished.length === 1 ? '1 scan page' : `${unfinished.length} scan pages`} not read to the end (${unfinished.join(' · ').slice(0, 300)})`

/** Memory and temp space left on this server — logged with every crash, so the reason can be seen in the Vercel logs. */
async function serverRoom() {
  const tmp = await statfs(tmpdir()).catch(() => null)
  return { memoryMb: Math.round(instanceMemory() / 1e6), freeMb: Math.round(freemem() / 1e6), tmpFreeMb: tmp ? Math.round(tmp.bavail * tmp.bsize / 1e6) : null, crawlsHere: crawls.size }
}

// ───────────────────────── Crawls per server instance ─────────────────────────
/**
 * Vercel (Fluid compute) puts several requests on ONE server instance, so two crawls "in their own
 * invocation" can still share its memory. The memory option in nuxt.config.ts is ignored there — the size is
 * the project's setting in the Vercel dashboard (Standard 2 GB, Performance 4 GB). Two Chromiums on
 * one instance crash each other, so an instance takes one crawl at a time; the next one goes to another instance
 * or waits. SCANNER_CRAWLS_PER_INSTANCE=2 allows more on a big one.
 */
const crawls: Set<string> = g.__zrzCrawls ||= new Set()
/** Reserve room for one crawl on this instance; null when it is full. Call the result to give the room back. */
export function reserveCrawl(id: string): (() => void) | null {
  const room = Number(process.env.SCANNER_CRAWLS_PER_INSTANCE) || 1
  if (isServerless() && crawls.size >= room) return null
  crawls.add(id)
  return () => { crawls.delete(id) }
}

/**
 * What a batch keeps of one dealership's crawl: the totals, and each inventory page's own numbers —
 * Mission Control shows a tab per dealership and, inside it, the pages that were crawled.
 */
function batchSummary(doc: ScanDoc, sum: ReturnType<typeof summarize>) {
  const cmap = new Map(doc.clusters.map(c => [c.id, c]))
  // (the same names and numbers as the page tabs of the review screen — see resultsOf)
  const pages = pageBreakdown(doc, null, cmap).map(p => ({ url: p.url, label: p.label, total: p.total, withoutReal: p.withoutReal, withoutRealPct: p.withoutRealPct }))
  return { total: sum.total, withoutReal: sum.withoutReal, withoutRealPct: sum.withoutRealPct, by: sum.by, advertised: advertisedTotal(doc), pages }
}

/** Report a batch item's state back to its batch (see scanner-batch.ts). */
async function batchNote(db: Db, doc: ScanDoc, status: 'running' | 'done' | 'stopped' | 'failed', extra: Record<string, any> = {}) {
  const { updateBatchItem } = await import('./scanner-batch')
  await updateBatchItem(db, doc.batchId!, doc.dealershipId, { status, scanId: String(doc._id), ...extra })
}

// ───────────────────────── Scope report ─────────────────────────
const SCOPE_WORD: Record<string, string> = { pending: 'waiting', running: 'reading', done: 'read in full', empty: 'no vehicles found', redirected: 'forwards to the home page', blocked: 'blocked by the site', stuck: 'partly read', skipped: 'not reached', error: 'could not be opened' }

/** Why a crawl found nothing, in terms of its scan pages. */
function emptyScopeMessage(doc: ScanDoc) {
  const sc = doc.progress.scope || []
  const names = (list: ScopeEntry[]) => list.length === 1 ? `“${scopePath(list[0]!.url)}”` : `${list.length} scan pages`
  const red = sc.filter(e => e.status === 'redirected')
  const blk = sc.filter(e => e.status === 'blocked')
  const fix = 'Open Scan pages and pick the page that lists the vehicles.'
  if (red.length && red.length === sc.length) return `${names(red)} ${red.length === 1 ? 'forwards' : 'forward'} to the website's home page, so ${red.length === 1 ? 'it is' : 'they are'} not an inventory page. Nothing was read. ${fix}`
  if (blk.length && blk.length === sc.length) return `Blocked by the dealer's site: it refused ${names(blk)} (bot protection). Nothing could be read — try again later.`
  const bits = sc.map(e => `${scopePath(e.url)} — ${SCOPE_WORD[e.status] || e.status}`)
  return `No vehicle cards were found on ${names(sc)}${sc.length > 1 ? ` (${bits.join(' · ')})` : red.length ? ' — it forwards to the home page' : ''}. ${fix}`
}

/** After the photo check: per scan page, vehicles really counted (advertisement tiles left out). */
function refreshScopeCounts(doc: ScanDoc) {
  const n = new Map<string, { v: number, ads: number }>()
  for (const v of doc.vehicles) { const k = listKey(v, doc); const c = n.get(k) || { v: 0, ads: 0 }; if (isAd(v)) c.ads++; else c.v++; n.set(k, c) }
  for (const e of doc.progress.scope || []) { const c = n.get(e.url); e.vehicles = c?.v || 0; e.ads = c?.ads || 0 }
}

/** Compact scope for batch items (Mission Control shows it without loading the scan). */
function scopeBrief(doc: ScanDoc) {
  return (doc.progress.scope || []).map(e => ({ url: e.url, label: e.label, status: e.status, vehicles: e.vehicles, resultPages: e.resultPages, advertised: e.advertised ?? null, note: e.note || '' }))
}

/** Remember on every saved scan page how its last crawl went (the health badge next to the page). */
async function recordPageHealth(db: Db, doc: ScanDoc) {
  const { ObjectId } = await import('mongodb')
  if (!ObjectId.isValid(doc.dealershipId)) return
  const at = new Date().toISOString()
  for (const e of doc.progress.scope || []) {
    const h = healthFromScope(e, at)
    if (!h) continue
    await db.collection(CRM_COLLECTIONS.dealerships).updateOne({ _id: new ObjectId(doc.dealershipId), 'scanPages.url': e.savedUrl || e.url }, { $set: { 'scanPages.$.health': h } }).catch(() => {})
  }
}

/** The scope report: every scan page of the crawl with its status and numbers (older scans: rebuilt from their checkpoints). */
export function scopeReport(doc: ScanDoc, cmap: Map<string, any>) {
  const by = new Map(pageBreakdown(doc, null, cmap).map(p => [p.url, p]))
  const ads = new Map<string, number>()
  for (const v of doc.vehicles) if (isAd(v)) { const k = listKey(v, doc); ads.set(k, (ads.get(k) || 0) + 1) }
  const urls = doc.urls?.length ? doc.urls : [doc.startUrl]
  const entries: ScopeEntry[] = doc.progress.scope?.length ? doc.progress.scope : urls.map((url) => {
    const blocked = (doc.progress.blocked || []).find(b => b.url === url)
    const stuck = (doc.progress.stuck || []).find(b => b.url === url)
    const b = by.get(url)
    return { url, label: b?.label || KIND_LABEL[pageKind(url, [])] || 'Inventory', status: blocked ? 'blocked' : stuck ? 'stuck' : b ? 'done' : doc.progress.doneUrls?.includes(url) ? 'empty' : 'skipped', vehicles: b?.total || 0, resultPages: 0, advertised: doc.progress.advertisedByUrl?.[url] ?? null, note: blocked ? `The site refused result page ${blocked.page}` : '' } as ScopeEntry
  })
  const analysed = doc.progress.phase !== 'collecting'
  return entries.map((e) => {
    const b = by.get(e.url)
    return { url: e.url, label: b?.label || e.label || KIND_LABEL[pageKind(e.url, [])] || 'Inventory', status: e.status, statusText: SCOPE_WORD[e.status] || e.status, vehicles: analysed ? (b?.total || 0) : e.vehicles, ads: ads.get(e.url) || 0, resultPages: e.resultPages || 0, advertised: e.advertised ?? null, landedUrl: e.landedUrl || null, note: e.note || '', withoutReal: b?.withoutReal ?? 0, withoutRealPct: b?.withoutRealPct ?? null }
  })
}

/** What the dealer's lists say they have in total (sum over the inventory pages that showed a count). */
export function advertisedTotal(doc: ScanDoc): number | null {
  const by = doc.progress.advertisedByUrl || {}
  const n = Object.values(by).reduce((a, b) => a + (Number(b) || 0), 0)
  return n || doc.progress.advertised || null
}
function coverageText(doc: ScanDoc) {
  const adv = advertisedTotal(doc)
  const n = countable(doc.vehicles).length
  return adv && adv > n ? `checked ${n} of the ${adv} vehicles listed` : `checked ${n} vehicles`
}
const stripImage = (i: ImageInfo): ImageInfo => { const { bytes, thumb, ...rest } = i as any; return rest }
/** For the every-few-seconds heartbeat: without the fingerprint (it is stored once, when the photos are done). */
const lightImage = (i: ImageInfo): ImageInfo => { const { bytes, thumb, fp, ...rest } = i as any; return rest }

async function analyzePhotos(t: Tab, doc: ScanDoc, o: { setProgress: (p: Partial<ScanProgress>) => void, log: (s: string) => void, deadline: number, db?: Db | null }) {
  const images = new Map(doc.images.map(i => [i.id, i]))
  const byUrl = new Map<string, string>()
  for (const [id, info] of images) byUrl.set(info.url, id)
  for (const v of doc.vehicles) {
    const u = v.image?.url
    if (!u) continue
    let id = byUrl.get(u)
    if (!id) { id = `i${images.size + 1}`; images.set(id, { id, url: u, ok: false }); byUrl.set(u, id) }
    v.imageId = id
  }
  const todo = [...images.values()].filter(i => !i.hash && (!i.error || /^Not checked/.test(i.error)))
  for (const i of todo) delete i.error
  doc.images = [...images.values()]
  o.setProgress({ phase: 'analyzing', analyzed: 0, toAnalyze: todo.length, message: `Checking ${todo.length} photos…` })
  if (todo.length) {
    // A blank tab does the image maths (no page scripts, no cross-origin limits on our own bytes).
    const { targetId } = await t.conn.send('Target.createTarget', { url: 'about:blank' })
    const { sessionId: asid } = await t.conn.send('Target.attachToTarget', { targetId, flatten: true })
    let timedOut = false
    try {
      let done = 0
      const queue = [...todo]
      const plain = new Set<string>()
      const referer = doc.progress.pagesVisited[0] || doc.startUrl
      const worker = async () => {
        while (queue.length) {
          if (Date.now() > o.deadline) { timedOut = true; return }
          const batch = queue.splice(0, 4)
          const dl = await Promise.all(batch.map(async (img) => {
            const r = await downloadImage(img.url, referer, plain.has(img.id))
            if ('error' in r) { img.ok = false; img.error = r.error; return null }
            return { id: img.id, b64: r.b64, mime: r.mime, thumb: true }
          }))
          const items = dl.filter(Boolean) as { id: string, b64: string, mime: string }[]
          if (items.length) {
            const res = await t.conn.send('Runtime.evaluate', { expression: `(${ANALYZE_FN_JS})(${JSON.stringify(items)})`, returnByValue: true, awaitPromise: true }, asid, 60_000).catch((e: any) => { if (isBrowserGone(e)) throw e; return { result: { value: items.map(i => ({ id: i.id, ok: false, error: e.message })) } } })
            for (const a of (res?.result?.value || []) as any[]) {
              const img = images.get(a.id)
              if (!img) continue
              // Not readable in the modern format the site sent → ask once more for a plain JPEG / PNG.
              if (!a.ok && /decod/i.test(a.error || '') && !plain.has(img.id)) { plain.add(img.id); queue.push(img); done--; continue }
              Object.assign(img, a)
            }
          }
          done += batch.length
          doc.images = [...images.values()]
          o.setProgress({ analyzed: done, message: `Checking photos… ${done} of ${todo.length}` })
        }
      }
      await Promise.all([worker(), worker(), worker()])
    }
    finally { t.conn.send('Target.closeTarget', { targetId }).catch(() => {}) }
    if (timedOut) {
      const left = todo.filter(i => !i.hash && !i.error)
      for (const i of left) { i.ok = false; i.error = 'Not checked (time limit)' }
      o.log(`Time limit reached — ${left.length} photos judged by their web address and text only`)
    }
  }
  // AI photo check (Gemini): every photo, cached by fingerprint — instant for pictures seen before.
  try {
    const { visionCheck } = await import('./scanner-vision')
    // What the measurements already know goes to the AI with each picture.
    const notes = new Map<string, string>()
    const backdropOf = buildBackdrops(images)
    const perBackdrop = new Map<string, number>(), perImage = new Map<string, number>()
    for (const v of doc.vehicles) { if (!v.imageId) continue; perImage.set(v.imageId, (perImage.get(v.imageId) || 0) + 1); const b = backdropOf.get(v.imageId); if (b) perBackdrop.set(b, (perBackdrop.get(b) || 0) + 1) }
    for (const [id, b] of backdropOf) { const n = perBackdrop.get(b) || 0; if (n >= 4) notes.set(id, `the background of this image is identical, pixel for pixel, on ${n} listings of different vehicles (only the car differs)`) }
    for (const [id, n] of perImage) if (n >= 2 && !notes.has(id)) notes.set(id, `this exact image is the main image of ${n} different listings`)
    const r = await visionCheck(o.db || null, [...images.values()], doc.vehicles, { log: o.log, notes, deadline: Math.min(o.deadline, Date.now() + 200_000), onProgress: (d, n) => o.setProgress({ message: `AI photo check… ${d} of ${n}` }) })
    doc.progress.photoCheck = { provider: r.provider || null, checked: r.checked, cached: r.cached, failed: r.failed, off: r.off || '' }
  }
  catch (e: any) { o.log(`AI photo check skipped (${String(e?.message || e).slice(0, 100)})`); doc.progress.photoCheck = { provider: null, checked: 0, cached: 0, failed: 0, off: 'error' } }
  // The small copies made for the AI check are kept in memory a little longer: once the verdicts are in,
  // the ones of flagged listings become the evidence pictures (keepEvidencePictures); the rest is dropped.
  const thumbs: Map<string, string> = ((doc as any).__thumbs ||= new Map())
  for (const i of images.values()) { const t = (i as any).thumb; if (t) thumbs.set(i.id, t); delete (i as any).thumb }
  doc.images = [...images.values()].map(stripImage)
}

/** Listings whose picture is stored with the audit (the email gallery shows the first six). */
const GALLERY_PICTURES = 8
/** Vehicle key → stored picture id, for the leading evidence listings. Listings that share one image (a placeholder) share one stored file. */
async function evidencePictures(db: Db, doc: ScanDoc, picked: ScanVehicle[], prevAuditId: string | null) {
  const out = new Map<string, string>()
  const thumbs = doc.evidenceThumbs || {}
  const { ObjectId } = await import('mongodb')
  const { saveListingPicture, FILES_COLLECTION } = await import('./crm-files')
  // A corrected audit keeps the pictures it already has (same listing → same file), as long as the file still exists.
  const before = new Map<string, string>()
  if (prevAuditId && ObjectId.isValid(prevAuditId)) {
    const a = await db.collection('turboCleanCrmAudits').findOne({ _id: new ObjectId(prevAuditId) }, { projection: { examples: 1 } })
    const ids = (a?.examples || []).map((e: any) => e?.imageFileId).filter((x: any) => ObjectId.isValid(String(x)))
    const alive = ids.length ? new Set((await db.collection(FILES_COLLECTION).find({ _id: { $in: ids.map((x: string) => new ObjectId(x)) } }, { projection: { _id: 1 } }).toArray()).map(f => f._id.toString())) : new Set<string>()
    for (const e of a?.examples || []) if (e?.url && e?.imageFileId && alive.has(String(e.imageFileId))) before.set(e.url, String(e.imageFileId))
  }
  const byImage = new Map<string, string>()
  const imgById = new Map(doc.images.map(i => [i.id, i]))
  for (const v of picked) {
    const had = before.get(v.url)
    if (had) { out.set(v.key, had); if (v.imageId) byImage.set(v.imageId, had); continue }
    if (!v.imageId) continue
    let id = byImage.get(v.imageId) || null
    if (!id && thumbs[v.imageId]) {
      const img = imgById.get(v.imageId)
      if (img?.w && img?.h && (img.w < 80 || img.h < 60)) continue
      id = await saveListingPicture(db, { b64: thumbs[v.imageId]!, dealershipId: doc.dealershipId, sourceUrl: img?.url, w: img?.w, h: img?.h }).catch(() => null)
      if (id) byImage.set(v.imageId, id)
    }
    if (id) out.set(v.key, id)
  }
  return out
}

/** How many listing pictures a scan keeps as evidence (the email shows up to six; a review may change which ones). */
const EVIDENCE_PICTURES = 14
/** Listings without a real photo, strongest evidence first: pre-owned before new, "no photo" before stock images. */
function rankEvidence(doc: ScanDoc, cmap: Map<string, any>) {
  const without = countable(doc.vehicles).filter((v) => { const f = finalVerdict(v, cmap); return f === 'missing' || f === 'placeholder' || (doc.countStockAsMissing && f === 'stock') })
  const ranked = without.filter(v => v.url)
    .sort((a, b) => (Number(a.condition === 'new') - Number(b.condition === 'new')) || (Number(finalVerdict(a, cmap) === 'stock') - Number(finalVerdict(b, cmap) === 'stock')))
  return { without, ranked }
}
/**
 * After the verdicts: keep a small copy (≤ 384 px JPEG) of the photo each top flagged listing showed,
 * stored on the scan. Saving the audit turns them into the email's evidence pictures. Pictures of
 * everything else are discarded — nothing else from the dealer's site is kept.
 */
function keepEvidencePictures(doc: ScanDoc) {
  const thumbs: Map<string, string> | undefined = (doc as any).__thumbs
  delete (doc as any).__thumbs
  const cmap = new Map(doc.clusters.map(c => [c.id, c]))
  const keep: Record<string, string> = {}
  const had = doc.evidenceThumbs || {}
  for (const v of rankEvidence(doc, cmap).ranked) {
    if (Object.keys(keep).length >= EVIDENCE_PICTURES) break
    const id = v.imageId
    if (!id || keep[id]) continue
    const b64 = thumbs?.get(id) || had[id]
    if (b64 && b64.length < 200_000) keep[id] = b64
  }
  doc.evidenceThumbs = keep
}

async function reclassify(db: Db | null, doc: ScanDoc, log?: (s: string) => void) {
  let rules: Awaited<ReturnType<typeof listRules>> = []
  try { if (db) rules = await listRules(db) }
  catch (e: any) { log?.(`Saved image rules unavailable (${e?.message}) — using built-in checks only`) }
  const keep = new Map(doc.clusters.map(c => [c.hash, c.override]))
  const images = new Map(doc.images.map(i => [i.id, i]))
  const { clusters, ruleHits, softSite } = classify(doc.vehicles, images, rules)
  if (softSite) log?.(`${softSite} photos measure as soft — this list shows small, low-detail pictures throughout, so blur is not reported car by car`)
  for (const c of clusters) { const o = keep.get(c.hash); if (o) c.override = o }
  doc.clusters = clusters
  if (ruleHits.size && db) {
    const { ObjectId } = await import('mongodb')
    for (const [id, n] of ruleHits) if (ObjectId.isValid(id)) await db.collection(RULES_COLLECTION).updateOne({ _id: new ObjectId(id) }, { $inc: { hits: n }, $set: { lastHitAt: new Date().toISOString() } }).catch(() => {})
  }
}

// ───────────────────────── Review & save ─────────────────────────
/** Overrides from the review screen (per vehicle, per duplicate group) + the stock setting. */
export async function applyReview(db: Db, id: string, body: any) {
  const doc = await getScan(db, id)
  if (!hasResults(doc)) throw createError({ statusCode: 409, statusMessage: 'Wait for the scan to finish' })
  const ok = (v: any): Exclude<PhotoVerdict, 'review'> | null => (FINAL_VERDICTS as readonly string[]).includes(v) ? v : null
  /** Pictures whose correction is being taken back: what the scanner "learned" from it goes too. */
  const untaught = new Set<string>()
  const takeBack = (v: ScanVehicle) => { if ((v.override || v.listing) && v.imageId) untaught.add(v.imageId) }
  // "Reset my changes": every choice a person made on this crawl goes back to the scanner's own call.
  if (body?.reset === true) {
    for (const v of doc.vehicles) { takeBack(v); v.override = null; v.listing = null }
    for (const c of doc.clusters) { if (c.override) for (const id of c.imageIds) untaught.add(id); c.override = null }
  }
  if (Array.isArray(body?.vehicles)) {
    const set = new Map<string, any>(body.vehicles.map((x: any) => [String(x.key), x.verdict]))
    for (const v of doc.vehicles) if (set.has(v.key)) { const next = ok(set.get(v.key)); if (!next && v.override && v.imageId) untaught.add(v.imageId); v.override = next }
  }
  if (Array.isArray(body?.clusters)) {
    for (const x of body.clusters) { const c = doc.clusters.find(c => c.id === x.id); if (c) c.override = ok(x.verdict) }
  }
  // Corrections teach the AI cache too: the same picture on any future crawl gets this answer straight away.
  // (a few at a time — "select all → mark" can be hundreds of pictures)
  try {
    const { teachVision } = await import('./scanner-vision')
    const imgs = new Map(doc.images.map(i => [i.id, i]))
    const byKey = new Map(doc.vehicles.map(v => [v.key, v]))
    const jobs: (() => Promise<void>)[] = []
    const taught = new Set<string>()
    const teach = (im: ImageInfo | null | undefined, f: Exclude<PhotoVerdict, 'review'> | null) => { if (im && f && !taught.has(im.id)) { taught.add(im.id); jobs.push(() => teachVision(db, im, f)) } }
    for (const x of Array.isArray(body?.vehicles) ? body.vehicles : []) { const v = byKey.get(String(x.key)); teach(v?.imageId ? imgs.get(v.imageId) : null, ok(x.verdict)) }
    for (const x of Array.isArray(body?.clusters) ? body.clusters : []) {
      const c = doc.clusters.find(c => c.id === x.id); const f = ok(x.verdict)
      if (c && f) for (const id of c.imageIds) teach(imgs.get(id), f)
    }
    for (let i = 0; i < jobs.length; i += 16) await Promise.all(jobs.slice(i, i + 16).map(j => j().catch(() => {})))
  } catch {}
  // "This is an ad" / "This is a vehicle" — a person's call, remembered for that picture on every future crawl.
  if (Array.isArray(body?.listings)) {
    const imgs = new Map(doc.images.map(i => [i.id, i]))
    for (const x of body.listings) {
      const v = doc.vehicles.find(v => v.key === String(x?.key))
      if (!v) continue
      v.listing = x?.ad === true ? 'ad' : x?.ad === false ? 'vehicle' : null
      const im = v.imageId ? imgs.get(v.imageId) : null
      if (im && v.listing) { try { const { teachVision } = await import('./scanner-vision'); await teachVision(db, im, null, v.listing === 'ad') } catch {} }
    }
  }
  if (typeof body?.countStockAsMissing === 'boolean') doc.countStockAsMissing = body.countStockAsMissing
  // Taken-back corrections: forget them for future crawls, and where this crawl's own call already came from
  // such a correction (after "Check photos again"), judge the picture afresh.
  let judgeAgain = false
  if (untaught.size) {
    try {
      const { forgetTeaching } = await import('./scanner-vision')
      const gone = doc.images.filter(i => untaught.has(i.id))
      await forgetTeaching(db, gone)
      for (const i of gone) if (i.ai?.model === 'you') { delete i.ai; judgeAgain = true }
    } catch {}
  }
  if (body?.reapplyRules || judgeAgain) await reclassify(db, doc)
  // Any change after saving makes it a draft again until saved once more.
  if (doc.status === 'saved') doc.status = 'done'
  // Remember which audit these results came from: saving again corrects that audit (no duplicate).
  if (doc.auditId) doc.revisesAuditId = doc.auditId
  doc.auditId = null
  await db.collection(SCANS_COLLECTION).updateOne({ _id: doc._id }, { $set: { vehicles: doc.vehicles, clusters: doc.clusters, ...(judgeAgain ? { images: doc.images.map(stripImage) } : {}), countStockAsMissing: doc.countStockAsMissing, status: doc.status, auditId: null, revisesAuditId: doc.revisesAuditId || null } })
  return resultsOf(doc)
}

/**
 * "Check the photos again": download and judge every photo of a finished crawl afresh — same vehicles, no
 * visit to the dealer's list pages. Used after the photo checks improved (or the AI was off during the
 * crawl). A person's own choices on the crawl are kept; the result is a draft until it is saved again.
 */
export async function recheckPhotos(db: Db, id: string) {
  const doc = await getScan(db, id)
  if (!hasResults(doc)) throw createError({ statusCode: 409, statusMessage: 'Wait for the scan to finish' })
  const t0 = Date.now()
  const log = (text: string) => { doc.log = [...(doc.log || []), { at: new Date().toISOString(), text }].slice(-60) }
  const before = summarize(doc.vehicles, doc.clusters, { countStockAsMissing: doc.countStockAsMissing })
  log('Checking the photos again (no new crawl)…')
  // Forget what was measured before: every picture is downloaded, measured and looked at again.
  doc.images = doc.images.map(i => ({ id: i.id, url: i.url, ok: false }))
  const t = await openTab()
  try {
    await analyzePhotos(t, doc, { setProgress: (p) => { Object.assign(doc.progress, { analyzed: p.analyzed ?? doc.progress.analyzed, toAnalyze: p.toAnalyze ?? doc.progress.toAnalyze }) }, log, deadline: t0 + Math.min(budgetMs() * 0.7, 420_000), db })
  }
  finally { await closeTab(t) }
  await reclassify(db, doc, log)
  keepEvidencePictures(doc)
  refreshScopeCounts(doc)
  const sum = summarize(doc.vehicles, doc.clusters, { countStockAsMissing: doc.countStockAsMissing })
  log(`Photos checked again in ${Math.round((Date.now() - t0) / 1000)}s — ${sum.withoutReal} of ${sum.total} without a real photo (was ${before.withoutReal})`)
  const unreliable = unreliableResult(doc.vehicles, sum)
  doc.progress.unreliable = unreliable || null
  // A draft again until saved; saving corrects the audit these results came from (no second audit).
  if (doc.status === 'saved') doc.status = 'done'
  if (doc.auditId) doc.revisesAuditId = doc.auditId
  doc.auditId = null
  Object.assign(doc.progress, { phase: doc.status === 'stopped' ? 'stopped' : 'done', message: `${sum.total} vehicles · ${sum.withoutReal} without a real photo (${sum.withoutRealPct ?? 0}%)` })
  await db.collection(SCANS_COLLECTION).updateOne({ _id: doc._id }, { $set: { vehicles: doc.vehicles, images: doc.images.map(stripImage), clusters: doc.clusters, evidenceThumbs: doc.evidenceThumbs || {}, progress: doc.progress, log: doc.log, status: doc.status, auditId: null, revisesAuditId: doc.revisesAuditId || null, heartbeatAt: new Date().toISOString() } })
  return { ...resultsOf(doc), recheck: { before: { withoutReal: before.withoutReal, by: before.by }, after: { withoutReal: sum.withoutReal, by: sum.by }, seconds: Math.round((Date.now() - t0) / 1000) } }
}

/** Save the scan to the CRM as an automated inventory audit (no screenshots or images kept). */
/** Which crawl page a vehicle belongs to (older scans: matched by address). */
function listKey(v: ScanVehicle, doc: ScanDoc) {
  if (v.listUrl) return v.listUrl
  const urls = doc.urls?.length ? doc.urls : [doc.startUrl]
  if (urls.length === 1) return urls[0]!
  const path = (u: string) => { try { const x = new URL(u); return x.hostname + x.pathname.replace(/\/(index\.html?)?$/, '') } catch { return u } }
  const src = path(v.sourceUrl || '')
  return urls.find(u => src.startsWith(path(u))) || urls[0]!
}
const KIND_LABEL: Record<string, string> = { used: 'Pre-owned inventory', certified: 'Certified pre-owned', new: 'New inventory', all: 'All inventory' }
/** "/used-inventory/index.htm" → used; else the cars' own condition decides. */
function pageKind(url: string, vs: ScanVehicle[]) {
  // Path first ("/used-vehicles/?type=Certified Used" is the pre-owned page), then the query.
  const parts = (() => { try { const x = new URL(url); return [x.pathname.toLowerCase(), decodeURIComponent(x.search).toLowerCase()] } catch { return [url.toLowerCase()] } })()
  for (const u of parts) {
    if (/certified|cpo/.test(u)) return 'certified'
    if (/used|pre-?owned|preowned|searchused|second/.test(u)) return 'used'
    if (/\bnew\b|new-|\/new|searchnew|type=new|condition=new/.test(u)) return 'new'
  }
  const n: Record<string, number> = {}
  for (const v of vs) if (v.condition) n[v.condition] = (n[v.condition] || 0) + 1
  const top = Object.entries(n).sort((a, b) => b[1] - a[1])[0]
  return top && top[1] / Math.max(1, vs.length) >= 0.8 ? top[0] : 'all'
}
/** Per crawl page: how many vehicles and how many without a real photo — the report and emails group by this. */
export function pageBreakdown(doc: ScanDoc, d: any, cmap: Map<string, any>) {
  const groups = new Map<string, ScanVehicle[]>()
  for (const v of countable(doc.vehicles)) { const k = listKey(v, doc); groups.set(k, [...(groups.get(k) || []), v]) }
  const saved = new Map<string, string>((Array.isArray(d?.scanPages) ? d.scanPages : []).map((p: any) => [String(p?.url || '').replace(/\/$/, ''), String(p?.label || '')]))
  const order = doc.urls?.length ? doc.urls : [doc.startUrl]
  // The label given when the crawl started (the saved scan page's own name) beats a guess from the address.
  for (const e of doc.progress.scope || []) { const k = e.url.replace(/\/$/, ''); if (e.label && !saved.get(k)) saved.set(k, e.label) }
  return [...groups.entries()]
    .sort((a, b) => (order.indexOf(a[0]) + 1 || 99) - (order.indexOf(b[0]) + 1 || 99))
    .map(([url, vs]) => {
      const by = { real: 0, placeholder: 0, stock: 0, missing: 0, blurry: 0 }
      for (const v of vs) by[finalVerdict(v, cmap)]++
      const withoutReal = by.missing + by.placeholder + (doc.countStockAsMissing ? by.stock : 0)
      const kind = pageKind(url, vs)
      const label = saved.get(url.replace(/\/$/, '')) || KIND_LABEL[kind] || 'Inventory'
      return { url, label, kind, total: vs.length, withoutReal, withoutRealPct: vs.length ? Math.round((withoutReal / vs.length) * 1000) / 10 : null, ...by }
    })
}

export async function saveScan(db: Db, id: string, actor: SessionActor) {
  const doc = await getScan(db, id)
  if (!hasResults(doc)) throw createError({ statusCode: 409, statusMessage: 'Wait for the scan to finish' })
  const d = await loadDealership(db, doc.dealershipId)
  const sum = summarize(doc.vehicles, doc.clusters, { countStockAsMissing: doc.countStockAsMissing })
  const unreliable = unreliableResult(doc.vehicles, sum)
  if (unreliable) throw createError({ statusCode: 409, statusMessage: 'This crawl cannot be saved', message: unreliable })
  const cmap = new Map(doc.clusters.map(c => [c.id, c]))
  const { ranked } = rankEvidence(doc, cmap)
  const pages = doc.progress.pagesVisited
  const parts = [
    `Inventory Scanner: ${sum.total} vehicles on ${pages.length} page${pages.length === 1 ? '' : 's'}${doc.progress.advertised ? ` (site advertises ${doc.progress.advertised})` : ''}.`,
    `${sum.by.real + sum.by.blurry} real photos · ${sum.by.missing + sum.by.placeholder} no photo (${sum.by.placeholder} showing a placeholder image such as “photos unavailable”, ${sum.by.missing} with no image) · ${sum.by.stock} stock images${doc.countStockAsMissing ? ' (counted as no photo)' : ' (counted as photos)'}.`,
  ]
  if (sum.by.blurry) parts.push(`Photo quality: ${sum.by.blurry} of the real photos ${sum.by.blurry === 1 ? 'is' : 'are'} blurry (out of focus / low resolution) — listed separately, not counted as missing.`)
  if (doc.progress.photoCheck && !doc.progress.photoCheck.provider && doc.progress.photoCheck.off) parts.push('Photos were judged by the built-in checks only (the AI photo check was not running).')
  const adv = advertisedTotal(doc)
  const blockedN = (doc.progress.blocked || []).length
  if (adv && adv > sum.total) parts.push(`Coverage: checked ${sum.total} of the ${adv} vehicles the site lists${blockedN ? ` — the site's bot protection refused ${blockedN} result page${blockedN === 1 ? '' : 's'}` : ''}. Percentages are of the vehicles checked.`)
  const byPage = pageBreakdown(doc, d, cmap)
  if (byPage.length > 1) parts.push(`By crawl page: ${byPage.map(p => `${p.label} — ${p.total} vehicles, ${p.withoutReal} without a real photo`).join(' · ')}.`)
  const scope = scopeReport(doc, cmap)
  parts.push(`Scope: ${scope.length} saved scan page${scope.length === 1 ? '' : 's'}, nothing else on the site — ${scope.map(e => `${e.label} (${e.statusText}${e.vehicles ? `, ${e.vehicles} vehicles` : ''}${e.resultPages > 1 ? `, ${e.resultPages} result pages` : ''})`).join(' · ')}.`)
  // Used cars first, then "No photo" before stock images — the strongest evidence leads; spread across the crawl pages.
  const perPage = byPage.length > 1 ? Math.max(4, Math.floor(40 / byPage.length)) : 40
  const taken = new Map<string, number>()
  const picked = ranked.filter((v) => { const k = listKey(v, doc); const n = taken.get(k) || 0; if (n >= perPage) return false; taken.set(k, n + 1); return true }).slice(0, 40)
  const { recordAudit, reviseAudit } = await import('./crm-audit')
  // Already saved (e.g. a batch crawl) → the review corrects that audit instead of adding a second one.
  const prevAudit = doc.auditId || doc.revisesAuditId || null
  // Evidence pictures for the email: our own small copy of the photo each leading listing showed.
  const pictures = await evidencePictures(db, doc, picked.slice(0, GALLERY_PICTURES), prevAudit ? String(prevAudit) : null).catch(() => new Map<string, string>())
  const imgById = new Map(doc.images.map(i => [i.id, i]))
  const pictureOf = (v: ScanVehicle) => {
    const img = v.imageId ? imgById.get(v.imageId) : null
    // A tracking pixel or a tiny spacer is not a picture — the listing simply shows no photo.
    if (img?.w && img?.h && (img.w < 80 || img.h < 60)) return {}
    const fileId = pictures.get(v.key)
    const url = v.image?.url || ''
    return { ...(fileId ? { imageFileId: fileId } : {}), ...(/^https:\/\//i.test(url) ? { imageUrl: url } : {}), ...(img?.w && img?.h ? { imageW: img.w, imageH: img.h } : {}) }
  }
  const audit = await (prevAudit ? (body: any, a: any) => reviseAudit(db, d, String(prevAudit), body, a) : (body: any, a: any) => recordAudit(db, d, body, a))({
    ...sum.counts,
    source: 'automated',
    inventoryUrl: doc.urls?.[0] || pages[0] || doc.startUrl,
    pages: byPage,
    coverage: { checked: sum.total, advertised: adv, blockedPages: blockedN },
    scope: scope.map(e => ({ url: e.url, label: e.label, status: e.status, vehicles: e.vehicles, resultPages: e.resultPages, advertised: e.advertised, note: e.note })),
    examples: picked.map((v) => { const f = finalVerdict(v, cmap); return { url: v.url, label: `${v.title}${v.stock ? ` #${v.stock}` : ''} — ${VERDICT_LABEL[f]}`, title: v.title, stock: v.stock, price: v.price, condition: v.condition, verdict: f, listUrl: listKey(v, doc), ...pictureOf(v) } }),
    photoBreakdown: { real: sum.by.real, placeholder: sum.by.placeholder, missing: sum.by.missing, stock: sum.by.stock, blurry: sum.by.blurry, countStockAsMissing: doc.countStockAsMissing },
    // Blurry photos are their own finding (never part of "missing photos"): the first ones, pre-owned first.
    blurryExamples: countable(doc.vehicles).filter(v => finalVerdict(v, cmap) === 'blurry' && v.url)
      .sort((a, b) => Number(a.condition === 'new') - Number(b.condition === 'new')).slice(0, 24)
      .map(v => ({ url: v.url, title: v.title, stock: v.stock, price: v.price, condition: v.condition, listUrl: listKey(v, doc), ...(/^https:\/\//i.test(v.image?.url || '') ? { imageUrl: v.image!.url } : {}) })),
    merchandisingIssues: [
      ...(sum.by.missing + sum.by.placeholder ? ['Vehicles listed with no photos (placeholder / “photos unavailable”)'] : []),
      ...(sum.by.stock ? ['Stock images instead of real photos'] : []),
      ...(sum.by.blurry ? ['Blurry / low-quality main photos'] : []),
    ],
    notes: parts.join('\n'),
    screenshotFileId: null,
    collector: { name: 'ZRZ Inventory Scanner', version: ENGINE_VERSION, runId: String(doc._id) },
  }, actor)
  // Pictures nothing shows any more (an older audit of this dealership, never emailed) are removed.
  try {
    const { pruneListingPictures } = await import('./crm-files')
    await pruneListingPictures(db, doc.dealershipId, [...new Set(pictures.values())])
  } catch {}
  // A batch crawl corrected after review: the batch (and its email step) shows the corrected numbers.
  if (doc.batchId && prevAudit) {
    const { updateBatchItem } = await import('./scanner-batch')
    await updateBatchItem(db, doc.batchId, doc.dealershipId, { summary: batchSummary(doc, sum), auditId: audit?.id || null }).catch(() => {})
  }
  await db.collection(SCANS_COLLECTION).updateOne({ _id: doc._id }, { $set: { status: 'saved', auditId: audit?.id || null, summary: sum, savedAt: new Date().toISOString(), savedBy: { id: actor.id, name: actor.name } } })
  try {
    const { logEventRun } = await import('./automation')
    await logEventRun(db, 'count_inventory', `${d.name}: ${sum.total} vehicles scanned, ${sum.withoutReal} without a real photo (${sum.withoutRealPct ?? 0}%)`, { vehicles: sum.total, withoutReal: sum.withoutReal }, [{ dealershipId: doc.dealershipId, name: d.name }])
  } catch {}
  return { audit, summary: sum }
}

/** Used on server shutdown / dev reload: no Chromium may outlive the server. */
export async function closeAllScannerSessions() {
  if (pool.idleTimer) clearTimeout(pool.idleTimer)
  pool.browser = null; pool.tabs = 0
  await Promise.all([...live].map(b => b.close().catch(() => {})))
  live.clear()
}
