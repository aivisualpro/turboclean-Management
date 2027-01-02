<script setup lang="ts">
import { Download, Loader2, RefreshCw } from 'lucide-vue-next'
import { toast } from 'vue-sonner'
import { format, parseISO, startOfQuarter, startOfYear, subDays } from 'date-fns'
import { money } from '~/composables/useCrmWon'
import { localDay } from '~/composables/useCrmDealerships'

definePageMeta({ layout: 'crm', crmScreen: true })
/**
 * What works: pick a question, read the answer, see the numbers behind it.
 * Dealer comparisons use dealers first contacted in the period and how far each got.
 * Email comparisons use the emails sent in the period. Same report as the earlier Analytics page.
 */
const { setHeader } = usePageHeader()
setHeader({ title: 'Reports', icon: 'i-lucide-chart-column' })
const route = useRoute()
const emailTab = computed(() => route.query.tab === 'email')

const RANGES = [{ key: 'all', label: 'All time' }, { key: '90', label: 'Last 90 days' }, { key: 'quarter', label: 'This quarter' }, { key: 'year', label: 'This year' }, { key: 'custom', label: 'Custom' }] as const
const range = useLocalStorage<string>('crm-an-range', 'all')
const customFrom = ref(localDay(subDays(new Date(), 180)))
const customTo = ref(localDay(new Date()))
const scope = useLocalStorage<string>('crm-an-scope', 'all')
const dimension = useLocalStorage<string>('crm-an-dim', 'leadSource')
const emailDimension = useLocalStorage<string>('crm-an-edim', 'template')
const period = computed(() => {
  const now = new Date()
  switch (range.value) {
    case '90': return { from: localDay(subDays(now, 89)), to: localDay(now) }
    case 'quarter': return { from: localDay(startOfQuarter(now)), to: localDay(now) }
    case 'year': return { from: localDay(startOfYear(now)), to: localDay(now) }
    case 'custom': return { from: customFrom.value, to: customTo.value }
    default: return { from: '', to: '' }
  }
})
const periodLabel = computed(() => period.value.from && range.value !== 'custom' ? `${format(parseISO(period.value.from), 'MMM d')} to ${format(parseISO(period.value.to), 'MMM d, yyyy')}` : '')

const a = ref<any>(null)
const loading = ref(false)
const failed = ref(false)
async function load(quiet = true) {
  loading.value = true; failed.value = false
  try { a.value = await $fetch('/api/crm/analytics', { query: { ...period.value, scope: scope.value, dimension: dimension.value, emailDimension: emailDimension.value } }); if (!quiet) toast.success('Up to date') }
  catch (e: any) { failed.value = true; toast.error(e?.data?.statusMessage || 'The report did not load') } finally { loading.value = false }
}
onMounted(() => watch([period, scope, dimension, emailDimension], () => load(), { immediate: true }))

// ─── Questions ───
type Kind = 'dealers' | 'emails' | 'ways' | 'touches'
const ASK: { q: string, kind: Kind, dim?: string }[] = [
  { q: 'Which email gets the most meetings?', kind: 'emails', dim: 'template' },
  { q: 'Do dealers with missing photos answer more?', kind: 'dealers', dim: 'missingPhotos' },
  { q: 'Who answers more, GMs or used-car managers?', kind: 'emails', dim: 'recipientRole' },
  { q: 'How many contacts before a first meeting?', kind: 'touches' },
  { q: 'Which cities say yes most often?', kind: 'dealers', dim: 'market' },
  { q: 'Do visits bring in more per hour than email?', kind: 'ways' },
  { q: 'Which activity brought in the most money?', kind: 'ways' },
]
const asked = ref<number | null>(0)
const kind = ref<Kind>('emails')
function ask(i: number) { asked.value = i; kind.value = ASK[i]!.kind; if (kind.value === 'emails') emailDimension.value = ASK[i]!.dim!; if (kind.value === 'dealers') dimension.value = ASK[i]!.dim! }
function compare(k: Kind) { kind.value = k; asked.value = null }
onMounted(() => ask(0))
const plain = (s: string) => s.replace(/ — /g, ', ').replace(/—/g, 'not known').replace(/ · /g, '. ').replace(/dealerships/g, 'dealers').replace(/\btouches\b/g, 'contacts').replace(/\btouch\b/g, 'contact').replace(/^Median ([\d.]+)/, 'Usually $1').replace(/\bsends\b/g, 'emails sent')
const answer = computed(() => asked.value == null ? null : a.value?.insights?.[asked.value] || null)

