<script setup lang="ts">
import type { WonDeal, WonGroupRow } from '~/composables/useCrmWon'
import { money } from '~/composables/useCrmWon'
import { Check, ChevronDown, Download, Loader2, RefreshCw, TriangleAlert } from 'lucide-vue-next'
import { toast } from 'vue-sonner'
import { format, subDays, startOfYear, parseISO } from 'date-fns'

definePageMeta({ layout: 'crm', crmScreen: true })

/**
 * Won deals — "measure the actual financial return from prospecting".
 * Revenue/profit are the estimates entered at win; "invoiced to date" is the real money from Dealers.
 */
const { setHeader } = usePageHeader()
setHeader({ title: 'Pipeline', icon: 'i-lucide-trophy' })

const { report, loading, loadReport } = useCrmWon()

const RANGES = [
  { key: '30', label: 'Last 30 days' }, { key: '90', label: 'Last 90 days' }, { key: '365', label: 'Last 12 months' },
  { key: 'ytd', label: 'This year' }, { key: 'all', label: 'All time' },
] as const
const range = useLocalStorage<string>('crm-won-range', 'all')
const ownerId = ref('all')
const includeReverted = ref(false)
const { user: me } = useAuth()
const owner = computed(() => ownerId.value === 'all' ? '' : ownerId.value === 'mine' ? String((me.value as any)?.id || '') : ownerId.value)
const fromDate = computed(() => {
  if (range.value === 'all') return undefined
  if (range.value === 'ytd') return format(startOfYear(new Date()), 'yyyy-MM-dd')
  return format(subDays(new Date(), Number(range.value)), 'yyyy-MM-dd')
})
const failed = ref(false)
async function reload(quiet = true) {
  failed.value = false
  try {
    await loadReport({ from: fromDate.value, ownerId: owner.value, includeReverted: includeReverted.value })
    if (!quiet) toast.success('Up to date')
  } catch { failed.value = true; toast.error('The won deals did not load') }
}
onMounted(() => watch([range, ownerId, includeReverted], () => reload(), { immediate: true }))
const r = computed(() => report.value)

const DIMENSIONS = [
  { key: 'bySource', label: 'How you found them' }, { key: 'byFirstTouch', label: 'First contact' }, { key: 'byTemplate', label: 'Template' },
  { key: 'byCampaign', label: 'Campaign' }, { key: 'byOwner', label: 'Salesperson' }, { key: 'byStructure', label: 'Contract' }, { key: 'byMonth', label: 'Month' },
] as const
const dim = useLocalStorage<string>('crm-won-dim', 'bySource')
const dimRows = computed<WonGroupRow[]>(() => ((r.value as any)?.[dim.value] || []) as WonGroupRow[])
const dimLabel = computed(() => DIMENSIONS.find(d => d.key === dim.value)?.label || '')
const keyLabel = (k: string) => dim.value === 'byMonth' && /^\d{4}-\d{2}$/.test(k) ? format(parseISO(`${k}-01`), 'MMM yyyy') : k
const serviceMax = computed(() => Math.max(1, ...(r.value?.byService.map(s => s.monthlyRevenue) || [1])))

const fmtDate = (d?: string | null) => d ? format(new Date(d.length === 10 ? `${d}T12:00:00` : d), 'MMM d, yyyy') : 'not known'

