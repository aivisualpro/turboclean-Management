<script setup lang="ts">
import type { CrmDealership, PipelineReport } from '~/composables/useCrmDealerships'
import { CalendarCheck, ChevronRight, CircleAlert, Clock, Columns3, Download, FileText, Footprints, List, Loader2, Mail, Phone, RefreshCw, Search as SearchIcon, Trophy } from 'lucide-vue-next'
import { format } from 'date-fns'
import { NURTURE_STAGE, OPEN_STAGES, QUEUE_STAGES, STALLED_STAGE_DAYS } from '~/constants/crm'
import { CRM_STEPS, crmStepIndex } from '~/constants/crm-steps'
import { crmClock, crmDay, crmLate } from '~/lib/crmWords'

definePageMeta({ layout: 'crm', crmScreen: true })
/**
 * Every open dealer in the five steps, the ones that need somebody first. The real stage stays on each card.
 * ?tab=time is the stage report of the earlier pipeline page, with the same numbers and the same export.
 */
const { setHeader } = usePageHeader()
setHeader({ title: 'Pipeline', icon: 'i-lucide-git-branch' })
const route = useRoute()
const timeTab = computed(() => route.query.tab === 'time')
const { user: me } = useAuth()
const mine = computed(() => String((me.value as any)?.id || ''))
const who = useLocalStorage<string>('crm-pipe-who', 'all')
const ownerId = computed(() => who.value === 'mine' ? mine.value : who.value === 'all' ? '' : who.value)

const { dealerships, loadError, fetchDealerships, fetchPipelineReport } = useCrmDealerships()
const ready = ref(false)
async function load() { try { await fetchDealerships() } catch { /* loadError says it */ } ready.value = true }
onMounted(() => { if (dealerships.value.length) ready.value = true; load() })

// ─── Active ───
const asList = useLocalStorage<boolean>('crm-pipe-list', false)
const days = (d: CrmDealership) => Math.max(0, Math.floor((Date.now() - new Date(d.stageChangedAt || d.createdAt).getTime()) / 86_400_000))
const here = (n: number) => n ? `${n} day${n === 1 ? '' : 's'} here` : 'Since today'
const pool = computed(() => dealerships.value.filter(d => !d.archivedAt && !d.dealerId && (!ownerId.value || d.assignedUserId === ownerId.value)))
const nextOf = (d: CrmDealership) => d.interactionSummary?.nextAction || null
/** 0 late, 1 nothing planned for somebody you already talk to, 2 planned, 3 still to research. */
function rank(d: CrmDealership) { const n = nextOf(d); if (crmLate(n?.date)) return 0; if (n?.date) return 2; return QUEUE_STAGES.includes(d.stage) ? 3 : 1 }
const open = computed(() => pool.value.filter(d => OPEN_STAGES.includes(d.stage)).map(d => ({ d, r: rank(d), n: nextOf(d), days: days(d) }))
  .sort((a, b) => a.r - b.r || (a.n?.date || '9').localeCompare(b.n?.date || '9') || b.days - a.days))
