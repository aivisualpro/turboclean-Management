<script setup lang="ts">
import { RefreshCw, Loader2, Trophy, CalendarCheck, Store } from 'lucide-vue-next'
import { toast } from 'vue-sonner'
import { endOfDay, endOfMonth, endOfQuarter, endOfWeek, format, parseISO, startOfDay, startOfMonth, startOfQuarter, startOfWeek } from 'date-fns'
import { money } from '~/composables/useCrmWon'
import { localDay } from '~/composables/useCrmDealerships'
import type { CrmGoalRow } from '~/composables/useCrmGoals'

definePageMeta({ layout: 'crm', crmScreen: true })

/**
 * Main CRM dashboard — what was done, how far new dealerships got, what it earned, for a chosen period.
 * Every number has an "i" that says exactly what it counts. "Researched for the first time" is one
 * group used in three places (Activity, funnel start, funnel's Researched row), so they always match.
 */
const { setHeader } = usePageHeader()
setHeader({ title: 'Reports', icon: 'i-lucide-layout-dashboard' })
const { isActionAllowed } = usePermissions()
const canEditGoals = computed(() => isActionAllowed('crm_dealership', 'Edit'))

const RANGES = [{ key: 'today', label: 'Today' }, { key: 'week', label: 'This week' }, { key: 'month', label: 'This month' }, { key: 'quarter', label: 'This quarter' }, { key: 'custom', label: 'Custom' }] as const
const range = useLocalStorage<string>('crm-dash-range', 'week')
const customFrom = useLocalStorage<string>('crm-dash-from', localDay(startOfMonth(new Date())))
const customTo = useLocalStorage<string>('crm-dash-to', localDay(new Date()))
const scope = useLocalStorage<string>('crm-dash-scope', 'all')
const funnelMode = useLocalStorage<'cohort' | 'period'>('crm-dash-funnel', 'cohort')
const users = useState<{ id: string, name: string }[]>('crm-people', () => [])

const window_ = computed(() => {
  const now = new Date()
  // Whole periods (this week = Mon–Sun), so goals are for the full week / month / quarter.
  let a: Date, b: Date
  switch (range.value) {
    case 'today': a = startOfDay(now); b = endOfDay(now); break
    case 'month': a = startOfMonth(now); b = endOfMonth(now); break
    case 'quarter': a = startOfQuarter(now); b = endOfQuarter(now); break
    case 'custom': a = startOfDay(parseISO(customFrom.value || localDay(now))); b = endOfDay(parseISO(customTo.value || localDay(now))); break
    default: a = startOfWeek(now, { weekStartsOn: 1 }); b = endOfWeek(now, { weekStartsOn: 1 })
  }
  if (b < a) b = endOfDay(a)
  return { from: localDay(a), to: localDay(b), fromTs: a.toISOString(), toTs: b.toISOString() }
})
const label = computed(() => window_.value.from === window_.value.to ? format(parseISO(window_.value.from), 'EEE, MMM d, yyyy') : `${format(parseISO(window_.value.from), 'MMM d')} – ${format(parseISO(window_.value.to), 'MMM d, yyyy')}`)
/** Who the numbers are about, when one person is picked. */
const person = computed(() => scope.value === 'all' ? '' : scope.value === 'mine' ? 'you' : (users.value.find(u => u.id === scope.value)?.name || 'this person'))

const data = ref<any>(null)
/** Emails, calls and visits side by side come from the analytics report, for the same days and person. */
const channels = ref<any[] | null>(null)
const failed = ref(false)
const loading = ref(false)
async function load(quiet = true) {
  loading.value = true; failed.value = false
  $fetch<any>('/api/crm/analytics', { query: { from: window_.value.from, to: window_.value.to, scope: scope.value, dimension: 'leadSource', emailDimension: 'template' } }).then(r => { channels.value = r?.channels || null }).catch(() => { channels.value = null })
  try {
    data.value = await $fetch('/api/crm/dashboard', { query: { ...window_.value, scope: scope.value } })
    if (!quiet) toast.success('Up to date')
  } catch (e: any) { failed.value = true; toast.error(e?.data?.statusMessage || 'The report did not load') } finally { loading.value = false }
}
// The period and person are remembered in this browser, so the page is drawn and loaded in the browser only
// (the server can't see them — drawing it there first showed the wrong period for a moment).
onMounted(() => watch([window_, scope], () => load(), { immediate: true }))