function exportCsv() {
  const rows = r.value?.wins || []
  if (!rows.length) return
  const cols: [string, (w: WonDeal) => any][] = [
    ['Dealership ID', w => w.dealershipCode], ['Dealership', w => w.dealershipName], ['Date won', w => w.wonAt],
    ['Services', w => w.services.map(s => `${s.name} $${s.price} x ${s.monthlyVolume}/mo`).join('; ')],
    ['Contract', w => w.contractStructure], ['Term', w => w.contractTerm],
    ['Monthly revenue', w => w.monthlyRevenue], ['Annual revenue', w => w.annualRevenue],
    ['Monthly profit', w => w.monthlyProfit ?? ''], ['Annual profit', w => w.annualProfit ?? ''], ['Margin %', w => w.marginPct ?? ''],
    ['Acquisition source', w => w.acquisitionSource], ['First touch', w => w.firstTouch?.label || ''], ['First touch date', w => w.firstTouch?.at?.slice(0, 10) || ''],
    ['Template', w => w.attribution?.template ? `${w.attribution.template.name} ${w.attribution.template.version || ''}`.trim() : ''], ['Campaign', w => w.attribution?.campaign?.name || ''],
    ['Touches', w => w.touches?.total ?? ''], ['Emails', w => w.touches?.emails ?? ''], ['Days to close', w => w.daysToClose ?? ''],
    ['Owner', w => w.ownerName], ['Invoiced to date', w => w.invoicedToDate ?? 0], ['Reverted', w => w.revertedAt ? w.revertedAt.slice(0, 10) : ''],
  ]
  const esc = (v: any) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  const csv = [cols.map(c => c[0]).join(','), ...rows.map(w => cols.map(c => esc(c[1](w))).join(','))].join('\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  a.download = `won-deals-${format(new Date(), 'yyyy-MM-dd')}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
}
const openRow = ref<string | null>(null)
const breakdown = ref(false)
const many = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
</script>

<template>
  <div class="c-page">
    <CrmNewSalesHead lead="The dealers who said yes, and what they bring in">
      <template #action><button type="button" class="c-btn is-line !px-3" aria-label="Load again" :disabled="loading" @click="reload(false)"><RefreshCw class="size-[18px]" :class="loading && 'animate-spin'" /></button><button type="button" class="c-btn is-line" :disabled="!r?.wins.length" @click="exportCsv"><Download class="size-[18px]" />Export</button></template>
      <ClientOnly><CrmNewPeriod v-model="range" :ranges="RANGES" /><CrmNewPeople v-model="ownerId" with-inactive label="Salesperson" /></ClientOnly>
    </CrmNewSalesHead>
    <div v-if="failed && !r" class="c-card c-empty" role="alert"><h2 class="c-h2">The won deals did not load</h2><button type="button" class="c-btn is-line" @click="reload()">Try again</button></div>
    <div v-else-if="!r" class="c-empty" role="status"><Loader2 class="size-6 animate-spin" /><p>Loading your won deals</p></div>
    <div v-else class="c-stack" :class="loading && 'opacity-60'">
      <div v-if="r.missing.length" class="c-say is-warn"><p class="font-semibold flex items-center gap-2"><TriangleAlert class="size-5" />{{ many(r.missing.length, 'won dealer') }} {{ r.missing.length === 1 ? 'has' : 'have' }} no deal details yet</p><p class="mb-2">They are not counted here. Open one and press Record deal details.</p><div class="c-chips"><NuxtLink v-for="m in r.missing" :key="m.dealershipId" :to="`/crm/new/dealership/${m.dealershipId}?tab=pipeline`" class="c-chip">{{ m.dealershipName }}</NuxtLink></div></div>

      <div v-if="!r.total && !r.wins.length" class="c-card c-empty"><h2 class="c-h2">No won deals in this period</h2><p>When you mark a dealer as won, the app asks what they buy and for how much. It then shows here.</p></div>
      <template v-else>
        <section class="c-card c-answer is-good"><span><Check class="size-6" /></span><div><h2>{{ many(r.total, 'dealer') }} won, worth {{ money(r.monthlyRevenue) }} a month</h2><p>{{ r.avgDaysToClose != null ? `It took ${r.avgDaysToClose} days and ${r.avgTouches ?? 'a few'} contacts on average, ${r.avgEmails ?? 0} of them emails.` : 'The time it took shows once the first contact is known.' }}</p></div></section>
        <div class="c-nums"><div class="c-card"><b>{{ money(r.annualRevenue) }}</b><span>a year, estimated</span></div><div class="c-card"><b>{{ r.annualProfit == null ? 'Not known' : money(r.annualProfit) }}</b><span>profit a year, estimated</span><small>{{ r.profitKnown }} of {{ r.total }} deals have their costs filled in</small></div><div class="c-card"><b>{{ money(r.invoicedToDate) }}</b><span>invoiced so far</span><small>Real invoices, before tax</small></div></div>

        <section class="c-card"><div class="c-tablewrap"><table class="c-table table-plain is-cards"><thead><tr><th>Dealer</th><th>Signed</th><th>First contact</th><th class="is-num">Each month</th><th class="is-num">Invoiced</th><th /></tr></thead>
          <tbody><template v-for="w in r.wins" :key="w.id"><tr class="is-tap" @click="openRow = openRow === w.id ? null : w.id"><td class="is-name">{{ w.dealershipName }}<small>{{ w.ownerName || 'No salesperson' }}<template v-if="w.revertedAt">. <span class="c-warn">Undone {{ fmtDate(w.revertedAt) }}</span></template></small></td><td data-l="Signed" class="whitespace-nowrap">{{ fmtDate(w.wonAt) }}</td><td data-l="First contact">{{ w.firstTouch?.label || 'Not known' }}</td><td class="is-num" data-l="Each month"><b class="font-semibold">{{ money(w.monthlyRevenue) }}</b></td><td class="is-num" data-l="Invoiced">{{ money(w.invoicedToDate ?? 0) }}</td><td class="is-end"><button type="button" class="c-link" :aria-expanded="openRow === w.id" @click.stop="openRow = openRow === w.id ? null : w.id">Details<ChevronDown class="size-4 transition-transform" :class="openRow === w.id && 'rotate-180'" /></button></td></tr>
            <tr v-if="openRow === w.id" class="wn-x"><td colspan="6"><dl><div><dt>They buy</dt><dd>{{ w.services.map(s => `${s.name}, ${s.monthlyVolume} cars a month at ${money(s.price)}`).join('. ') || 'Not filled in' }}</dd></div><div><dt>Contract</dt><dd>{{ [w.contractStructure, w.contractTerm].filter(Boolean).join(', ') || 'Not filled in' }}</dd></div><div><dt>Worth a year</dt><dd>{{ money(w.annualRevenue) }}<template v-if="w.annualProfit != null">, {{ money(w.annualProfit) }} profit ({{ w.marginPct }}%)</template></dd></div><div><dt>How you found them</dt><dd>{{ w.acquisitionSource || 'Not filled in' }}</dd></div><div><dt>What helped</dt><dd>{{ [w.attribution?.template ? `Email “${w.attribution.template.name}”` : '', w.attribution?.campaign ? `campaign ${w.attribution.campaign.name}` : ''].filter(Boolean).join(', ') || 'No email is credited' }}</dd></div><div><dt>It took</dt><dd>{{ w.daysToClose != null ? many(w.daysToClose, 'day') : 'Not known' }}{{ w.touches ? `, ${many(w.touches.total, 'contact')}, ${many(w.touches.emails, 'email')}` : '' }}</dd></div></dl><NuxtLink :to="`/crm/new/dealership/${w.dealershipId}?tab=pipeline`" class="c-btn is-soft">Open dealer</NuxtLink></td></tr></template></tbody></table></div></section>
        <div class="flex flex-wrap justify-between gap-3"><p class="c-mid">{{ includeReverted ? 'Undone wins are in the list.' : 'Undone wins are hidden.' }} <button type="button" class="c-link" @click="includeReverted = !includeReverted">{{ includeReverted ? 'Hide them' : 'Show them' }}</button></p><button type="button" class="c-link" :aria-expanded="breakdown" @click="breakdown = !breakdown">{{ breakdown ? 'Hide where wins come from' : 'Where wins come from' }}<ChevronDown class="size-4 transition-transform" :class="breakdown && 'rotate-180'" /></button></div>

        <template v-if="breakdown">
          <section class="c-card"><div class="c-cardhead"><h2 class="c-h2">Wins by</h2><select v-model="dim" class="c-select" aria-label="Compare wins by"><option v-for="d in DIMENSIONS" :key="d.key" :value="d.key">{{ d.label }}</option></select></div>
            <div class="c-tablewrap"><table class="c-table table-plain is-cards"><thead><tr><th>{{ dimLabel }}</th><th class="is-num">Wins</th><th class="is-num">Worth a year</th><th class="is-num">Each, on average</th><th class="is-num">Days</th><th class="is-num">Contacts</th></tr></thead><tbody><tr v-for="x in dimRows" :key="x.key"><td class="is-name">{{ keyLabel(x.key) }}</td><td class="is-num" data-l="Wins">{{ x.count }}</td><td class="is-num" data-l="Worth a year"><b class="font-semibold">{{ money(x.annualRevenue) }}</b></td><td class="is-num" data-l="Each, on average">{{ money(x.avgAnnualRevenue) }}</td><td class="is-num" data-l="Days">{{ x.avgDaysToClose ?? '' }}</td><td class="is-num" data-l="Contacts">{{ x.avgTouches ?? '' }}</td></tr></tbody></table></div></section>
          <section class="c-card c-pad"><h2 class="c-h2 mb-4">What they buy, each month</h2><ul class="c-hbars is-pct"><li v-for="(s, i) in r.byService" :key="s.key" :class="!i && 'is-top'"><span>{{ s.key }}<small class="c-mute block">{{ many(s.count, 'deal') }}, {{ s.volume }} cars</small></span><span class="is-track"><i :style="{ width: `${(s.monthlyRevenue / serviceMax) * 100}%` }" /></span><span class="is-val">{{ money(s.monthlyRevenue) }}</span></li></ul></section>
        </template>
      </template>
    </div>
  </div>
</template>

<style scoped>
.wn-x td { border-top: 0; padding-top: 0; } .wn-x dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px 28px; background: var(--c-bg); border-radius: 12px; padding: 16px; margin-bottom: 12px; } .wn-x dt { font-size: 14px; line-height: 20px; color: var(--c-mute); }
@media (width < 700px) { .c-table.is-cards .wn-x td { display: block; text-align: left; } .c-table.is-cards .wn-x { border-top: 0; } }
</style>
