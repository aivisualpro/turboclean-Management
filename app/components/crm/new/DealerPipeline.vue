<script setup lang="ts">
import type { CrmDealership, CrmStageChange, CrmStageDurations } from '~/composables/useCrmDealerships'
import { formatDuration as short } from '~/composables/useCrmDealerships'
import { Clock, Download, Trophy, XCircle } from 'lucide-vue-next'
import { format, formatDistanceToNow } from 'date-fns'
import { DEALERSHIP_STAGES } from '~/constants/crm'

/** How one dealer moved through the stages, and how long each took. */
const props = defineProps<{ dealership: CrmDealership, history: CrmStageChange[], durations: CrmStageDurations }>()
const formatDuration = (ms: number | null) => { const d = Math.floor((ms || 0) / 86_400_000); return d >= 1 ? `${d} day${d === 1 ? '' : 's'}` : short(ms) }
const newest = computed(() => [...props.history].sort((a, b) => b.changedAt.localeCompare(a.changedAt)))
const since = computed(() => props.dealership.stageChangedAt || newest.value[0]?.changedAt || props.dealership.createdAt)
const started = computed(() => newest.value.at(-1)?.changedAt || props.dealership.createdAt)
const closed = computed(() => ['Won', 'Lost'].includes(props.dealership.stage) ? newest.value.find(h => h.toStage === props.dealership.stage) || null : null)
const here = computed(() => Date.now() - new Date(since.value).getTime())
const whole = computed(() => (closed.value ? new Date(closed.value.changedAt).getTime() : Date.now()) - new Date(started.value).getTime())
const stages = computed(() => DEALERSHIP_STAGES.filter(s => props.durations[s]).map(s => ({ s, ...props.durations[s]! })))
const most = computed(() => Math.max(1, ...stages.value.map(r => r.totalMs)))
const SOURCE: Record<string, string> = { create: 'Added to the list', bulk: 'Changed with others at once', convert: 'Deal won', revert: 'Customer record removed', backfill: 'Filled in by the app', migration: 'Moved to the new stages', api: 'Changed by another system' }
const LABEL: Record<string, string> = { create: 'Created', manual: 'Manual', bulk: 'Bulk update', convert: 'Won → Dealer', revert: 'Dealer deleted', backfill: 'Backfilled', migration: 'Pipeline upgrade', api: 'API' }
function exportCsv() {
  const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const head = ['Dealership ID', 'Dealership', 'Previous stage', 'New stage', 'Date', 'Time', 'Time zone', 'Changed at (UTC)', 'User', 'User email', 'Days in previous stage', 'Source', 'Note']
  const rows = props.history.map(h => [h.dealershipCode, h.dealershipName, h.fromStage || '', h.toStage, h.date, h.time, h.timeZone, h.changedAt, h.user?.name, h.user?.email, h.durationInPreviousStageMs == null ? '' : (h.durationInPreviousStageMs / 86_400_000).toFixed(2), LABEL[h.source] || h.source, h.note].map(esc).join(','))
  const el = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([[head.map(esc).join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' })), download: `${props.dealership.dealershipId}_stage_history.csv` })
  el.click(); URL.revokeObjectURL(el.href)
}
</script>

<template>
  <div class="c-stack">
    <section class="c-card c-answer" :class="dealership.stage === 'Won' && 'is-good'"><span><component :is="dealership.stage === 'Won' ? Trophy : dealership.stage === 'Lost' ? XCircle : Clock" class="size-6" :stroke-width="1.75" /></span><div><h2>{{ closed ? `${dealership.stage} after ${formatDuration(whole)}` : `At “${dealership.stage}” for ${formatDuration(here)}` }}</h2><p>{{ closed ? `From ${format(new Date(started), 'MMM d, yyyy')} to ${format(new Date(closed.changedAt), 'MMM d, yyyy')}.` : `Since ${format(new Date(since), 'MMMM d, yyyy')}. In your list for ${formatDuration(whole)} in all.` }}<template v-if="newest[0]"> Last moved by {{ newest[0].user?.name || 'the app' }}, {{ formatDistanceToNow(new Date(newest[0].changedAt), { addSuffix: true }) }}.</template></p></div></section>
    <div class="c-cols">
      <section class="c-card"><div class="c-cardhead"><h2 class="c-h2">Every move</h2><button v-if="history.length" type="button" class="c-btn is-line" @click="exportCsv"><Download class="size-[18px]" />Export</button></div>
        <ol class="c-rows border-t" style="border-color: var(--c-line)"><li v-for="h in newest" :key="h.id" class="!items-start"><div class="min-w-0 flex-1"><p class="font-semibold">{{ h.toStage }}</p><p class="c-mid">{{ h.fromStage ? `Was at ${h.fromStage}${h.durationInPreviousStageMs != null ? ` for ${formatDuration(h.durationInPreviousStageMs)}` : ''}` : 'Start' }}</p><p v-if="h.note || SOURCE[h.source]" class="c-mute">{{ [SOURCE[h.source], h.note].filter(Boolean).join('. ') }}</p></div><p class="c-mute text-right shrink-0" :title="format(new Date(h.changedAt), 'PPpp')">{{ format(new Date(h.changedAt), 'MMM d, yyyy') }}<br>{{ h.user?.name || 'The app' }}</p></li><li v-if="!history.length" class="c-mid">No moves yet.</li></ol></section>
      <section class="c-card c-pad"><h2 class="c-h2 mb-4">Time at each stage</h2>
        <ul v-if="stages.length" class="c-hbars"><li v-for="r in stages" :key="r.s" :class="r.current && 'is-top'"><span>{{ r.s }}<small v-if="r.current || r.stints > 1" class="c-mute block">{{ [r.current ? 'now' : '', r.stints > 1 ? `${r.stints} times` : ''].filter(Boolean).join(', ') }}</small></span><span class="is-track"><i :style="{ width: `${Math.max(2, r.totalMs / most * 100)}%` }" /></span><span class="is-val">{{ formatDuration(r.totalMs) }}</span></li></ul><p v-else class="c-mid">Nothing to show yet.</p></section>
    </div>
  </div>
</template>