const needs = computed(() => open.value.filter(x => x.r < 2))
const onlyNeeds = ref(false)
const shown = computed(() => onlyNeeds.value ? needs.value : open.value)
const later = computed(() => pool.value.filter(d => d.stage === NURTURE_STAGE).length)
const HINT: Record<string, string> = { find: 'Research them', reach: 'Call, email or visit', talk: 'They answered', meet: 'Sit down together', close: 'Agree and sign' }
const cols = computed(() => CRM_STEPS.map((s, i) => { const list = shown.value.filter(x => crmStepIndex(x.d.stage) === i); return { ...s, i, list, top: list.slice(0, 5) } }))
const ICON: Record<string, any> = { call: Phone, visit: Footprints, email: Mail, meeting: CalendarCheck, proposal: FileText, research: SearchIcon }
function step(x: { d: CrmDealership, r: number, n: any }) {
  if (x.r === 1) return { icon: CircleAlert, text: 'No next step', warn: true }
  if (x.r === 3) return { icon: SearchIcon, text: x.d.stage === 'Ready to Contact' ? 'First contact' : 'Research', warn: false }
  const late = crmLate(x.n.date); const day = crmDay(x.n.date)
  const verb = ({ call: 'Call', visit: 'Visit', email: 'Email', meeting: 'Meeting', proposal: 'Proposal', research: 'Research' } as any)[x.n.type || ''] || 'Follow up'
  return { icon: ICON[x.n.type || ''] || RefreshCw, text: late ? `${verb}, ${late}` : `${verb} ${x.n.time && day === 'today' ? `at ${crmClock(x.n.time)}` : day}`, warn: !!late }
}
const limit = ref(40)
watch([who, onlyNeeds], () => { limit.value = 40 })
const lead = computed(() => timeTab.value ? 'How long dealers stay in each step, and how long a deal takes' : !ready.value ? 'Your open deals, step by step' : `${open.value.length} dealer${open.value.length === 1 ? '' : 's'} on the way to a deal. ${needs.value.length ? `${needs.value.length} need${needs.value.length === 1 ? 's' : ''} you.` : 'Nobody is waiting for you.'}`)

// ─── Time in each step ───
const report = ref<PipelineReport | null>(null)
const pending = ref(false)
const failed = ref(false)
async function loadReport() { pending.value = true; failed.value = false; try { report.value = await fetchPipelineReport({ assignedUserId: ownerId.value || undefined }) } catch { failed.value = true } finally { pending.value = false } }
onMounted(() => watch([timeTab, ownerId], () => { if (timeTab.value) loadReport() }, { immediate: true }))
const stages = computed(() => report.value?.stages || [])
const maxAvg = computed(() => Math.max(1, ...stages.value.map(s => s.avgDays ?? 0)))
const won = computed(() => report.value?.timeToClose.won)
const lost = computed(() => report.value?.timeToClose.lost)
const fmtDays = (d: number | null | undefined) => {
  if (d == null) return 'none yet'
  if (d < 1) { const h = Math.round(d * 24); return h < 1 ? 'under an hour' : `${h} hour${h === 1 ? '' : 's'}` }
  const n = Math.round(d * 10) / 10
  return `${n} day${n === 1 ? '' : 's'}`
}
const slow = computed(() => [...stages.value].filter(s => OPEN_STAGES.includes(s.stage) && s.avgDays != null).sort((a, b) => b.avgDays! - a.avgDays!)[0] || null)
const stuck = (s: { stage: string, currentMaxDays: number | null }) => (s.currentMaxDays ?? 0) > STALLED_STAGE_DAYS && OPEN_STAGES.includes(s.stage)

function exportCsv() {
  if (!report.value) return
  const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const head = ['Stage', 'In stage now', 'Avg days in stage (current)', 'Longest current (days)', 'Completed stints', 'Avg days in stage (completed)', 'Median days', 'Longest (days)']
  const rows = stages.value.map(s => [s.stage, s.currentCount, s.currentAvgDays, s.currentMaxDays, s.completedCount, s.avgDays, s.medianDays, s.maxDays].map(esc).join(','))
  const closes = [[], ['Time to close', 'Count', 'Avg days', 'Median days', 'Fastest', 'Slowest'],
    ['Won', won.value?.count, won.value?.avgDays, won.value?.medianDays, won.value?.minDays, won.value?.maxDays],
    ['Lost', lost.value?.count, lost.value?.avgDays, lost.value?.medianDays, lost.value?.minDays, lost.value?.maxDays]].map(r => r.map(esc).join(','))
  const blob = new Blob([[head.map(esc).join(','), ...rows, ...closes].join('\n')], { type: 'text/csv;charset=utf-8;' })
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `pipeline_${new Date().toISOString().slice(0, 10)}.csv` })
  a.click(); URL.revokeObjectURL(a.href)
}
</script>