const d = computed(() => data.value)
const fmt = (v: number | null | undefined, suffix = '') => v == null ? '—' : `${v.toLocaleString()}${suffix}`
const firstTimeSplit = (total: number, first: number | undefined) => first == null ? '' : `${first.toLocaleString()} first time · ${(total - first).toLocaleString()} again`

interface Tile { key?: string, label: string, value: string, unit?: string, hint: string, sub?: string, subTone?: 'warn', to?: string, toLabel?: string, tone?: 'good' }
const activityTiles = computed<Tile[]>(() => {
  const a = d.value?.activity
  if (!a) return []
  return [
    { key: 'researched', label: 'Dealers researched', value: fmt(a.researched), sub: firstTimeSplit(a.researched, a.newlyResearched),
      hint: 'Dealerships worked on in this period: research logged, an inventory audit (by hand or an automatic scan), or moved to Researched.\n\nFirst time = never researched before. These are the dealerships the funnel below starts with.\nAgain = researched before and worked on again now.\n\nOnly dealerships still in the CRM count (not archived or merged).' },
    { key: 'contacted', label: 'Dealers reached', value: fmt(a.contacted), sub: firstTimeSplit(a.contacted, a.newlyContacted),
      hint: 'How many different dealerships you reached in this period, by email, call, text, walk-in or follow-up. Each dealership counts once, however many times you reached it.\n\nNot the same as Calls: Calls counts every call. Call one dealership 3 times = 3 calls, 1 dealership reached.\n\nFirst time = never reached before.\nAgain = reached before and reached again now.' },
    { key: 'emails', label: 'Emails sent', value: fmt(a.emails), hint: 'Every email sent in this period. One dealership can get several.' },
    { key: 'calls', label: 'Calls', value: fmt(a.calls), sub: `${fmt(a.connectedCalls)} connected`, hint: 'Calls, voicemails and texts logged in this period.\nConnected = you actually spoke to someone.' },
    { key: 'walkIns', label: 'Walk-ins', value: fmt(a.walkIns), hint: 'In-person visits logged in this period.' },
    { key: 'followUps', label: 'Follow-ups', value: fmt(a.followUps), hint: 'Follow-ups logged in this period.' },
    { key: 'conversations', label: 'Conversations', value: fmt(a.conversations), hint: 'Real two-way conversations: connected calls plus conversations logged.' },
    { key: 'meetingsHeld', label: 'Meetings held', value: fmt(a.meetingsHeld), sub: `${fmt(a.meetingsScheduled)} booked`, hint: 'Meetings that took place in this period.\nBooked = meetings scheduled in this period (they may happen later).' },
  ]
})
const resultTiles = computed<Tile[]>(() => {
  const r = d.value?.results
  if (!r) return []
  return [
    { label: 'First meetings', value: fmt(r.meetingsGenerated), hint: 'Dealerships that got their first meeting (booked or held) in this period.' },
    { label: 'First proposals', value: fmt(r.proposalsGenerated), hint: 'Dealerships sent their first proposal in this period.' },
    { label: 'Deals won', value: fmt(r.won), sub: r.wonWithoutDetails ? `+${r.wonWithoutDetails} won without deal details` : undefined, subTone: 'warn', hint: 'Deals marked won in this period.\n\nWon without deal details = marked Won but the deal value was never filled in, so it is not in the revenue.' },
    { label: 'Deals lost', value: fmt(r.lost), hint: 'Deals marked lost in this period (re-opened ones are not counted).' },
    { label: 'Won, each month', value: money(r.monthlyRevenueWon), hint: 'Monthly value of the deals won in this period.' },
    { label: 'Won, each year', value: money(r.annualRevenueWon), tone: 'good', hint: 'The same deals\' value over a full year (monthly × 12, or the yearly figure entered on the deal).' },
  ]
})
const efficiencyTiles = computed<Tile[]>(() => {
  const e = d.value?.efficiency
  if (!e) return []
  return [
    { label: 'Hours logged', value: fmt(e.hours), to: '/crm/new/time', toLabel: 'Time & ROI', hint: 'Time logged on the Time page in this period.' },
    { label: 'Meetings per 100 reached', value: fmt(e.meetingsPer100Contacted), sub: `${fmt(e.contacted)} dealers reached`, hint: 'New meetings ÷ dealerships reached, × 100.\nExample: 5 = one meeting for every 20 dealerships reached.' },
    { label: 'Wins per 100 reached', value: fmt(e.wonPer100Contacted), hint: 'Accounts won ÷ dealerships reached, × 100.' },
    { label: 'Hours per meeting', value: fmt(e.hoursPerMeeting), hint: 'Hours prospecting ÷ new meetings.' },
    { label: 'Hours per deal won', value: fmt(e.hoursPerAccount), hint: 'Hours prospecting ÷ accounts won.' },
    { label: 'Won per hour', value: e.annualRevenuePerHour == null ? '—' : money(e.annualRevenuePerHour), tone: 'good', hint: 'Yearly revenue won ÷ hours prospecting.' },
  ]
})

