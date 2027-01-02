<script setup lang="ts">
import type { LostDeal, LostBreakdownRow } from '~/composables/useCrmLost'
import { ChevronDown, Download, Loader2, RefreshCw, Search as SearchIcon, Undo2, X } from 'lucide-vue-next'
import { toast } from 'vue-sonner'
import { format, subDays, startOfYear, parseISO } from 'date-fns'
import { OPEN_STAGES, NURTURE_STAGE } from '~/constants/crm'

definePageMeta({ layout: 'crm', crmScreen: true })

/**
 * Lost deals — "after hundreds of dealerships, see exactly why we lose".
 * Every loss is logged with a standard reason, the stage it was lost at, owner, source, and more.
 */
const { setHeader } = usePageHeader()
setHeader({ title: 'Pipeline', icon: 'i-lucide-circle-x' })

const { report, loading, load, updateReason } = useCrmLost()
const { isActionAllowed } = usePermissions()
const canEdit = computed(() => isActionAllowed('crm_dealership', 'Edit'))

// ─── Filters ───
const RANGES = [
  { key: '30', label: 'Last 30 days' }, { key: '90', label: 'Last 90 days' }, { key: '365', label: 'Last 12 months' },
  { key: 'ytd', label: 'This year' }, { key: 'all', label: 'All time' },
] as const
const range = useLocalStorage<string>('crm-lost-range', 'all')
const ownerId = ref('all')
const stage = ref('all')
const includeReopened = ref(false)
const { user: me } = useAuth()
const owner = computed(() => ownerId.value === 'all' ? '' : ownerId.value === 'mine' ? String((me.value as any)?.id || '') : ownerId.value)
const fromDate = computed(() => {
  const now = new Date()
  if (range.value === 'all') return undefined
  if (range.value === 'ytd') return format(startOfYear(now), 'yyyy-MM-dd')
  return format(subDays(now, Number(range.value)), 'yyyy-MM-dd')
})
const failed = ref(false)
async function reload(quiet = true) {
  failed.value = false
  try {
    await load({ from: fromDate.value, ownerId: owner.value, stage: stage.value === 'all' ? '' : stage.value, includeReopened: includeReopened.value })
    if (!quiet) toast.success('Up to date')
  } catch { failed.value = true; toast.error('The lost deals did not load') }
}
onMounted(() => watch([range, ownerId, stage, includeReopened], () => reload(), { immediate: true }))

const r = computed(() => report.value)
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
const pctOf = (n: number) => r.value?.total ? Math.round((n / r.value.total) * 100) : 0
const top = computed(() => r.value?.byReason.find(x => x.count && x.reason !== 'Not recorded') || null)
const maxReason = computed(() => Math.max(1, ...(r.value?.byReason.map(x => x.count) || [1])))

// ─── Stage × reason heat table ───
const heatReasons = computed(() => (r.value?.byReason || []).filter(x => x.count).map(x => x.reason))
const heatRows = computed(() => (r.value?.byStage || []).filter(x => x.count))

// ─── Breakdowns ───
const DIMENSIONS = [
  { key: 'byOwner', label: 'Salesperson' }, { key: 'byLeadSource', label: 'How you found them' }, { key: 'byGroup', label: 'Dealer group' },
  { key: 'byState', label: 'State' }, { key: 'byMonth', label: 'Month' },
] as const
const dim = useLocalStorage<string>('crm-lost-dim', 'byOwner')
const dimRows = computed<LostBreakdownRow[]>(() => ((r.value as any)?.[dim.value] || []) as LostBreakdownRow[])
const monthLabel = (k: string) => /^\d{4}-\d{2}$/.test(k) ? format(parseISO(`${k}-01`), 'MMM yyyy') : k
const topReasonsOf = (row: LostBreakdownRow) => Object.entries(row.reasons).sort((a, b) => b[1] - a[1]).slice(0, 3)