<template>
  <div class="c-page">
    <CrmNewSalesHead :lead="lead">
      <template #action>
        <ClientOnly><CrmNewPeople v-model="who" everyone="Everyone’s dealers" label="Whose dealers" /></ClientOnly>
        <button v-if="timeTab" type="button" class="c-btn is-line" :disabled="!report" @click="exportCsv"><Download class="size-[18px]" />Export</button>
        <button v-else type="button" class="c-btn is-line" @click="asList = !asList"><component :is="asList ? Columns3 : List" class="size-[18px]" />{{ asList ? 'Show in steps' : 'Show as a list' }}</button>
      </template>
    </CrmNewSalesHead>

    <template v-if="!timeTab">
      <div v-if="loadError && !dealerships.length" class="c-card c-empty" role="alert"><h2 class="c-h2">Your dealers did not load</h2><button type="button" class="c-btn is-line" @click="load">Try again</button></div>
      <div v-else-if="!ready" class="c-empty" role="status"><Loader2 class="size-6 animate-spin" /><p>Loading your dealers</p></div>
      <div v-else-if="!open.length" class="c-card c-empty"><h2 class="c-h2">No open deals here</h2><p>Dealers you add or find show up here until they are won or lost.</p><NuxtLink to="/crm/new/dealership" class="c-btn is-pri">Open Dealers</NuxtLink></div>
      <template v-else>
        <div v-if="needs.length" class="c-bar"><div class="c-pick"><button type="button" :aria-pressed="!onlyNeeds" @click="onlyNeeds = false">All {{ open.length }}</button><button type="button" :aria-pressed="onlyNeeds" @click="onlyNeeds = true">Needs you {{ needs.length }}</button></div></div>

        <div v-if="!asList" class="pb" data-testid="board">
          <section v-for="c in cols" :key="c.key" :class="`is-${c.i}`" :aria-label="`${c.label}, ${c.list.length} dealers`">
            <header><h2>{{ c.label }}<span>{{ c.list.length }}</span></h2><p>{{ HINT[c.key] }}</p></header>
            <NuxtLink v-for="x in c.top" :key="x.d.id" :to="`/crm/new/dealership/${x.d.id}`" class="pb-card"><b>{{ x.d.name }}</b><span>{{ x.d.stage }}</span><span>{{ here(x.days) }}</span><em :class="step(x).warn && 'is-warn'"><component :is="step(x).icon" class="size-4 shrink-0" />{{ step(x).text }}</em></NuxtLink>
            <p v-if="!c.list.length" class="pb-none">Nobody here</p>
            <NuxtLink v-if="c.list.length > c.top.length" class="c-link" :to="{ path: '/crm/new/dealership', query: { stage: `step:${c.key}`, ...(ownerId ? { owner: ownerId } : {}) } }">See all {{ cols[c.i]!.list.length }}</NuxtLink>
          </section>
        </div>

        <section v-else class="c-card"><div class="c-tablewrap"><table class="c-table table-plain is-cards"><thead><tr><th>Dealer</th><th>How far</th><th>Time in stage</th><th>What’s next</th><th /></tr></thead>
          <tbody><tr v-for="x in shown.slice(0, limit)" :key="x.d.id" class="is-tap" @click="navigateTo(`/crm/new/dealership/${x.d.id}`)"><td class="is-name">{{ x.d.name }}<small v-if="x.d.assignedUserName">{{ x.d.assignedUserName }}</small></td><td data-l="How far"><CrmStepStrip :stage="x.d.stage" /></td><td data-l="Time in stage" class="whitespace-nowrap">{{ x.days ? `${x.days} day${x.days === 1 ? '' : 's'}` : 'Since today' }}</td><td data-l="What’s next"><span class="inline-flex items-center gap-2" :class="step(x).warn && 'c-warn'"><component :is="step(x).icon" class="size-[18px] shrink-0" />{{ step(x).text }}</span></td><td class="is-end"><NuxtLink class="c-link" :to="`/crm/new/dealership/${x.d.id}`" @click.stop>Open<ChevronRight class="size-4" /></NuxtLink></td></tr></tbody></table></div>
          <button v-if="shown.length > limit" type="button" class="c-btn pb-more" @click="limit += 60">Show more ({{ shown.length - limit }} left)</button></section>
        <p v-if="later" class="c-mid mt-4">{{ later }} dealer{{ later === 1 ? ' is' : 's are' }} set aside for later. <NuxtLink class="c-link" :to="{ path: '/crm/new/dealership', query: { stage: NURTURE_STAGE, ...(ownerId ? { owner: ownerId } : {}) } }">See them</NuxtLink></p>
      </template>
    </template>

    <template v-else>
      <div v-if="failed && !report" class="c-card c-empty" role="alert"><h2 class="c-h2">The report did not load</h2><button type="button" class="c-btn is-line" @click="loadReport">Try again</button></div>
      <div v-else-if="!report" class="c-empty" role="status"><Loader2 class="size-6 animate-spin" /><p>Adding up the days</p></div>
      <div v-else class="c-stack" :class="pending && 'opacity-60'">
        <section class="c-card c-answer"><span><Clock class="size-6" :stroke-width="1.75" /></span><div><h2>{{ slow ? `Dealers stay longest in ${slow.stage}` : 'No dealer has moved on yet' }}</h2><p>{{ slow ? `${fmtDays(slow.avgDays)} on average before they move on.` : 'Once dealers move from stage to stage, you see here where they wait.' }}</p></div></section>
        <div class="c-nums is-2">
          <div v-for="c in [{ k: 'won', l: 'to win a deal', s: won }, { k: 'lost', l: 'before a deal is lost', s: lost }]" :key="c.k" class="c-card"><b class="first-letter:uppercase">{{ fmtDays(c.s?.avgDays) }}</b><span>{{ c.l }}, on average</span><small v-if="c.s?.count">{{ c.s.count }} deal{{ c.s.count === 1 ? '' : 's' }}. Usually {{ fmtDays(c.s.medianDays) }}, fastest {{ fmtDays(c.s.minDays) }}, slowest {{ fmtDays(c.s.maxDays) }}.</small></div>
        </div>
        <section class="c-card"><div class="c-cardhead"><div><h2 class="c-h2">Every stage</h2><p class="c-mid">Press a stage to see its dealers. {{ report.totalDealerships }} active dealers.</p></div><NuxtLink :to="{ path: '/crm/new/dealership', query: { view: 'stalled' } }" class="c-link">Stuck for over {{ STALLED_STAGE_DAYS }} days</NuxtLink></div>
          <div class="c-tablewrap"><table class="c-table table-plain is-cards"><thead><tr><th>Stage</th><th class="is-num">There now</th><th class="is-num">Waiting, average</th><th class="is-num">Longest wait</th><th class="is-num">Moved on</th><th>It took, average</th><th class="is-num">Usually</th><th class="is-num">Longest</th></tr></thead>
            <tbody><tr v-for="s in stages" :key="s.stage" class="is-tap" @click="navigateTo({ path: '/crm/new/dealership', query: { stage: s.stage } })"><td class="is-name"><NuxtLink :to="{ path: '/crm/new/dealership', query: { stage: s.stage } }" @click.stop>{{ s.stage }}</NuxtLink></td><td class="is-num" data-l="There now">{{ s.currentCount }}</td><td class="is-num" data-l="Waiting, average">{{ s.currentCount ? fmtDays(s.currentAvgDays) : '' }}</td><td class="is-num" data-l="Longest wait" :class="stuck(s) && 'c-warn'">{{ s.currentCount ? fmtDays(s.currentMaxDays) : '' }}</td><td class="is-num" data-l="Moved on">{{ s.completedCount }}</td><td data-l="It took, average"><span v-if="s.completedCount" class="pb-bar"><i :style="{ width: `${((s.avgDays ?? 0) / maxAvg) * 100}%` }" /></span>{{ s.completedCount ? fmtDays(s.avgDays) : '' }}</td><td class="is-num" data-l="Usually">{{ s.completedCount ? fmtDays(s.medianDays) : '' }}</td><td class="is-num" data-l="Longest">{{ s.completedCount ? fmtDays(s.maxDays) : '' }}</td></tr></tbody></table></div></section>
        <section v-if="report.recentWins.length" class="c-card"><h2 class="c-h2 c-pad !pb-2 flex items-center gap-2"><Trophy class="size-5" style="color: var(--c-green)" :stroke-width="1.75" />Won lately</h2>
          <div class="c-tablewrap"><table class="c-table table-plain is-cards"><thead><tr><th>Dealer</th><th>Started</th><th>Won</th><th>Won by</th><th class="is-num">Stage changes</th><th class="is-num">It took</th></tr></thead><tbody><tr v-for="w in report.recentWins" :key="w.id" class="is-tap" @click="navigateTo(`/crm/new/dealership/${w.id}?tab=pipeline`)"><td class="is-name">{{ w.name }}<small v-if="w.assignedUserName">{{ w.assignedUserName }}</small></td><td data-l="Started" class="whitespace-nowrap">{{ format(new Date(w.startedAt), 'MMM d, yyyy') }}</td><td data-l="Won" class="whitespace-nowrap">{{ format(new Date(w.closedAt), 'MMM d, yyyy') }}</td><td data-l="Won by">{{ w.closedBy }}</td><td class="is-num" data-l="Stage changes">{{ w.stageChanges }}</td><td class="is-num" data-l="It took"><b class="font-semibold">{{ fmtDays(w.days) }}</b></td></tr></tbody></table></div></section>
      </div>
    </template>
  </div>