const KINDS = [{ k: 'dealers', l: 'Dealers' }, { k: 'emails', l: 'Emails' }, { k: 'ways', l: 'Email, phone, visit' }, { k: 'touches', l: 'Contacts needed' }] as const
const DIM: Record<string, string> = { leadSource: 'Where you found them', missingPhotos: 'Missing photos', brand: 'Brand', dealerGroup: 'Dealer group', state: 'State', market: 'City', size: 'Size of the dealer', contactRole: 'Main contact’s job', channelMix: 'Mix of email, calls and visits', firstTouch: 'First contact', touches: 'Number of contacts', outreachMode: 'Written by hand or template' }
const EDIM: Record<string, string> = { template: 'Template', version: 'Template version', subject: 'Subject line', campaign: 'Campaign', dayOfWeek: 'Day of the week', sendHour: 'Time of day', followUp: 'First email or follow-up', recipientRole: 'Job of the person', mode: 'Written by hand or template', missingPhotos: 'Missing photos' }
const dimName = computed(() => kind.value === 'emails' ? EDIM[emailDimension.value] || a.value?.emailDimensions[emailDimension.value] : DIM[dimension.value] || a.value?.dimensions[dimension.value])
const rate = (v: number | null) => v == null ? 'none yet' : `${v}%`
const na = (v: any) => v == null ? 'none yet' : v
const rows = computed<any[]>(() => kind.value === 'emails' ? a.value?.byEmail || [] : kind.value === 'dealers' ? a.value?.byDealership || [] : [])
// The question about answers compares answers, every other one compares meetings.
const byReply = computed(() => asked.value === 1 || asked.value === 2)
const byWin = computed(() => asked.value === 4)
const value = (r: any) => byReply.value ? r.replyRate : byWin.value ? r.winRate : r.meetingRate
const bars = computed(() => [...rows.value].sort((x, y) => Number(y.enough) - Number(x.enough) || (value(y) ?? 0) - (value(x) ?? 0)).slice(0, 8))
const leader = computed(() => { const e = bars.value.filter(r => r.enough && value(r)); return e[0] && value(e[0]) !== value(e[1] || {}) ? e[0] : null })
const measure = computed(() => byReply.value ? 'answered' : byWin.value ? 'became a customer' : 'led to a meeting')
const tdMax = computed(() => Math.max(1, ...(a.value?.touchesToMeeting.distribution || []).map((x: any) => x.n)))
const WAY: Record<string, string> = { email: 'Email', call: 'Phone', visit: 'Walk-in' }
const few = computed(() => kind.value === 'emails' ? 20 : a.value?.minGroup)
const base = computed(() => a.value ? `From ${a.value.base.contacted} dealers contacted, ${a.value.base.emails} emails, ${a.value.base.meetings} first meetings and ${a.value.base.wins} deals won` : '')

