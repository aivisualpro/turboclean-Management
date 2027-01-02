<script setup lang="ts">
import type { TimeEntry, TimeReport } from '~/composables/useCrmTime'
import { money } from '~/composables/useCrmWon'
import { localDay } from '~/composables/useCrmDealerships'
import { RefreshCw, Loader2, Plus, Clock, Pencil, Trash2, Timer as TimerIcon } from 'lucide-vue-next'
import { toast } from 'vue-sonner'
import { format, subDays, startOfYear, startOfWeek, parseISO } from 'date-fns'
import { TIME_CATEGORIES, TIME_CATEGORY_MAP, formatMinutes } from '~/constants/crm'

definePageMeta({ layout: 'crm', crmScreen: true })

/**
 * Time & ROI — where the time goes, and what it produces:
 * hours → meetings → dealerships won → revenue.
 */
const { setHeader } = usePageHeader()
setHeader({ title: 'Reports', icon: 'i-lucide-timer' })

const { version, list, report: getReport, update, remove } = useCrmTime()
const { user: me } = useAuth()

const RANGES = [
  { key: 'week', label: 'This week' }, { key: '7', label: 'Last 7 days' }, { key: '30', label: 'Last 30 days' },
  { key: '90', label: 'Last 90 days' }, { key: 'ytd', label: 'This year' }, { key: 'all', label: 'All time' },
] as const
const range = useLocalStorage<string>('crm-time-range', '30')
const scope = useLocalStorage<string>('crm-time-scope', 'mine')
const fromDate = computed(() => {
  const now = new Date()
  if (range.value === 'all') return undefined
  if (range.value === 'week') return localDay(startOfWeek(now, { weekStartsOn: 1 }))
  if (range.value === 'ytd') return localDay(startOfYear(now))
  return localDay(subDays(now, Number(range.value) - 1))
})

const report = ref<TimeReport | null>(null)
const entries = ref<TimeEntry[]>([])
const loading = ref(false)
const failed = ref(false)
async function reload(quiet = true) {
  loading.value = true; failed.value = false
  try {
    const q = { from: fromDate.value, scope: scope.value }
    const [rep, l] = await Promise.all([getReport(q), list(q)])
    report.value = rep
    entries.value = l.entries
    if (!quiet) toast.success('Up to date')
  } catch { failed.value = true; toast.error('Your time did not load') } finally { loading.value = false }
}
onMounted(() => watch([range, scope, version], () => reload(), { immediate: true }))

const r = computed(() => report.value)
const maxCat = computed(() => Math.max(1, ...(r.value?.byCategory.map(c => c.minutes) || [1])))
const maxWeek = computed(() => Math.max(1, ...(r.value?.byWeek.map(w => w.minutes) || [1])))
const weekTitle = (w: TimeReport['byWeek'][number]) => `Week of ${format(parseISO(w.week), 'MMM d')}: ${formatMinutes(w.minutes)}\n` + TIME_CATEGORIES.filter(c => w.categories[c.key]).map(c => `${c.short}: ${formatMinutes(w.categories[c.key]!)}`).join('\n')
const hrs = (h: number | null | undefined) => h == null ? 'none yet' : `${h} h`

// Entries grouped by day
const days = computed(() => {
  const m = new Map<string, TimeEntry[]>()
  for (const e of entries.value) m.set(e.date, [...(m.get(e.date) || []), e])
  return [...m.entries()].map(([date, list]) => ({ date, list, minutes: list.reduce((a, e) => a + (e.minutes || 0), 0) }))
})
const dayLabel = (d: string) => d === localDay(new Date()) ? 'Today' : d === localDay(subDays(new Date(), 1)) ? 'Yesterday' : format(parseISO(d), 'EEE, MMM d')
const canChange = (e: TimeEntry) => e.userId === (me.value as any)?.id || (me.value as any)?.role === 'Admin'
const SOURCE_LABEL: Record<string, string> = { timer: 'Timer', manual: 'Added by hand', activity: 'Logged with a contact' }

const editing = ref<string | null>(null)
const editForm = ref({ minutes: 0 as number | string, category: '' })
function startEdit(e: TimeEntry) { editing.value = e.id; editForm.value = { minutes: e.minutes, category: e.category } }
async function saveEdit(e: TimeEntry) {
  try { await update(e.id, { minutes: Number(editForm.value.minutes), category: editForm.value.category }); editing.value = null; toast.success('Time updated') } catch (err: any) { toast.error(err?.data?.statusMessage || 'Could not update') }
}
async function del(e: TimeEntry) {
  try { await remove(e.id); toast.success(`Removed ${formatMinutes(e.minutes)} of ${TIME_CATEGORY_MAP[e.category]?.label.toLowerCase()}`) } catch (err: any) { toast.error(err?.data?.statusMessage || 'Could not delete') }
}

const showAdd = ref(false)
const cats = computed(() => [...(r.value?.byCategory || [])].filter(c => c.minutes).sort((a, b) => b.minutes - a.minutes))
const none = computed(() => (r.value?.byCategory || []).filter(c => !c.minutes).map(c => c.label.toLowerCase()))
const removing = ref<TimeEntry | null>(null)
const lead = computed(() => { const c = cats.value[0]; return c ? `${c.label} takes the most time, ${c.pct}% of it` : 'No time logged in this period' })
</script>