</template>

<style scoped>
.pb { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; align-items: start; }
.pb > section { display: grid; gap: 10px; min-width: 0; --s: var(--c-past); } .pb > .is-0 { --s: color-mix(in srgb, var(--c-blue) 30%, var(--c-card)); } .pb > .is-1 { --s: color-mix(in srgb, var(--c-blue) 50%, var(--c-card)); } .pb > .is-2 { --s: color-mix(in srgb, var(--c-blue) 72%, var(--c-card)); } .pb > .is-3 { --s: var(--c-blue); } .pb > .is-4 { --s: color-mix(in srgb, var(--c-blue) 65%, var(--c-navy)); }
.pb header { border-top: 6px solid var(--s); border-radius: 3px 3px 0 0; padding: 8px 2px 2px; } .pb h2 { display: flex; justify-content: space-between; font-size: 18px; line-height: 26px; font-weight: 600; } .pb header p { font-size: 14px; line-height: 20px; color: var(--c-mid); }
.pb-card { display: grid; gap: 1px; background: var(--c-card); border: 1px solid var(--c-line); border-radius: 12px; padding: 12px 14px; transition: border-color .15s; } .pb-card:hover { border-color: var(--c-blue); } .pb-card b { font-weight: 600; line-height: 22px; overflow-wrap: anywhere; } .pb-card span { font-size: 14px; line-height: 20px; color: var(--c-mid); }
.pb-card em { font-style: normal; font-size: 15px; line-height: 20px; font-weight: 500; display: flex; gap: 8px; align-items: center; border-top: 1px solid var(--c-line); margin-top: 9px; padding-top: 9px; } .pb-card em svg { color: var(--c-blueink); } .pb-card em.is-warn, .pb-card em.is-warn svg { color: var(--c-amber); }
.pb-none { color: var(--c-mute); font-size: 15px; padding: 12px 2px; } .pb .c-link { padding: 6px 2px; }
.pb-more { width: 100%; color: var(--c-blueink); border-top: 1px solid var(--c-line); border-radius: 0 0 16px 16px; }
.c-nums.is-2 { grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); }
.pb-bar { display: inline-block; vertical-align: middle; width: 64px; height: 8px; border-radius: 4px; background: var(--c-off); overflow: hidden; margin-right: 10px; } .pb-bar i { display: block; height: 100%; background: var(--c-blue); border-radius: 4px; }
@media (width < 1050px) { .pb { grid-template-columns: repeat(5, 220px); overflow-x: auto; margin: 0 -16px; padding: 0 16px 8px; } }
@media (width < 700px) { .pb { grid-template-columns: minmax(0, 1fr); overflow: visible; margin: 0; padding: 0; gap: 20px; } .pb-bar { display: none; } }
</style>