// ─── Goals ───
const goals = computed(() => d.value?.goals)
/** The goal for an Activity tile in this period (only when there is one). */
const goalOf = (key?: string): CrmGoalRow | null => {
  const r = key && goals.value?.active ? goals.value.metrics?.[key] : null
  return r && r.goal > 0 ? r : null
}
const goalTitle = (r: CrmGoalRow) => `Goal for this period: ${r.goal.toLocaleString()}` + (r.pacePct != null ? ` · due by now: ${Math.round(r.goalToDate).toLocaleString()}` : '') + (r.needed ? ` · ${r.needed.toLocaleString()} still to do${r.perDay ? ` (≈ ${r.perDay} a day)` : ''}` : ' · done')

// ─── Funnel ───
const funnel = computed<any[]>(() => d.value?.funnel?.[funnelMode.value] || [])
const funnelMax = computed(() => Math.max(1, ...funnel.value.map((r: any) => r.count)))
const startCount = computed(() => funnel.value[0]?.count ?? 0)
const funnelTitle = (r: any, i: number) => {
  if (funnelMode.value !== 'cohort' || !i) return `${r.label}: ${r.count.toLocaleString()} dealerships`
  const prev = funnel.value[i - 1]
  return `${r.count.toLocaleString()} of the ${prev.count.toLocaleString()} that got to ${prev.label} moved on to ${r.label}` + (r.ofFirst != null ? ` (${r.ofFirst}% of all ${startCount.value.toLocaleString()} researched)` : '')
}

// ─── Outreach chart ───
const series = computed<any[]>(() => d.value?.series || [])
const showChart = computed(() => (d.value?.range?.days ?? 1) > 1 && series.value.length > 1)
const seriesTotal = computed(() => series.value.reduce((n, s) => n + s.total, 0))
const seriesMax = computed(() => Math.max(1, ...series.value.map((s: any) => s.total)))
const PARTS = [
  { key: 'emails', label: 'Emails', c: 'var(--c-blue)' },
  { key: 'calls', label: 'Calls', c: 'var(--c-navy2)' },
  { key: 'visits', label: 'Walk-ins', c: 'var(--c-mintink, #12876A)' },
  { key: 'other', label: 'Follow-ups and other', c: 'var(--c-past)' },
] as const
const bucketLabel = (s: any, long = false) => d.value?.range.bucket === 'week' ? `${long ? 'Week of ' : ''}${format(parseISO(s.key), 'MMM d')}` : format(parseISO(s.key), long ? 'EEE, MMM d' : 'MMM d')
const seriesTitle = (s: any) => `${bucketLabel(s, true)}: ${s.total} touch${s.total === 1 ? '' : 'es'}\nEmails ${s.emails} · Calls ${s.calls} · Walk-ins ${s.visits} · Follow-ups & other ${s.other}`
/** Date labels under the bars: about eight of them, always including the last one. */
const labelEvery = computed(() => Math.max(1, Math.ceil(series.value.length / 8)))
const showLabel = (i: number) => i === series.value.length - 1 || (i % labelEvery.value === 0 && series.value.length - 1 - i >= labelEvery.value / 2)