// ─── Deals ───
const reasonFilter = ref<string | null>(null)
const q = ref('')
const deals = computed(() => {
  const s = q.value.trim().toLowerCase()
  return (r.value?.deals || []).filter(d => (!reasonFilter.value || d.reason === reasonFilter.value)
    && (!s || `${d.dealershipName} ${d.dealershipCode} ${d.notes} ${d.competitor} ${d.ownerName} ${d.dealerGroup} ${d.city} ${d.state}`.toLowerCase().includes(s)))
})
const DEAL_LIMIT = 20
const showAll = ref(false)
const shownDeals = computed(() => showAll.value ? deals.value : deals.value.slice(0, DEAL_LIMIT))
function pickReason(reason: string) {
  reasonFilter.value = reasonFilter.value === reason ? null : reason
  showAll.value = false
  nextTick(() => document.getElementById('lost-deals')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
}
const fmtDate = (iso?: string | null) => iso ? format(new Date(iso), 'MMM d, yyyy') : ''

// ─── Fix a reason ───
const editing = ref<LostDeal | null>(null)
const editForm = ref({ lostReason: '', lostNotes: '', lostCompetitor: '' })
const editError = ref('')
const saving = ref(false)
function editReason(d: LostDeal) {
  editing.value = d
  editForm.value = { lostReason: d.reason === 'Not recorded' ? '' : d.reason, lostNotes: d.notes || '', lostCompetitor: d.competitor || '' }
  editError.value = ''
}
async function saveReason() {
  const d = editing.value, f = editForm.value
  if (!d) return
  if (!f.lostReason) { editError.value = 'Pick a reason'; return }
  if (f.lostReason === 'Other' && !f.lostNotes.trim()) { editError.value = 'Describe the reason in the notes'; return }
  saving.value = true
  try {
    await updateReason(d, { lostReason: f.lostReason, lostNotes: f.lostNotes.trim(), lostCompetitor: f.lostCompetitor.trim() })
    toast.success(`Reason saved for ${d.dealershipName}`)
    editing.value = null
    await reload()
  } catch (e: any) { toast.error(e?.data?.statusMessage || 'Could not save the reason') } finally { saving.value = false }
}

// ─── CSV ───
function exportCsv() {
  const rows = deals.value
  if (!rows.length) return
  const cols: [string, (d: LostDeal) => any][] = [
    ['Dealership ID', d => d.dealershipCode], ['Dealership', d => d.dealershipName], ['Reason', d => d.reason], ['Competitor', d => d.competitor],
    ['Notes', d => d.notes], ['Lost at stage', d => d.fromStage], ['Furthest stage', d => d.furthestStage], ['Had meeting', d => d.hadMeeting ? 'Yes' : 'No'],
    ['Lost date', d => d.lostAt ? format(new Date(d.lostAt), 'yyyy-MM-dd') : ''], ['Lost by', d => d.lostBy?.name || ''], ['Owner', d => d.ownerName],
    ['Lead source', d => d.leadSource], ['Dealer group', d => d.dealerGroup], ['Brands', d => (d.brands || []).join('; ')], ['City', d => d.city], ['State', d => d.state],
    ['Territory', d => d.territory], ['Days in pipeline', d => d.daysInPipeline ?? ''], ['Last template', d => d.lastEmail ? `${d.lastEmail.templateName}${d.lastEmail.version ? ` (${d.lastEmail.version})` : ''}` : ''],
    ['Reopened', d => d.reopenedAt ? format(new Date(d.reopenedAt), 'yyyy-MM-dd') : ''],
  ]
  const esc = (v: any) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  const csv = [cols.map(c => c[0]).join(','), ...rows.map(d => cols.map(c => esc(c[1](d))).join(','))].join('\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  a.download = `lost-deals-${format(new Date(), 'yyyy-MM-dd')}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
}
const openRow = ref<string | null>(null)
const keyOf = (d: LostDeal) => `${d.id || 'legacy'}-${d.dealershipId}`
const more = ref(false)
const shownReasons = computed(() => (r.value?.byReason || []).filter(x => x.count).sort((a, b) => b.count - a.count))

// ─── Reopen ───
const { updateDealership } = useCrmDealerships()
const back = ref<LostDeal | null>(null)
const backTo = ref('')
function askReopen(d: LostDeal) { back.value = d; backTo.value = OPEN_STAGES.includes(d.fromStage) ? d.fromStage : 'Outreach Active' }
async function reopen() {
  const d = back.value
  if (!d) return
  saving.value = true
  try { await updateDealership(d.dealershipId, { stage: backTo.value } as any); toast.success(`${d.dealershipName} is open again`); back.value = null; navigateTo(`/crm/new/dealership/${d.dealershipId}`) }
  catch (e: any) { toast.error(e?.data?.statusMessage || 'That did not save. Try again.') } finally { saving.value = false }
}
</script>

<template>
  <div class="c-page">
    <CrmNewSalesHead lead="Why dealers said no, so you can win the next one">
      <template #action><button type="button" class="c-btn is-line !px-3" aria-label="Load again" :disabled="loading" @click="reload(false)"><RefreshCw class="size-[18px]" :class="loading && 'animate-spin'" /></button><button type="button" class="c-btn is-line" :disabled="!deals.length" @click="exportCsv"><Download class="size-[18px]" />Export</button></template>
      <ClientOnly><CrmNewPeriod v-model="range" :ranges="RANGES" /><CrmNewPeople v-model="ownerId" with-inactive label="Salesperson" /><select v-model="stage" class="c-select" :class="stage !== 'all' && 'is-on'" aria-label="Lost at"><option value="all">Lost at any stage</option><option v-for="s in [...OPEN_STAGES, NURTURE_STAGE]" :key="s" :value="s">Lost at {{ s }}</option></select></ClientOnly>
    </CrmNewSalesHead>
    <div v-if="failed && !r" class="c-card c-empty" role="alert"><h2 class="c-h2">The lost deals did not load</h2><button type="button" class="c-btn is-line" @click="reload()">Try again</button></div>
    <div v-else-if="!r" class="c-empty" role="status"><Loader2 class="size-6 animate-spin" /><p>Loading your lost deals</p></div>
    <div v-else class="c-stack" :class="loading && 'opacity-60'">
      <div v-if="!r.total" class="c-card c-empty"><h2 class="c-h2">No lost deals here</h2><p>When you mark a dealer as lost, the app asks why. The reasons add up here.</p><button v-if="stage !== 'all'" type="button" class="c-btn is-line" @click="stage = 'all'">Show every stage</button></div>
      <template v-else>
        <section class="c-card c-pad"><h2 class="ls-h">{{ top ? `Top reason: ${top.reason}` : 'No reasons written down yet' }}</h2><p class="c-mid mb-5">{{ plural(r.total, 'deal') }} lost{{ r.afterMeeting ? `, ${r.afterMeeting} of them after a meeting` : '' }}. Press a reason to see those dealers.</p>
          <div class="c-hbars is-pct"><button v-for="(x, i) in shownReasons" :key="x.reason" type="button" :class="!i && 'is-top'" :aria-pressed="reasonFilter === x.reason" @click="pickReason(x.reason)"><span>{{ x.reason }}</span><span class="is-track"><i :style="{ width: `${(x.count / maxReason) * 100}%` }" /></span><span class="is-val">{{ x.count }} <small>{{ x.pct }}%</small></span></button></div></section>
        <div v-if="r.unrecorded && canEdit" class="c-say is-warn flex flex-wrap items-center justify-between gap-3"><span>{{ plural(r.unrecorded, 'lost deal') }} {{ r.unrecorded === 1 ? 'has' : 'have' }} no reason yet.</span><button type="button" class="c-btn is-line" style="color: var(--c-ink)" @click="reasonFilter = 'Not recorded'">Show {{ r.unrecorded === 1 ? 'it' : 'them' }}</button></div>

        <section id="lost-deals" class="c-card scroll-mt-4">
          <div class="c-cardhead"><div class="flex items-center gap-3 flex-wrap"><h2 class="c-h2">{{ plural(deals.length, 'dealer') }}</h2><button v-if="reasonFilter" type="button" class="c-chip is-on" @click="reasonFilter = null">{{ reasonFilter }}<X class="size-4" /></button></div><label class="c-find"><SearchIcon class="size-[18px]" /><input v-model="q" class="c-input" placeholder="Find a dealer, note or competitor" aria-label="Find a lost deal"></label></div>
          <div class="c-tablewrap"><table class="c-table table-plain is-cards"><thead><tr><th>Dealer</th><th>Lost on</th><th>Why</th><th>How far it got</th><th>Try again</th><th /></tr></thead>
            <tbody><template v-for="d in shownDeals" :key="keyOf(d)"><tr class="is-tap" @click="openRow = openRow === keyOf(d) ? null : keyOf(d)"><td class="is-name">{{ d.dealershipName }}<small>{{ [d.city, d.state].filter(Boolean).join(', ') }}</small></td><td data-l="Lost on" class="whitespace-nowrap">{{ fmtDate(d.lostAt) }}</td><td data-l="Why"><span :class="d.reason === 'Not recorded' && 'c-warn'">{{ d.reason === 'Not recorded' ? 'No reason yet' : d.reason }}</span><small v-if="d.competitor">to {{ d.competitor }}</small></td><td data-l="How far it got"><CrmStepStrip v-if="d.fromStage" :stage="d.furthestStage || d.fromStage" /><span v-else class="c-mute">Not known</span></td><td data-l="Try again" class="whitespace-nowrap">{{ d.revisitDate ? fmtDate(`${d.revisitDate.slice(0, 10)}T12:00:00`) : 'No date' }}</td>
              <td class="is-end"><span v-if="d.reopenedAt" class="c-tag is-good"><Undo2 class="size-4" />Open again</span><button v-else type="button" class="c-link" :aria-expanded="openRow === keyOf(d)" @click.stop="openRow = openRow === keyOf(d) ? null : keyOf(d)">Details<ChevronDown class="size-4 transition-transform" :class="openRow === keyOf(d) && 'rotate-180'" /></button></td></tr>
              <tr v-if="openRow === keyOf(d)" class="ls-x"><td colspan="6"><dl><div class="is-wide"><dt>Notes</dt><dd>{{ d.notes || 'No notes' }}</dd></div><div><dt>Lost at</dt><dd>{{ d.fromStage || 'Before the app kept track' }}{{ d.hadMeeting ? ', after a meeting' : '' }}</dd></div><div><dt>Salesperson</dt><dd>{{ d.ownerName || 'Nobody' }}</dd></div><div><dt>Time in the pipeline</dt><dd>{{ d.daysInPipeline != null ? plural(d.daysInPipeline, 'day') : 'Not known' }}</dd></div><div v-if="d.dealerGroup"><dt>Dealer group</dt><dd>{{ d.dealerGroup }}</dd></div><div v-if="d.reopenedAt"><dt>Opened again</dt><dd>{{ fmtDate(d.reopenedAt) }}</dd></div></dl>
                <div class="c-chips"><NuxtLink :to="`/crm/new/dealership/${d.dealershipId}?tab=history`" class="c-btn is-soft">Open dealer</NuxtLink><template v-if="canEdit && !d.reopenedAt"><button type="button" class="c-btn is-line" @click="askReopen(d)"><Undo2 class="size-[18px]" />Reopen</button><button type="button" class="c-btn is-line" @click="editReason(d)">{{ d.reason === 'Not recorded' ? 'Add the reason' : 'Change the reason' }}</button></template></div></td></tr></template>
              <tr v-if="!deals.length"><td colspan="6"><p class="c-mid py-6 text-center">No deal matches.</p></td></tr></tbody></table></div>
          <button v-if="deals.length > DEAL_LIMIT" type="button" class="c-btn ls-more" @click="showAll = !showAll">{{ showAll ? 'Show fewer' : `Show all ${deals.length}` }}</button></section>

        <div class="flex flex-wrap justify-between gap-3"><p class="c-mid">{{ includeReopened ? 'Deals you opened again are in the list.' : `Deals you opened again are hidden${r.reopened ? ` (${r.reopened})` : ''}.` }} <button type="button" class="c-link" @click="includeReopened = !includeReopened">{{ includeReopened ? 'Hide them' : 'Show them' }}</button></p><button type="button" class="c-link" :aria-expanded="more" @click="more = !more">{{ more ? 'Hide the breakdown' : 'Where and with whom you lose' }}<ChevronDown class="size-4 transition-transform" :class="more && 'rotate-180'" /></button></div>
        <template v-if="more">
          <section class="c-card"><h2 class="c-h2 c-pad !pb-2">Where you lose them, and why</h2><div class="c-tablewrap"><table class="c-table table-plain"><thead><tr><th>Lost at</th><th class="is-num">Deals</th><th v-for="x in heatReasons" :key="x" class="is-num !whitespace-normal !align-bottom">{{ x }}</th></tr></thead><tbody><tr v-for="row in heatRows" :key="row.key"><td class="is-name">{{ row.key }}</td><td class="is-num"><b class="font-semibold">{{ row.count }}</b></td><td v-for="x in heatReasons" :key="x" class="is-num">{{ row.reasons[x] || '' }}</td></tr></tbody></table></div>
            <p v-if="r.competitors.length" class="c-pad c-mid border-t" style="border-color: var(--c-line)">Lost to {{ r.competitors.map(c => `${c.name} (${c.count})`).join(', ') }}</p></section>
          <section class="c-card"><div class="c-cardhead"><h2 class="c-h2">Lost deals by</h2><select v-model="dim" class="c-select" aria-label="Compare lost deals by"><option v-for="d in DIMENSIONS" :key="d.key" :value="d.key">{{ d.label }}</option></select></div><div class="c-tablewrap"><table class="c-table table-plain is-cards"><thead><tr><th>{{ DIMENSIONS.find(d => d.key === dim)?.label }}</th><th class="is-num">Lost</th><th class="is-num">Share</th><th>Main reasons</th></tr></thead><tbody><tr v-for="row in dimRows" :key="row.key"><td class="is-name">{{ dim === 'byMonth' ? monthLabel(row.key) : row.key }}</td><td class="is-num" data-l="Lost">{{ row.count }}</td><td class="is-num" data-l="Share">{{ row.pct }}%</td><td data-l="Main reasons">{{ topReasonsOf(row).map(([a, n]) => `${a} (${n})`).join(', ') }}</td></tr></tbody></table></div></section>
        </template>
      </template>
    </div>

    <Dialog :open="!!editing" @update:open="(o: boolean) => { if (!o) editing = null }"><DialogContent class="sm:max-w-lg"><DialogHeader><DialogTitle>Why did {{ editing?.dealershipName }} say no?</DialogTitle><DialogDescription>This changes the reason on this lost deal.</DialogDescription></DialogHeader><CrmLostReasonFields v-model="editForm" :error="editError" /><DialogFooter><Button variant="outline" @click="editing = null">Cancel</Button><Button :disabled="saving" @click="saveReason">Save reason</Button></DialogFooter></DialogContent></Dialog>
    <Dialog :open="!!back" @update:open="(o: boolean) => { if (!o) back = null }"><DialogContent class="sm:max-w-md"><DialogHeader><DialogTitle>Open {{ back?.dealershipName }} again?</DialogTitle><DialogDescription>It goes back to your open deals. The lost deal stays in the history.</DialogDescription></DialogHeader><label><span class="c-label">Put it back at</span><select v-model="backTo" class="c-select is-wide"><option v-for="s in OPEN_STAGES" :key="s" :value="s">{{ s }}</option></select></label><DialogFooter><Button variant="outline" @click="back = null">Cancel</Button><Button :disabled="saving" @click="reopen">Reopen</Button></DialogFooter></DialogContent></Dialog>
  </div>
</template>

<style scoped>
.ls-h { font-size: 22px; line-height: 30px; font-weight: 600; } .c-hbars button { border-radius: 8px; } .c-hbars button:hover > :first-child, .c-hbars button[aria-pressed="true"] > :first-child { color: var(--c-blueink); text-decoration: underline; text-underline-offset: 3px; }
.ls-x td { border-top: 0; padding-top: 0; } .ls-x dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 14px 28px; background: var(--c-bg); border-radius: 12px; padding: 16px; margin-bottom: 12px; } .ls-x dt { font-size: 14px; line-height: 20px; color: var(--c-mute); } .ls-x .is-wide { grid-column: 1 / -1; }
.ls-more { width: 100%; color: var(--c-blueink); border-top: 1px solid var(--c-line); border-radius: 0 0 16px 16px; }
@media (width < 700px) { .c-table.is-cards .ls-x td { display: block; text-align: left; } .c-table.is-cards .ls-x { border-top: 0; } }
</style>