<template>
  <div class="c-page">
    <CrmNewReportsHead lead="Where your time goes, and what it brings in">
      <template #action><button type="button" class="c-btn is-line !px-3" aria-label="Load again" :disabled="loading" @click="reload(false)"><RefreshCw class="size-[18px]" :class="loading && 'animate-spin'" /></button><button type="button" class="c-btn is-pri" @click="showAdd = true"><Plus class="size-[18px]" />Add time</button></template>
      <ClientOnly><CrmNewPeriod v-model="range" :ranges="RANGES" /><CrmNewPeople v-model="scope" first="mine" label="Whose time" /></ClientOnly>
    </CrmNewReportsHead>
    <ClientOnly>
      <div v-if="failed && !r" class="c-card c-empty" role="alert"><h2 class="c-h2">Your time did not load</h2><button type="button" class="c-btn is-line" @click="reload()">Try again</button></div>
      <div v-else-if="!r" class="c-empty" role="status"><Loader2 class="size-6 animate-spin" /><p>Loading your time</p></div>
      <div v-else class="c-stack" :class="loading && 'opacity-60'">
        <div v-if="!r.entries" class="c-card c-empty"><Clock class="size-8" :stroke-width="1.5" /><h2 class="c-h2">No time in this period</h2><p>Press Track time in the menu when you start something, or add the minutes here afterwards.</p><button type="button" class="c-btn is-pri" @click="showAdd = true">Add time</button></div>
        <template v-else>
          <div class="c-nums">
            <div class="c-card"><b>{{ r.roi.hours }} h</b><span>logged</span><small>{{ r.entries }} {{ r.entries === 1 ? 'entry' : 'entries' }}</small></div>
            <div class="c-card"><b>{{ r.roi.meetingsHeld }}</b><span>meeting{{ r.roi.meetingsHeld === 1 ? '' : 's' }} held</span><small>{{ r.roi.meetingsScheduled }} booked, {{ r.roi.proposals }} proposal{{ r.roi.proposals === 1 ? '' : 's' }}</small></div>
            <div class="c-card"><b>{{ r.roi.won }}</b><span>deal{{ r.roi.won === 1 ? '' : 's' }} won</span><small>with the deal details filled in</small></div>
            <div class="c-card"><b>{{ money(r.roi.annualRevenue) }}</b><span>a year won</span><small>{{ r.roi.annualProfit != null ? `${money(r.roi.annualProfit)} estimated profit` : `${money(r.roi.monthlyRevenue)} a month` }}</small></div>
          </div>
          <section class="c-card c-pad tm-each"><p>One meeting takes <b>{{ hrs(r.roi.hoursPerMeeting) }}</b></p><p>One deal takes <b>{{ hrs(r.roi.hoursPerWin) }}</b></p><p>One hour brings in <b>{{ r.roi.annualRevenuePerHour == null ? 'none yet' : `${money(r.roi.annualRevenuePerHour)} a year` }}</b></p></section>
          <p v-if="scope !== 'all'" class="c-mute -mt-2">Meetings are the ones {{ scope === 'mine' ? 'you' : 'this person' }} logged. Deals are the ones {{ scope === 'mine' ? 'you own' : 'they own' }}.</p>

          <div class="c-cols">
            <section class="c-card c-pad"><h2 class="c-h2 mb-4">{{ lead }}</h2>
              <ul class="c-hbars is-pct"><li v-for="(c, i) in cats" :key="c.key" :class="!i && 'is-top'"><span>{{ c.label }}</span><span class="is-track"><i :style="{ width: `${(c.minutes / maxCat) * 100}%` }" /></span><span class="is-val">{{ formatMinutes(c.minutes) }} <small>{{ c.pct }}%</small></span></li></ul>
              <p v-if="none.length" class="c-mute mt-4">Nothing logged for {{ none.join(', ') }}.</p></section>
            <div class="c-stack">
              <section class="c-card c-pad"><h2 class="c-h2 mb-3">Hours each week</h2>
                <ul class="tm-weeks"><li v-for="w in r.byWeek.slice(-12)" :key="w.week" :title="weekTitle(w)"><small>{{ Math.round(w.minutes / 6) / 10 }}</small><i :style="{ height: `${Math.max(3, (w.minutes / maxWeek) * 100)}px` }" /><small>{{ format(parseISO(w.week), 'MMM d') }}</small></li></ul></section>
              <section class="c-card c-pad"><h2 class="c-h2 mb-2">{{ scope === 'all' ? 'By person' : 'Dealers that took the most time' }}</h2>
                <ul class="tm-list"><template v-if="scope === 'all'"><li v-for="u in r.byUser" :key="u.key"><span>{{ u.label }}</span><b>{{ formatMinutes(u.minutes) }}</b></li></template>
                  <template v-else><li v-for="d in r.byDealership" :key="d.key"><NuxtLink class="c-link" :to="`/crm/new/dealership/${d.key}`">{{ d.label }}</NuxtLink><b>{{ formatMinutes(d.minutes) }}</b></li><li v-if="r.unlinkedMinutes"><span class="c-mid">Not for one dealer</span><b>{{ formatMinutes(r.unlinkedMinutes) }}</b></li></template></ul></section>
            </div>
          </div>

          <section class="c-card"><h2 class="c-h2 c-pad !pb-3">Every entry</h2>
            <div v-for="d in days" :key="d.date"><div class="tm-day"><span>{{ dayLabel(d.date) }}</span><span>{{ formatMinutes(d.minutes) }}</span></div>
              <ul><li v-for="e in d.list" :key="e.id" class="tm-entry">
                <form v-if="editing === e.id" class="tm-edit" @submit.prevent="saveEdit(e)"><select v-model="editForm.category" class="c-select" aria-label="What it was for"><option v-for="c in TIME_CATEGORIES" :key="c.key" :value="c.key">{{ c.label }}</option></select><label class="tm-min"><input v-model="editForm.minutes" type="number" min="1" max="720" class="c-input c-chip-input" aria-label="Minutes"> minutes</label><button type="submit" class="c-btn is-pri">Save</button><button type="button" class="c-btn is-line" @click="editing = null">Cancel</button></form>
                <template v-else><div class="min-w-0 flex-1"><p><b class="font-semibold">{{ TIME_CATEGORY_MAP[e.category]?.label || e.category }}</b><template v-if="e.dealershipId">, <NuxtLink class="c-link" :to="`/crm/new/dealership/${e.dealershipId}`">{{ e.dealershipName }}</NuxtLink></template></p>
                  <p class="c-mute">{{ [scope !== 'mine' ? e.userName : '', e.startedAt ? format(new Date(e.startedAt), 'h:mm a') + (e.endedAt ? ` to ${format(new Date(e.endedAt), 'h:mm a')}` : '') : '', SOURCE_LABEL[e.source] || e.source, e.note].filter(Boolean).join(', ') }}</p><p v-if="e.capped" class="c-warn">The timer ran over 12 hours and was stopped. Check the minutes.</p></div>
                  <span v-if="!e.endedAt" class="c-tag is-good"><TimerIcon class="size-4" />Running</span><b v-else class="font-semibold tabular-nums">{{ formatMinutes(e.minutes) }}</b>
                  <span v-if="canChange(e) && e.endedAt" class="tm-do"><button type="button" class="c-btn !px-3" aria-label="Change" @click="startEdit(e)"><Pencil class="size-[18px]" /></button><button type="button" class="c-btn !px-3" aria-label="Delete" @click="removing = e"><Trash2 class="size-[18px]" /></button></span></template>
              </li></ul></div>
          </section>
        </template>
      </div>
      <Dialog v-model:open="showAdd"><DialogContent class="sm:max-w-lg"><DialogHeader><DialogTitle>Add time</DialogTitle><DialogDescription>For time you didn't run the timer for.</DialogDescription></DialogHeader><CrmTimeQuickAdd @saved="showAdd = false" /></DialogContent></Dialog>
      <AlertDialog :open="!!removing" @update:open="v => { if (!v) removing = null }"><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Delete this time?</AlertDialogTitle><AlertDialogDescription v-if="removing">{{ formatMinutes(removing.minutes) }} of {{ TIME_CATEGORY_MAP[removing.category]?.label.toLowerCase() }} on {{ format(parseISO(removing.date), 'MMMM d') }}. You can’t undo this.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Keep it</AlertDialogCancel><button type="button" class="c-btn is-pri" @click="del(removing!); removing = null">Delete</button></AlertDialogFooter></AlertDialogContent></AlertDialog>
    </ClientOnly>
  </div>