function exportCsv() {
  const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`
  let head: string[] = [], lines: any[][] = []
  if (kind.value === 'dealers') { head = [dimName.value, 'Contacted', 'Replied %', 'Conversation %', 'Meeting %', 'Proposal %', 'Won', 'Won %', 'Annual revenue', 'Revenue per hour', 'Touches to meeting', 'Enough to trust']; lines = rows.value.map(r => [r.key, r.n, r.replyRate, r.conversationRate, r.meetingRate, r.proposalRate, r.won, r.winRate, r.annualRevenue, r.revenuePerHour, r.avgTouchesToMeeting, r.enough ? 'yes' : 'no']) }
  else if (kind.value === 'emails') { head = [dimName.value, 'Sent', 'Reply %', 'Positive %', 'Meetings', 'Meeting %', 'Won', 'Annual revenue', 'Enough to trust']; lines = rows.value.map(r => [r.key, r.n, r.replyRate, r.positiveRate, r.meeting, r.meetingRate, r.won, r.annualRevenue, r.enough ? 'yes' : 'no']) }
  else if (kind.value === 'ways') { head = ['Channel', 'Touches', 'Dealerships', 'Hours', 'Meetings', 'Wins', 'Annual revenue', 'Meetings per 10 hours', 'Revenue per hour']; lines = a.value.channels.map((c: any) => [c.label, c.touches, c.dealerships, c.hours, c.meetings, c.wins, c.annualRevenue, c.meetingsPer10Hours, c.revenuePerHour]) }
  else { head = ['Touches before the first meeting', 'Meetings']; lines = a.value.touchesToMeeting.distribution.map((b: any) => [b.key, b.n]) }
  const el = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([[head, ...lines].map(l => l.map(esc).join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' })), download: `what-works_${kind.value}_${localDay(new Date())}.csv` })
  el.click(); URL.revokeObjectURL(el.href)
}
</script>

<template>
  <div class="c-page">
    <CrmNewReportsHead v-if="emailTab" lead="What your emails led to" />
    <CrmNewReportsHead v-else lead="Pick a question and read the answer">
      <template #action><button type="button" class="c-btn is-line !px-3" aria-label="Load again" :disabled="loading" @click="load(false)"><RefreshCw class="size-[18px]" :class="loading && 'animate-spin'" /></button></template>
      <ClientOnly><CrmNewPeriod v-model="range" v-model:from="customFrom" v-model:to="customTo" :ranges="RANGES" /><CrmNewPeople v-model="scope" /><span v-if="periodLabel" class="c-mid">{{ periodLabel }}</span></ClientOnly>
    </CrmNewReportsHead>
    <ClientOnly>
      <CrmNewEmailResults v-if="emailTab" />
      <div v-else-if="failed && !a" class="c-card c-empty" role="alert"><h2 class="c-h2">The report did not load</h2><button type="button" class="c-btn is-line" @click="load()">Try again</button></div>
      <div v-else-if="!a" class="c-empty" role="status"><Loader2 class="size-6 animate-spin" /><p>Adding up the numbers</p></div>
      <div v-else class="an">
        <nav class="an-q" aria-label="Questions"><button v-for="(x, i) in ASK" :key="x.q" type="button" :aria-pressed="asked === i" @click="ask(i)">{{ x.q }}</button></nav>
        <div class="c-stack min-w-0" :class="loading && 'opacity-60'">
          <section v-if="answer" class="c-card c-pad" aria-live="polite"><h2 class="an-a">{{ plain(answer.answer) }}</h2><p v-if="!answer.enough" class="c-warn mt-2">This is based on few dealers or emails, so don't rely on it yet.</p></section>
          <section class="c-card">
            <div class="c-pad !pb-0">
              <div class="an-c"><div class="c-pick" role="group" aria-label="Compare"><button v-for="k in KINDS" :key="k.k" type="button" :aria-pressed="kind === k.k" @click="compare(k.k)">{{ k.l }}</button></div><button type="button" class="c-btn is-line" @click="exportCsv"><Download class="size-[18px]" />Export</button></div>
              <label v-if="kind === 'dealers'" class="an-by"><span>Compare dealers by</span><select v-model="dimension" class="c-select" @change="asked = null"><option v-for="(l, k) in a.dimensions" :key="k" :value="k">{{ DIM[k] || l }}</option></select></label>
              <label v-else-if="kind === 'emails'" class="an-by"><span>Compare emails by</span><select v-model="emailDimension" class="c-select" @change="asked = null"><option v-for="(l, k) in a.emailDimensions" :key="k" :value="k">{{ EDIM[k] || l }}</option></select></label>
            </div>

            <template v-if="kind === 'dealers' || kind === 'emails'">
              <div v-if="!rows.length" class="c-empty"><p>{{ kind === 'emails' ? 'No emails sent in this period.' : 'No dealers contacted in this period.' }}</p></div>
              <template v-else>
                <div class="c-pad">
                  <h3 class="c-h2 mb-4">{{ leader ? `${leader.key}: ${value(leader)}% ${measure}` : `How many ${kind} ${measure}` }}</h3>
                  <ul class="c-hbars is-pct"><li v-for="r in bars" :key="r.key" :class="[r === leader && 'is-top', !r.enough && 'is-few']"><span>{{ r.key }}</span><span class="is-track"><i :style="{ width: `${value(r) || 0}%` }" /></span><span class="is-val">{{ rate(value(r)) }} <small>of {{ r.n }}</small></span></li></ul>
                  <p class="c-mute mt-4">Pale rows have fewer than {{ few }} {{ kind }}, too few to trust. {{ kind === 'dealers' ? 'These are dealers you first contacted in this period.' : 'These are the emails sent in this period, in the CRM’s time zone.' }}</p>
                </div>
                <details><summary class="an-more">Show every number</summary><div class="c-tablewrap">
                  <table v-if="kind === 'dealers'" class="c-table table-plain is-cards"><thead><tr><th>{{ dimName }}</th><th class="is-num">Contacted</th><th class="is-num">Answered</th><th class="is-num">Talked</th><th class="is-num">Meeting</th><th class="is-num">Proposal</th><th class="is-num">Won</th><th class="is-num">Worth a year</th><th class="is-num">Per hour</th><th class="is-num">Contacts to meeting</th></tr></thead>
                    <tbody><tr v-for="r in rows" :key="r.key" :class="!r.enough && 'is-few'"><td class="is-name">{{ r.key }}</td><td class="is-num" data-l="Contacted">{{ r.n }}</td><td class="is-num" data-l="Answered">{{ rate(r.replyRate) }}</td><td class="is-num" data-l="Talked">{{ rate(r.conversationRate) }}</td><td class="is-num" data-l="Meeting">{{ rate(r.meetingRate) }}</td><td class="is-num" data-l="Proposal">{{ rate(r.proposalRate) }}</td><td class="is-num" data-l="Won">{{ r.won }} <small>{{ rate(r.winRate) }}</small></td><td class="is-num" data-l="Worth a year">{{ money(r.annualRevenue) }}</td><td class="is-num" data-l="Per hour">{{ r.revenuePerHour == null ? 'none yet' : money(r.revenuePerHour) }}</td><td class="is-num" data-l="Contacts to meeting">{{ na(r.avgTouchesToMeeting) }}</td></tr></tbody></table>
                  <table v-else class="c-table table-plain is-cards"><thead><tr><th>{{ dimName }}</th><th class="is-num">Sent</th><th class="is-num">Answered</th><th class="is-num">Good answers</th><th class="is-num">Meetings</th><th class="is-num">Won</th><th class="is-num">Worth a year</th></tr></thead>
                    <tbody><tr v-for="r in rows" :key="r.key" :class="!r.enough && 'is-few'"><td class="is-name">{{ r.key }}</td><td class="is-num" data-l="Sent">{{ r.n }}</td><td class="is-num" data-l="Answered">{{ rate(r.replyRate) }}</td><td class="is-num" data-l="Good answers">{{ rate(r.positiveRate) }}</td><td class="is-num" data-l="Meetings">{{ r.meeting }} <small>{{ rate(r.meetingRate) }}</small></td><td class="is-num" data-l="Won">{{ r.won }}</td><td class="is-num" data-l="Worth a year">{{ money(r.annualRevenue) }}</td></tr></tbody></table>
                </div></details>
              </template>
            </template>

            <template v-else-if="kind === 'ways'">
              <p class="c-mid c-pad !pb-2">A meeting or a deal counts for the last contact before the first meeting. Hours come from the time you logged, and visits include the driving.</p>
              <div class="c-tablewrap"><table class="c-table table-plain is-cards"><thead><tr><th>How</th><th class="is-num">Times</th><th class="is-num">Dealers</th><th class="is-num">Hours</th><th class="is-num">Meetings</th><th class="is-num">In 10 hours</th><th class="is-num">Won</th><th class="is-num">Worth a year</th><th class="is-num">Per hour</th></tr></thead>
                <tbody><tr v-for="c in a.channels" :key="c.key"><td class="is-name">{{ WAY[c.key] || c.label }}</td><td class="is-num" data-l="Times">{{ c.touches }}</td><td class="is-num" data-l="Dealers">{{ c.dealerships }}</td><td class="is-num" data-l="Hours">{{ c.hours }}</td><td class="is-num" data-l="Meetings">{{ c.meetings }}</td><td class="is-num" data-l="Meetings in 10 hours">{{ na(c.meetingsPer10Hours) }}</td><td class="is-num" data-l="Won">{{ c.wins }}</td><td class="is-num" data-l="Worth a year"><b class="font-semibold">{{ money(c.annualRevenue) }}</b></td><td class="is-num" data-l="Per hour">{{ c.revenuePerHour == null ? 'none yet' : money(c.revenuePerHour) }}</td></tr></tbody></table></div>
            </template>

            <div v-else class="c-pad">
              <h3 class="c-h2 mb-4">{{ a.touchesToMeeting.n ? `Usually ${a.touchesToMeeting.median}, on average ${a.touchesToMeeting.average}` : 'No first meetings in this period' }}</h3>
              <ul v-if="a.touchesToMeeting.n" class="c-hbars"><li v-for="b in a.touchesToMeeting.distribution" :key="b.key" :class="b.n === tdMax && 'is-top'"><span>{{ b.key }} contacts</span><span class="is-track"><i :style="{ width: `${(b.n / tdMax) * 100}%` }" /></span><span class="is-val">{{ b.n }}</span></li></ul>
              <p class="c-mute mt-4">Emails, calls, texts and visits to a dealer before the first meeting, for {{ a.touchesToMeeting.n }} meetings.</p>
            </div>
          </section>
          <p class="c-mute">{{ base }}.</p>
        </div>
      </div>
    </ClientOnly>
  </div>
</template>

<style scoped>
.an { display: grid; grid-template-columns: 264px minmax(0, 1fr); gap: 24px; align-items: start; }
.an-q { display: grid; gap: 4px; } .an-q button { text-align: left; padding: 11px 14px; border-radius: 10px; font-weight: 500; color: var(--c-mid); } .an-q button:hover { background: var(--c-card); color: var(--c-ink); } .an-q button[aria-pressed="true"] { background: var(--c-tint); color: var(--c-blueink); }
.an-a { font-size: 22px; line-height: 31px; font-weight: 600; max-width: 60ch; }
.an-c { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; } .an-by { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-top: 16px; } .an-by span { color: var(--c-mid); }
.an-more { padding: 14px 20px; cursor: pointer; font-weight: 500; color: var(--c-blueink); border-top: 1px solid var(--c-line); }
.is-few { color: var(--c-mute); } li.is-few .is-track > i { opacity: .45; } tr.is-few .is-name { font-weight: 500; }
@media (width < 1180px) { .an { grid-template-columns: 1fr; gap: 16px; } .an-q { display: flex; overflow-x: auto; gap: 8px; margin: 0 -16px; padding: 2px 16px; scrollbar-width: none; } .an-q button { flex: none; background: var(--c-card); border: 1px solid var(--c-line2); } .an-q button[aria-pressed="true"] { border-color: var(--c-blue); } }
</style>