// ─── The plain answer on top ───
const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : more}`
const answer = computed(() => {
  const a = d.value?.activity; const r = d.value?.results
  if (!a || !r) return null
  const who = person.value ? person.value[0]!.toUpperCase() + person.value.slice(1) : 'The team'
  const title = r.won ? `${many(r.won, 'deal')} won${r.monthlyRevenueWon ? `, worth ${money(r.monthlyRevenueWon)} a month` : ''}` : r.meetingsGenerated ? `${many(r.meetingsGenerated, 'dealer')} agreed to a first meeting` : a.contacted ? `${who} reached ${many(a.contacted, 'dealer')}` : 'Nothing logged in this period yet'
  const bits = [`${many(a.contacted, 'dealer')} reached`, `${many(a.conversations, 'real conversation')}`, `${many(r.meetingsGenerated, 'first meeting')}`, r.lost ? `${many(r.lost, 'deal')} lost` : ''].filter(Boolean)
  return { title, text: a.contacted || r.won ? `${bits.join(', ')}.` : 'Log a call, an email or a visit and it shows here.', good: r.won > 0, icon: r.won ? Trophy : r.meetingsGenerated ? CalendarCheck : Store }
})
const top = computed(() => [activityTiles.value[1], activityTiles.value[6], resultTiles.value[0], resultTiles.value[2]].filter(Boolean) as Tile[])
const rest = computed(() => activityTiles.value.filter((_, i) => ![1, 6].includes(i)))
const GOAL_WORD: Record<string, string> = { good: 'is-good', warn: 'is-warn', bad: 'is-bad' }
const goalTone = (r: CrmGoalRow) => GOAL_WORD[r.status === 'behind' ? 'warn' : ['at-risk', 'missed'].includes(r.status) ? 'bad' : 'good']
const CHANNEL: Record<string, string> = { email: 'Email', call: 'Phone', visit: 'Walk-in' }
const bestWay = computed(() => { const c = [...(channels.value || [])].sort((a, b) => b.meetings - a.meetings); return c[0]?.meetings ? (c[1]?.meetings === c[0].meetings ? '' : CHANNEL[c[0].key]) : '' })
const moreOpen = useLocalStorage<boolean>('crm-dash-all', false)
</script>

<template>
  <div class="c-page">
    <CrmNewReportsHead lead="What you did, and what it brought in">
      <template #action><button type="button" class="c-btn is-line !px-3" aria-label="Load again" :disabled="loading" @click="load(false)"><RefreshCw class="size-[18px]" :class="loading && 'animate-spin'" /></button></template>
      <ClientOnly><CrmNewPeriod v-model="range" v-model:from="customFrom" v-model:to="customTo" :ranges="RANGES" /><CrmNewPeople v-model="scope" /><span class="c-mid">{{ label }}</span></ClientOnly>
    </CrmNewReportsHead>
    <ClientOnly>
      <div v-if="failed && !d" class="c-card c-empty" role="alert"><h2 class="c-h2">The report did not load</h2><p>Check your connection, then try again.</p><button type="button" class="c-btn is-line" @click="load()">Try again</button></div>
      <div v-else-if="!d" class="c-empty" role="status"><Loader2 class="size-6 animate-spin" /><p>Adding up the numbers</p></div>
      <div v-else class="c-stack" :class="loading && 'opacity-60'">
        <section v-if="answer" class="c-card c-answer" :class="answer.good && 'is-good'" data-testid="answer"><span><component :is="answer.icon" class="size-6" :stroke-width="1.75" /></span><div><h2>{{ answer.title }}</h2><p>{{ answer.text }}</p></div></section>

        <div class="c-nums">
          <div v-for="t in top" :key="t.label" class="c-card" :data-testid="`tile-${t.label}`"><b>{{ t.value }}</b><span class="db-l">{{ t.label }}<CrmHint :text="t.hint" :label="t.label" /></span><small v-if="t.sub" :class="t.subTone === 'warn' && 'c-warn'">{{ t.sub }}</small>
            <div v-if="goalOf(t.key)" class="db-goal" :title="goalTitle(goalOf(t.key)!)"><i :class="goalTone(goalOf(t.key)!)" :style="{ width: `${Math.min(100, goalOf(t.key)!.pct ?? 0)}%` }" /><small>{{ goalOf(t.key)!.pct }}% of the goal of {{ goalOf(t.key)!.goal.toLocaleString() }}</small></div>
          </div>
        </div>
        <p v-if="person" class="c-mute -mt-2" data-testid="person-note">The work is what {{ person }} logged. Meetings, deals and steps are the dealers {{ person === 'you' ? 'you own' : `${person} owns` }}.</p>

        <section v-if="channels?.length" class="c-card">
          <div class="c-cardhead"><div><h2 class="c-h2">{{ bestWay ? `${bestWay} gets you the most meetings` : 'What gets you meetings' }}</h2><p class="c-mid">A meeting or a deal counts for the last thing you did before the first meeting.</p></div><NuxtLink to="/crm/new/analytics" class="c-link">See what works</NuxtLink></div>
          <div class="c-tablewrap"><table class="c-table table-plain is-cards"><thead><tr><th>How</th><th class="is-num">Times</th><th class="is-num">Dealers reached</th><th class="is-num">Meetings</th><th class="is-num">Deals won</th><th class="is-num">Hours</th></tr></thead>
            <tbody><tr v-for="c in channels" :key="c.key"><td class="is-name">{{ CHANNEL[c.key] || c.label }}</td><td class="is-num" data-l="Times">{{ c.touches }}</td><td class="is-num" data-l="Dealers reached">{{ c.dealerships }}</td><td class="is-num" data-l="Meetings"><b class="font-semibold">{{ c.meetings }}</b></td><td class="is-num" data-l="Deals won">{{ c.wins }}</td><td class="is-num" data-l="Hours">{{ c.hours }}</td></tr></tbody></table></div>
        </section>

        <section class="c-card c-pad" data-testid="funnel">
          <div class="db-head"><div><h2 class="c-h2">How far dealers got</h2>
            <p v-if="funnelMode === 'cohort'" class="c-mid">{{ many(startCount, 'dealer') }} researched for the first time in this period, and where they are now.</p><p v-else class="c-mid">Every dealer that reached a step for the first time in this period, also ones you found earlier.</p></div>
            <div class="c-pick"><button type="button" :aria-pressed="funnelMode === 'cohort'" @click="funnelMode = 'cohort'">New dealers</button><button type="button" :aria-pressed="funnelMode === 'period'" @click="funnelMode = 'period'">All dealers</button></div></div>
          <ul class="c-hbars is-pct"><li v-for="(r, i) in funnel" :key="r.key" :class="!i && 'is-top'" :title="funnelTitle(r, i)" :data-step="r.key"><span>{{ r.label }}</span><span class="is-track"><i :style="{ width: `${Math.max(r.count ? 2 : 0, (r.count / funnelMax) * 100)}%` }" /></span><span class="is-val">{{ r.count.toLocaleString() }} <small v-if="funnelMode === 'cohort' && i">{{ r.ofPrevious == null ? '' : `${r.ofPrevious}%` }}</small></span></li></ul>
          <p class="c-mute mt-4">{{ funnelMode === 'cohort' ? 'The percentage is the share of the step above that came this far. Reaching a later step counts the earlier ones too.' : 'No percentages here, because each step can hold different dealers.' }}</p>
        </section>

        <section v-if="showChart" class="c-card c-pad" data-testid="outreach-chart">
          <div class="db-head"><div><h2 class="c-h2">Emails, calls and visits each {{ d.range.bucket }}</h2><p class="c-mid">{{ seriesTotal.toLocaleString() }} in total</p></div><div class="db-keys"><span v-for="p in PARTS" :key="p.key"><i :style="{ background: p.c }" />{{ p.label }}</span></div></div>
          <p v-if="!seriesTotal" class="c-mid py-6 text-center">No emails, calls or walk-ins logged in this period.</p>
          <template v-else>
            <div class="db-bars"><div v-for="s in series" :key="s.key" :title="seriesTitle(s)" :data-total="s.total"><small v-if="s.total && series.length <= 31">{{ s.total }}</small><div :style="{ height: `${(s.total / seriesMax) * 82}%` }"><i v-for="p in PARTS" :key="p.key" :style="{ background: p.c, height: s.total ? `${(s[p.key] / s.total) * 100}%` : '0' }" /></div></div></div>
            <div class="db-days"><small v-for="(s, i) in series" :key="s.key"><template v-if="showLabel(i)">{{ bucketLabel(s) }}</template></small></div>
          </template>
        </section>

        <section class="c-card c-pad" data-testid="results">
          <h2 class="c-h2">{{ money(d.results.pipeline.weightedAnnualValue) }} a year is likely from open deals</h2>
          <p class="c-mid mb-4">{{ many(d.results.pipeline.deals, 'open deal') }} right now, {{ money(d.results.pipeline.annualValue) }} a year if every one is won. {{ d.results.pipeline.estimated }} {{ d.results.pipeline.estimated === 1 ? 'has its' : 'have their' }} own estimate, the rest use your average deal of {{ money(d.results.pipeline.avgWonAnnual) }} a year.</p>
          <div class="c-tablewrap -mx-5"><table class="c-table table-plain is-cards"><thead><tr><th>Stage</th><th class="is-num">Chance</th><th class="is-num">Deals</th><th class="is-num">If all are won</th><th class="is-num">Likely</th></tr></thead><tbody><tr v-for="s in d.results.pipeline.byStage" :key="s.stage"><td class="is-name">{{ s.stage }}</td><td class="is-num" data-l="Chance">{{ Math.round(s.weight * 100) }}%</td><td class="is-num" data-l="Deals">{{ s.deals }}</td><td class="is-num" data-l="If all are won">{{ money(s.value) }}</td><td class="is-num" data-l="Likely"><b class="font-semibold">{{ money(s.weighted) }}</b></td></tr></tbody></table></div>
        </section>

        <details class="c-card db-more" :open="moreOpen" @toggle="moreOpen = ($event.target as HTMLDetailsElement).open"><summary><span><b>All the numbers</b><span class="c-mid">Every count for this period, what it means, and what an hour brings in</span></span></summary>
          <div class="c-pad !pt-0 c-stack">
            <div><h3 class="c-h3 mb-2">What was done</h3><div class="c-nums is-flat"><div v-for="t in rest" :key="t.label" :data-testid="`tile-${t.label}`"><b>{{ t.value }}</b><span class="db-l">{{ t.label }}<CrmHint :text="t.hint" :label="t.label" /></span><small v-if="t.sub">{{ t.sub }}</small><small v-if="goalOf(t.key)" :title="goalTitle(goalOf(t.key)!)">{{ goalOf(t.key)!.pct }}% of the goal of {{ goalOf(t.key)!.goal.toLocaleString() }}</small></div></div></div>
            <div><h3 class="c-h3 mb-2">What it brought in</h3><div class="c-nums is-flat"><div v-for="t in resultTiles" :key="t.label"><b>{{ t.value }}</b><span class="db-l">{{ t.label }}<CrmHint :text="t.hint" :label="t.label" /></span><small v-if="t.sub" :class="t.subTone === 'warn' && 'c-warn'">{{ t.sub }}</small></div></div></div>
            <div><h3 class="c-h3 mb-2">What the time gave you</h3><div class="c-nums is-flat"><div v-for="t in efficiencyTiles" :key="t.label"><b>{{ t.value }}</b><span class="db-l">{{ t.label }}<CrmHint :text="t.hint" :label="t.label" /></span><small v-if="t.sub">{{ t.sub }}</small></div></div></div>
          </div>
        </details>

        <div v-if="goals" class="c-soft"><CrmGoalsCard :goals="goals" :can-edit="canEditGoals" :person="person" @pick-person="scope = $event" /></div>
      </div>
      <template #fallback><div class="c-empty"><p>Adding up the numbers</p></div></template>
    </ClientOnly>
  </div>
</template>

<style scoped>
.db-l { display: inline-flex; align-items: center; gap: 6px; }
.db-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; margin-bottom: 18px; }
.db-goal { margin-top: 10px; } .db-goal::before { content: ""; display: block; height: 6px; border-radius: 3px; background: var(--c-off); } .db-goal > i { display: block; height: 6px; margin-top: -6px; border-radius: 3px; background: var(--c-blue); } .db-goal > i.is-warn { background: var(--c-amber); } .db-goal > i.is-bad { background: var(--c-red); } .db-goal small { margin-top: 6px; }
.db-keys { display: flex; flex-wrap: wrap; gap: 6px 16px; font-size: 14px; color: var(--c-mid); } .db-keys span { display: inline-flex; align-items: center; gap: 8px; } .db-keys i { width: 12px; height: 12px; border-radius: 4px; }
.db-bars { display: flex; align-items: flex-end; gap: 4px; height: 190px; border-bottom: 1px solid var(--c-line); } .db-bars > div { flex: 1; min-width: 0; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; } .db-bars small { font-size: 13px; line-height: 20px; color: var(--c-mid); font-variant-numeric: tabular-nums; } .db-bars > div > div { width: 100%; max-width: 44px; display: flex; flex-direction: column-reverse; border-radius: 6px 6px 0 0; overflow: hidden; }
.db-days { display: flex; gap: 4px; padding-top: 6px; } .db-days small { flex: 1; min-width: 0; text-align: center; white-space: nowrap; font-size: 13px; color: var(--c-mute); display: flex; justify-content: center; }
.db-more > summary { padding: 18px 20px; cursor: pointer; } .db-more > summary b { font-size: 20px; line-height: 28px; font-weight: 600; display: block; } .db-more > summary > span { display: inline-grid; vertical-align: top; margin-left: 6px; }
</style>