</template>

<style scoped>
.tm-each { display: flex; flex-wrap: wrap; gap: 8px 40px; color: var(--c-mid); } .tm-each b { color: var(--c-ink); font-weight: 600; }
.tm-weeks { display: flex; gap: 8px; align-items: flex-end; } .tm-weeks li { flex: 1; max-width: 64px; min-width: 0; display: grid; justify-items: center; gap: 4px; } .tm-weeks i { width: 100%; border-radius: 6px 6px 0 0; background: var(--c-blue); } .tm-weeks small { font-size: 13px; line-height: 18px; color: var(--c-mid); white-space: nowrap; }
.tm-list li { display: flex; justify-content: space-between; gap: 12px; padding: 8px 0; } .tm-list li + li { border-top: 1px solid var(--c-line); } .tm-list b { font-weight: 600; white-space: nowrap; }
.tm-day { display: flex; justify-content: space-between; padding: 8px 20px; background: var(--c-bg); font-weight: 500; color: var(--c-mid); font-size: 15px; }
.tm-entry { display: flex; align-items: center; gap: 12px; padding: 12px 20px; flex-wrap: wrap; } .tm-entry + .tm-entry { border-top: 1px solid var(--c-line); } .tm-do { display: flex; color: var(--c-mid); } .tm-edit { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; } .tm-min input { width: 84px; }
</style>
