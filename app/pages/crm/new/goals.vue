<script setup lang="ts">
import { CalendarCheck, Check, Flame, Footprints, Loader2, Mail, MessagesSquare, Minus, Phone, Plus, RefreshCw, Sparkles, Target } from 'lucide-vue-next'
import { toast } from 'vue-sonner'
import { addDays, endOfDay, format, parseISO, startOfDay, startOfWeek } from 'date-fns'
import { localDay } from '~/composables/useCrmDealerships'
import type { CrmGoalConfig, CrmGoalDay, CrmGoalHistory, CrmGoalMetric, CrmGoalPlan, CrmGoalRow } from '~/composables/useCrmGoals'
import { CRM_GOAL_DAYS, CRM_GOAL_METRICS, crmGoalEmptyPlan, crmGoalWeekTotal, useCrmGoals } from '~/composables/useCrmGoals'

definePageMeta({ layout: 'crm', crmScreen: true })

/**
 * Activity goals — a number per activity for each day of the week, for the team or for each salesperson.
 * Saving starts the new goals today; earlier weeks keep the goals that were in force then.
 */
const { setHeader } = usePageHeader()
setHeader({ title: 'Goals', icon: 'i-lucide-target' })
const { isActionAllowed } = usePermissions()
const canEdit = computed(() => isActionAllowed('crm_dealership', 'Edit'))
const api = useCrmGoals()

const config = ref<CrmGoalConfig | null>(null)
const saved = ref('')
const seeded = ref(false)
const history = ref<CrmGoalHistory[]>([])
const loading = ref(true)
const saving = ref(false)
const suggesting = ref(false)
const users = ref<{ id: string, name: string, role?: string }[]>([])
/** Which plan the grid shows: 'default' (team / everyone's default) or a person's id. */
const editing = ref<string>('default')

const snapshot = (c: CrmGoalConfig | null) => JSON.stringify(c)
const dirty = computed(() => !!config.value && snapshot(config.value) !== saved.value)

async function load() {
  loading.value = true
  try {
    const [res, us] = await Promise.all([api.load(), $fetch<any[]>('/api/users').catch(() => [])])
    config.value = res.config
    saved.value = snapshot(res.config)
    seeded.value = res.seeded
    history.value = res.history
    users.value = (us || []).filter(u => u.status !== 'Inactive').map(u => ({ id: u.id, name: u.name || u.email, role: u.role })).sort((a, b) => a.name.localeCompare(b.name))
  } catch (e: any) { toast.error(e?.data?.statusMessage || 'Your goals did not load') } finally { loading.value = false }
}
onMounted(load)

// ─── The plan in the grid ───
const isPerson = computed(() => editing.value !== 'default')
const personName = (id: string) => users.value.find(u => u.id === id)?.name || 'Unknown user'
const hasOwn = computed(() => isPerson.value && !!config.value?.overrides[editing.value])
/** The plan shown (a person without their own plan sees the default, read-only until "Customize"). */
const plan = computed<CrmGoalPlan>(() => {
  const c = config.value
  if (!c) return crmGoalEmptyPlan()
  return isPerson.value ? (c.overrides[editing.value] || c.plan) : c.plan
})
const gridLocked = computed(() => !canEdit.value || (isPerson.value && !hasOwn.value))
function setCell(day: CrmGoalDay, m: CrmGoalMetric, v: string | number) {
  if (gridLocked.value) return
  const n = Math.max(0, Math.min(10000, Math.round(Number(v) || 0)))
  const p = plan.value
  if (n) p[day][m] = n
  else delete p[day][m]
}
function customize() {
  const c = config.value!
  c.overrides[editing.value] = JSON.parse(JSON.stringify(c.plan))
}
function useDefault() {
  delete config.value!.overrides[editing.value]
}
const todayKey = computed(() => CRM_GOAL_DAYS[(new Date().getDay() + 6) % 7]!.key)
const monthly = (week: number) => Math.round((week * 52) / 12)

// ─── Who has goals ───
function setMode(mode: 'team' | 'individual') {
  const c = config.value!
  c.mode = mode
  if (mode === 'individual' && !c.people.length) c.people = users.value.filter(u => u.role !== 'Admin').map(u => u.id).slice(0, 20)
  if (mode === 'team') editing.value = 'default'
}
function togglePerson(id: string, on: boolean) {
  const c = config.value!
  if (on) { if (!c.people.includes(id)) c.people.push(id) }
  else { c.people = c.people.filter(p => p !== id); delete c.overrides[id]; if (editing.value === id) editing.value = 'default' }
}
const people = computed(() => (config.value?.people || []).map(id => ({ id, name: personName(id) })))
/** Team goal per week when each salesperson has their own: the sum of everyone's. */
const teamWeek = computed(() => {
  const c = config.value
  if (!c || c.mode !== 'individual') return null
  return Object.fromEntries(CRM_GOAL_METRICS.map(m => [m.key, c.people.reduce((n, id) => n + crmGoalWeekTotal(c.overrides[id] || c.plan, m.key), 0)]))
})

// ─── Weights & hours ───
const weight = (m: CrmGoalMetric) => config.value?.weights[m] ?? CRM_GOAL_METRICS.find(x => x.key === m)!.weight
function setWeight(m: CrmGoalMetric, v: string) {
  const c = config.value!
  const n = Number(v)
  if (n === CRM_GOAL_METRICS.find(x => x.key === m)!.weight) delete c.weights[m]
  else c.weights[m] = n
}
const HOURS = Array.from({ length: 25 }, (_, h) => ({ value: String(h), label: h === 0 || h === 24 ? '12 am' : h === 12 ? '12 pm' : h < 12 ? `${h} am` : `${h - 12} pm` }))

// ─── Suggest from history ───
async function suggest() {
  suggesting.value = true
  try {
    const monday = startOfWeek(new Date(), { weekStartsOn: 1 })
    const c = config.value!
    const userId = isPerson.value ? editing.value : undefined
    const res = await api.suggest({ weekStart: localDay(monday), weekStartTs: monday.toISOString(), userId, weeks: 8 })
    if (!res.activeDays) { toast.info('Not enough history yet', { description: 'Nothing was logged in the last 8 weeks to base goals on.' }); return }
    let next = res.plan
    // Everyone's default in per-person mode: the team's average split across the people.
    if (!isPerson.value && c.mode === 'individual' && c.people.length > 1) {
      const n = c.people.length
      next = Object.fromEntries(CRM_GOAL_DAYS.map(d => [d.key, Object.fromEntries(Object.entries(res.plan[d.key]).map(([m, v]) => [m, Math.max(1, Math.ceil(Number(v) / n))]))])) as CrmGoalPlan
    }
    if (isPerson.value && !hasOwn.value) customize()
    for (const d of CRM_GOAL_DAYS) plan.value[d.key] = { ...next[d.key] }
    toast.success('Filled in from the last 8 weeks', { description: `What was done on each weekday over the ${res.activeWeeks} week${res.activeWeeks === 1 ? '' : 's'} with activity (${format(parseISO(res.from), 'MMM d')} to ${format(parseISO(res.to), 'MMM d')}), plus 10%. Check the numbers, then save.` })
  } catch (e: any) { toast.error(e?.data?.statusMessage || 'Could not work out suggestions') } finally { suggesting.value = false }
}

// ─── Save / discard ───
async function save() {
  if (!config.value || !dirty.value) return
  saving.value = true
  try {
    const res = await api.save(config.value, localDay(new Date()))
    config.value = res.config
    saved.value = snapshot(res.config)
    seeded.value = false
    history.value = res.history
    toast.success('Goals saved', { description: 'They count for this whole week, from Monday. Earlier weeks keep the goals they had.' }); version.value++; changing.value = false
  } catch (e: any) { toast.error(e?.data?.statusMessage || 'Could not save goals') } finally { saving.value = false }
}
function discard() {
  config.value = JSON.parse(saved.value)
  if (isPerson.value && !config.value!.people.includes(editing.value)) editing.value = 'default'
}
onBeforeRouteLeave(() => !dirty.value || window.confirm('Leave without saving the new goals?'))
const onUnload = (e: BeforeUnloadEvent) => { if (dirty.value) { e.preventDefault(); e.returnValue = '' } }
onMounted(() => window.addEventListener('beforeunload', onUnload))
onBeforeUnmount(() => window.removeEventListener('beforeunload', onUnload))
onKeyStroke('s', (e) => { if ((e.metaKey || e.ctrlKey) && dirty.value) { e.preventDefault(); save() } })

const fmtDay = (d: string) => d <= '2000-01-01' ? 'the start' : format(parseISO(d), 'MMM d, yyyy')

// ─── Progress: the same goal numbers as the dashboard, for one day or one week ───
const route = useRoute()
const router = useRouter()
const { user: me } = useAuth()
const TABS = [{ k: 'today', l: 'Today' }, { k: 'week', l: 'This week' }, { k: 'past', l: 'Past weeks' }, { k: 'settings', l: 'Settings' }]
const tab = computed(() => TABS.some(t => t.k === route.query.tab) ? String(route.query.tab) : 'today')
const changing = ref(false)
function go(t: string) { changing.value = false; router.push({ query: t === 'today' ? {} : { tab: t } }) }
const version = ref(0)
const scope = ref('')
watch(config, (c) => { if (c && !scope.value) scope.value = c.mode === 'individual' && c.people.includes(String((me.value as any)?.id)) ? 'mine' : 'all' })
const back = ref(1)
const monday = (w = 0) => startOfWeek(addDays(new Date(), -7 * w), { weekStartsOn: 1 })
const weeksBack = Array.from({ length: 12 }, (_, i) => ({ v: i + 1, l: i === 0 ? 'Last week' : `Week of ${format(monday(i + 1), 'MMM d')}` }))
const span = computed(() => { const a = tab.value === 'today' ? startOfDay(new Date()) : tab.value === 'past' ? monday(back.value) : monday(); const b = tab.value === 'today' ? endOfDay(a) : endOfDay(addDays(a, 6)); return { a, b } })
const g = ref<any>(null)
const busy = ref(false)
const failed = ref(false)
let run = 0
async function progress() {
  if (!scope.value || tab.value === 'settings') return
  const me_ = ++run; busy.value = true; failed.value = false
  const { a, b } = span.value
  try { const d: any = await $fetch('/api/crm/dashboard', { query: { from: localDay(a), to: localDay(b), fromTs: a.toISOString(), toTs: b.toISOString(), scope: scope.value } }); if (me_ === run) g.value = d.goals }
  catch { if (me_ === run) { failed.value = true; g.value = null } } finally { if (me_ === run) busy.value = false }
}
watch([scope, tab, back, version], progress)
const rows = computed<CrmGoalRow[]>(() => g.value?.active ? CRM_GOAL_METRICS.map(m => g.value.metrics?.[m.key]).filter((r: any) => r && r.goal > 0) : [])
const WORD: Record<string, [string, string]> = { emails: ['email', 'emails'], calls: ['call', 'calls'], walkIns: ['walk-in', 'walk-ins'], followUps: ['follow-up', 'follow-ups'], conversations: ['conversation', 'conversations'], meetingsHeld: ['meeting', 'meetings'] }
const word = (k: string, n = 2) => WORD[k]?.[n === 1 ? 0 : 1] || k
const ICON: Record<string, any> = { emails: Mail, calls: Phone, walkIns: Footprints, followUps: RefreshCw, conversations: MessagesSquare, meetingsHeld: CalendarCheck }
const behind = (r: CrmGoalRow) => ['behind', 'at-risk', 'missed'].includes(r.status)
const list = (x: string[]) => x.length < 2 ? x.join('') : `${x.slice(0, -1).join(', ')} and ${x[x.length - 1]}`
const title = computed(() => {
  const r = rows.value; if (!r.length) return ''
  const b = r.filter(behind); const done = r.every(x => x.actual >= x.goal)
  if (tab.value === 'past') return done ? 'Every goal was met' : `${r.filter(x => x.actual >= x.goal).length} of ${r.length} goals were met`
  if (done) return tab.value === 'today' ? 'Every goal for today is done' : 'Every goal for this week is done'
  if (!b.length) return 'You’re on track'
  return b.length === r.length ? 'You’re behind on everything so far' : `On track, except for ${list(b.map(x => word(x.metric)))}`
})
const left = computed(() => rows.value.filter(r => r.actual < r.goal))
const done = computed(() => rows.value.filter(r => r.actual >= r.goal))
const catchUp = (r: CrmGoalRow) => Math.max(0, Math.ceil(r.goalToDate - r.actual))
const height = (r: CrmGoalRow) => Math.min(100, (r.actual / r.goal) * 100)
const pace = (r: CrmGoalRow) => tab.value !== 'past' && r.pacePct != null && r.pacePct > 0 && r.pacePct < 100 ? r.pacePct : null
const whoName = computed(() => scope.value === 'all' ? 'The whole team together' : scope.value === 'mine' ? 'Your own goals' : `${personName(scope.value)}’s goals`)
const lead = computed(() => changing.value ? (config.value?.mode === 'team' ? 'For the whole team together' : isPerson.value ? `For ${personName(editing.value)}` : 'For every salesperson') : tab.value === 'settings' ? 'Who has goals, and how they count' : tab.value === 'past' ? `${format(span.value.a, 'MMMM d')} to ${format(span.value.b, 'MMMM d')}. ${whoName.value}.` : tab.value === 'week' ? `${format(span.value.a, 'MMMM d')} to ${format(span.value.b, 'MMMM d')}. ${whoName.value}.` : `${format(new Date(), 'EEEE, MMMM d')}. ${whoName.value}.`)
const people_ = computed<any[]>(() => g.value?.leaderboard || [])

// ─── Changing goals, one day at a time ───
const day = ref<CrmGoalDay>('mon')
const table = ref(false)
const dayName = computed(() => CRM_GOAL_DAYS.find(d => d.key === day.value)!.long)
const things = (d: CrmGoalDay) => Object.values(plan.value[d] || {}).reduce((a, n) => a + Number(n || 0), 0)
const copyTo = ref<CrmGoalDay[]>([])
function change() { day.value = todayKey.value; if (day.value === 'sat' || day.value === 'sun') day.value = 'mon'; copyTo.value = []; editing.value = config.value?.mode === 'individual' && scope.value !== 'all' ? (scope.value === 'mine' ? String((me.value as any)?.id) : scope.value) : 'default'; if (editing.value !== 'default' && !config.value?.people.includes(editing.value)) editing.value = 'default'; changing.value = true }
watch(day, () => { copyTo.value = [] })
function toggleCopy(d: CrmGoalDay) { copyTo.value = copyTo.value.includes(d) ? copyTo.value.filter(x => x !== d) : [...copyTo.value, d] }
function copy() { if (gridLocked.value) return; for (const d of copyTo.value) plan.value[d] = { ...plan.value[day.value] }; toast.success(`${dayName.value}’s goals copied`, { description: 'Save to keep them.' }); copyTo.value = [] }
function dayOff() { if (!gridLocked.value) plan.value[day.value] = {} }
function cancel() { discard(); changing.value = false }
const week = computed(() => CRM_GOAL_METRICS.map(m => ({ k: m.key, n: crmGoalWeekTotal(plan.value, m.key) })).filter(x => x.n).map(x => `${x.n} ${word(x.k, x.n)}`))
const longDays = (ds: CrmGoalDay[]) => list(CRM_GOAL_DAYS.filter(d => ds.includes(d.key)).map(d => d.long))
const START: Record<string, string> = { emails: '/crm/new/email', calls: '/crm/new/today', walkIns: '/crm/new/today', followUps: '/crm/new/today', conversations: '/crm/new/today', meetingsHeld: '/crm/new/today' }
</script>

<template>
  <div class="c-page">
    <header class="c-head"><div><h1 class="c-h1">{{ changing ? 'Change goals' : 'Goals' }}</h1><p class="c-mid">{{ config ? lead : 'What a good day looks like' }}</p></div>
      <div v-if="config" class="c-head-actions">
        <template v-if="changing || (tab === 'settings' && dirty)"><button type="button" class="c-btn is-line" @click="cancel">Cancel</button><button type="button" class="c-btn is-pri" :disabled="!dirty || saving" data-testid="save-goals" @click="save"><Loader2 v-if="saving" class="size-[18px] animate-spin" /><Check v-else class="size-[18px]" />Save goals</button></template>
        <template v-else-if="tab !== 'settings'"><select v-model="scope" class="c-select" aria-label="Whose goals"><option value="all">The team</option><option value="mine">Me</option><option v-for="p in people.filter(p => p.id !== String((me as any)?.id))" :key="p.id" :value="p.id">{{ p.name }}</option></select><button v-if="canEdit" type="button" class="c-btn is-pri" @click="change">Change goals</button></template>
      </div></header>

    <nav v-if="!changing" class="c-tabs" aria-label="Goals"><button v-for="t in TABS" :key="t.k" type="button" class="c-tab" :aria-current="tab === t.k ? 'page' : undefined" @click="go(t.k)">{{ t.l }}</button></nav>

    <div v-if="loading" class="c-empty" role="status"><Loader2 class="size-6 animate-spin" /><p>Loading your goals</p></div>
    <div v-else-if="!config" class="c-card c-empty" role="alert"><h2 class="c-h2">Your goals did not load</h2><button type="button" class="c-btn is-line" @click="load">Try again</button></div>

    <!-- Changing the goals -->
    <template v-else-if="changing">
      <p v-if="seeded" class="c-say is-note mb-4" data-testid="seeded-banner">These numbers come from your team sheet: 100 emails, 60 calls, 25 walk-ins and 4 meetings a week. Check them, then save.</p>
      <div v-if="config.mode === 'individual'" class="c-bar"><span class="c-mid">Goals for</span><select v-model="editing" class="c-select" aria-label="Whose goals to change"><option value="default">Everyone</option><option v-for="p in people" :key="p.id" :value="p.id">{{ p.name }}{{ config.overrides[p.id] ? ', own goals' : '' }}</option></select>
        <template v-if="isPerson"><button v-if="!hasOwn" type="button" class="c-btn is-soft" @click="customize">Give {{ personName(editing) }} their own goals</button><button v-else type="button" class="c-link" @click="useDefault">Use the same as everyone</button></template></div>
      <p v-if="isPerson && !hasOwn" class="c-mid mb-4">{{ personName(editing) }} has the same goals as everyone. To change them for one person, give them their own first.</p>

      <div class="gl-days" role="group" aria-label="Day"><button v-for="d in CRM_GOAL_DAYS" :key="d.key" type="button" :aria-pressed="day === d.key && !table" @click="day = d.key; table = false"><b>{{ d.long }}</b><span>{{ things(d.key) ? `${things(d.key)} things` : 'Day off' }}</span></button></div>

      <div v-if="!table" class="gl-edit">
        <section class="c-card c-pad"><h2 class="c-h2 mb-1">A good {{ dayName }} is</h2>
          <ul><li v-for="m in CRM_GOAL_METRICS" :key="m.key"><span><b>{{ m.label }}</b><small>{{ m.hint }}</small></span><span class="gl-step"><button type="button" :disabled="gridLocked || !plan[day][m.key]" :aria-label="`Fewer ${word(m.key)}`" @click="setCell(day, m.key, (plan[day][m.key] || 0) - 1)"><Minus class="size-5" /></button><input type="number" min="0" inputmode="numeric" :disabled="gridLocked" :value="plan[day][m.key] || 0" :aria-label="`${m.label} on ${dayName}`" @input="setCell(day, m.key, ($event.target as HTMLInputElement).value)" @focus="($event.target as HTMLInputElement).select()"><button type="button" :disabled="gridLocked" :aria-label="`More ${word(m.key)}`" @click="setCell(day, m.key, (plan[day][m.key] || 0) + 1)"><Plus class="size-5" /></button></span></li></ul></section>
        <div class="c-stack">
          <section class="c-card c-pad"><h3 class="c-h3 mb-3">Use the same for</h3><div class="c-chips"><button v-for="d in CRM_GOAL_DAYS.filter(d => d.key !== day)" :key="d.key" type="button" class="c-chip" :aria-pressed="copyTo.includes(d.key)" :disabled="gridLocked" @click="toggleCopy(d.key)"><Check v-if="copyTo.includes(d.key)" class="size-4" />{{ d.label }}</button></div>
            <template v-if="copyTo.length"><p class="c-mute my-3">This replaces the goals on {{ longDays(copyTo) }}.</p><button type="button" class="c-btn is-soft is-wide" @click="copy">Copy {{ dayName }}</button></template></section>
          <section class="c-card c-pad"><h3 class="c-h3 mb-1">The week adds up to</h3><p class="c-mid">{{ week.length ? list(week) : 'No goals yet' }}</p></section>
          <div class="grid justify-items-start gap-3"><button type="button" class="c-link" :disabled="suggesting || gridLocked" @click="suggest"><Loader2 v-if="suggesting" class="size-4 animate-spin" /><Sparkles v-else class="size-4" />Suggest goals from the last 8 weeks</button><button v-if="things(day)" type="button" class="c-link" @click="dayOff">Make {{ dayName }} a day off</button><button type="button" class="c-link" @click="table = true">See the whole week as a table</button></div>
        </div>
      </div>
      <section v-else class="c-card"><div class="c-tablewrap"><table class="c-table table-plain"><thead><tr><th>Each day</th><th v-for="d in CRM_GOAL_DAYS" :key="d.key" class="!text-center">{{ d.label }}</th><th class="is-num">Week</th><th class="is-num">Month, about</th></tr></thead>
        <tbody><tr v-for="m in CRM_GOAL_METRICS" :key="m.key"><td class="is-name">{{ m.label }}</td><td v-for="d in CRM_GOAL_DAYS" :key="d.key" class="!px-1 text-center"><input type="number" min="0" inputmode="numeric" class="gl-cell" :disabled="gridLocked" :value="plan[d.key][m.key] || ''" placeholder="0" :aria-label="`${m.label} on ${d.long}`" @input="setCell(d.key, m.key, ($event.target as HTMLInputElement).value)" @focus="($event.target as HTMLInputElement).select()"></td><td class="is-num"><b class="font-semibold">{{ crmGoalWeekTotal(plan, m.key) }}</b></td><td class="is-num">{{ monthly(crmGoalWeekTotal(plan, m.key)) }}</td></tr></tbody></table></div><div class="c-pad"><button type="button" class="c-link" @click="table = false">Back to one day at a time</button></div></section>
    </template>

    <!-- Settings -->
    <div v-else-if="tab === 'settings'" class="c-cols">
      <div class="c-stack">
        <section class="c-card c-pad"><h2 class="c-h2 mb-3">Who has goals?</h2>
          <div class="grid gap-2" role="radiogroup" aria-label="Who has goals"><button type="button" role="radio" class="gl-who" :aria-checked="config.mode === 'team'" :disabled="!canEdit" @click="setMode('team')"><b>The whole team together</b><span>Everyone’s work adds up to one goal.</span></button><button type="button" role="radio" class="gl-who" :aria-checked="config.mode === 'individual'" :disabled="!canEdit" @click="setMode('individual')"><b>Each salesperson</b><span>Everyone has a goal of their own. The team goal is all of them added up.</span></button></div>
          <template v-if="config.mode === 'individual'"><h3 class="c-h3 mt-5 mb-1">Salespeople</h3><label v-for="u in users" :key="u.id" class="gl-tick"><input type="checkbox" :checked="config.people.includes(u.id)" :disabled="!canEdit" @change="togglePerson(u.id, ($event.target as HTMLInputElement).checked)"><span>{{ u.name }}</span><small v-if="config.overrides[u.id]">own goals</small></label><p v-if="!config.people.length" class="c-warn">Tick at least one person.</p><p v-else-if="teamWeek" class="c-say is-note mt-3">The team’s week: {{ list(CRM_GOAL_METRICS.filter(x => teamWeek![x.key]).map(x => `${teamWeek![x.key]} ${word(x.key)}`)) || 'no goals yet' }}.</p></template></section>
        <section class="c-card c-pad"><h2 class="c-h2">Working hours</h2><p class="c-mid mb-3">Halfway through the working day, half of the day’s goal should be done.</p><div class="flex items-center gap-3"><select v-model.number="config.workdayStart" class="c-select" aria-label="The day starts" :disabled="!canEdit"><option v-for="h in HOURS.slice(0, 24)" :key="h.value" :value="Number(h.value)">{{ h.label }}</option></select><span>to</span><select v-model.number="config.workdayEnd" class="c-select" aria-label="The day ends" :disabled="!canEdit"><option v-for="h in HOURS.slice(config.workdayStart + 1)" :key="h.value" :value="Number(h.value)">{{ h.label }}</option></select></div></section>
      </div>
      <div class="c-stack">
        <section class="c-card c-pad"><h2 class="c-h2">What matters most?</h2><p class="c-mid mb-2">5 counts the most in the score, 1 the least.</p><ul><li v-for="m in CRM_GOAL_METRICS" :key="m.key" class="gl-w"><span>{{ m.label }}</span><span class="c-pick" role="radiogroup" :aria-label="`How much ${m.label.toLowerCase()} count`"><button v-for="w in [1, 2, 3, 4, 5]" :key="w" type="button" role="radio" :aria-checked="weight(m.key) === w" :aria-pressed="weight(m.key) === w" :disabled="!canEdit" @click="setWeight(m.key, String(w))">{{ w }}</button></span></li></ul></section>
        <section class="c-card c-pad"><h2 class="c-h2">Earlier changes</h2><p class="c-mid mb-2">New goals count from the Monday of that week. Earlier weeks keep the goals they had.</p><p v-if="!history.length" class="c-mute">Nobody saved goals yet.</p><ul v-else><li v-for="(h, i) in history" :key="h.savedAt + i" class="gl-w"><span>{{ i === 0 ? 'Now, since' : 'From' }} {{ fmtDay(h.effectiveFrom) }}</span><span class="c-mid">{{ h.savedBy?.name || '' }}</span></li></ul></section>
      </div>
    </div>

    <!-- Progress -->
    <template v-else>
      <div v-if="tab === 'past'" class="c-bar"><select v-model.number="back" class="c-select" aria-label="Which week"><option v-for="w in weeksBack" :key="w.v" :value="w.v">{{ w.l }}</option></select></div>
      <div v-if="failed" class="c-card c-empty" role="alert"><h2 class="c-h2">The progress did not load</h2><button type="button" class="c-btn is-line" @click="progress">Try again</button></div>
      <div v-else-if="!g" class="c-empty" role="status"><Loader2 class="size-6 animate-spin" /><p>Counting what was done</p></div>
      <div v-else-if="!rows.length" class="c-card c-empty"><Target class="size-8" :stroke-width="1.5" /><h2 class="c-h2">{{ g.reason === 'team' ? 'The goals are for the whole team' : g.reason === 'not-included' ? 'No goals for this person' : g.active ? (tab === 'today' ? 'No goals today' : 'No goals in this week') : 'No goals yet' }}</h2><p>{{ g.reason === 'team' ? 'Choose The team to see how far you are together, or give each salesperson their own goals in Settings.' : g.reason === 'not-included' ? 'Tick their name in Settings to give them goals.' : g.active ? 'It is a day off in your plan.' : 'Say how many emails, calls and visits make a good day.' }}</p><button v-if="g.reason === 'team'" type="button" class="c-btn is-pri" @click="scope = 'all'">Show the team</button><button v-else-if="g.reason === 'not-included'" type="button" class="c-btn is-line" @click="go('settings')">Open Settings</button><button v-else-if="canEdit && !g.active" type="button" class="c-btn is-pri" @click="change">Set goals</button></div>
      <div v-else class="c-stack" :class="busy && 'opacity-60'">
        <p v-if="seeded" class="c-say is-note" data-testid="seeded-banner">These goals come from your team sheet. <button v-if="canEdit" type="button" class="c-link" @click="change">Check and save them</button></p>
        <div class="gl-now">
          <section class="c-card c-pad"><div class="flex flex-wrap justify-between gap-2 mb-5"><h2 class="gl-h">{{ title }}</h2><span v-if="rows.some(r => pace(r) != null)" class="gl-key"><i />Where to be by now</span></div>
            <ul class="gl-bars" data-testid="bars"><li v-for="r in rows" :key="r.metric" :class="r.actual >= r.goal ? 'is-done' : behind(r) && 'is-late'"><div role="img" :aria-label="`${r.actual} of ${r.goal} ${word(r.metric)}`"><i :style="{ height: `${height(r)}%` }" /><s v-if="pace(r) != null" :style="{ bottom: `${pace(r)}%` }" /></div><p><b>{{ r.actual }}</b> of {{ r.goal }}</p><span class="first-letter:uppercase">{{ word(r.metric) }}</span></li></ul></section>
          <section class="c-card c-pad gl-left"><h2 class="c-h2 mb-2">{{ tab === 'past' ? (left.length ? 'What was missing' : 'Nothing was missing') : left.length ? (tab === 'today' ? 'Still to do today' : 'Still to do this week') : 'All done' }}</h2>
            <ul><li v-for="r in left" :key="r.metric"><b>{{ r.goal - r.actual }}</b><span>{{ word(r.metric, r.goal - r.actual) }}</span><em v-if="tab !== 'past' && catchUp(r)">{{ catchUp(r) }} to catch up</em><em v-else-if="tab === 'week' && r.perDay" class="is-calm">{{ r.perDay }} a day</em></li><li v-for="r in done" :key="r.metric" class="is-ok"><Check class="size-5" /><span class="first-letter:uppercase">{{ word(r.metric) }} done</span></li></ul>
            <NuxtLink v-if="tab !== 'past' && left[0]" :to="START[left[0].metric]!" class="c-btn is-pri is-wide mt-4"><component :is="ICON[left[0].metric]" class="size-[18px]" />{{ left[0].metric === 'emails' ? 'Open Email' : 'Open Today' }}</NuxtLink></section>
        </div>
        <section v-if="tab !== 'today' || g.streak" class="c-card c-pad"><div class="gl-score"><div><b>{{ g.score == null ? 'Not yet' : `${g.score}%` }}</b><span>score, where meetings count more than emails</span></div><p v-if="g.streak" class="gl-fire"><Flame class="size-5" />{{ g.streak }} {{ g.streak === 1 ? 'day' : 'days' }} in a row with every goal met</p></div>
          <ul v-if="tab !== 'today' && g.trend?.length" class="gl-trend"><li v-for="t in g.trend" :key="t.key"><small>{{ t.score == null ? '' : `${t.score}%` }}</small><i :class="t.score == null ? 'is-off' : t.score >= 100 && 'is-full'" :style="{ height: `${t.score == null ? 2 : Math.max(4, Math.min(100, t.score) * .7)}px` }" /><small>{{ format(parseISO(t.key), 'EEE') }}</small></li></ul></section>
        <section v-if="people_.length" class="c-card"><h2 class="c-h2 c-pad !pb-1">Each salesperson</h2><div class="c-tablewrap"><table class="c-table table-plain is-cards"><thead><tr><th>Name</th><th class="is-num">Score</th><th v-for="m in CRM_GOAL_METRICS.filter(m => people_.some(p => p.metrics[m.key]))" :key="m.key" class="is-num">{{ m.label }}</th></tr></thead><tbody><tr v-for="p in people_" :key="p.userId"><td class="is-name"><button type="button" class="c-link" @click="scope = p.userId === String((me as any)?.id) ? 'mine' : p.userId">{{ p.name }}</button></td><td class="is-num" data-l="Score"><b class="font-semibold">{{ p.score == null ? 'not yet' : `${p.score}%` }}</b></td><td v-for="m in CRM_GOAL_METRICS.filter(m => people_.some(p => p.metrics[m.key]))" :key="m.key" class="is-num" :data-l="m.label">{{ p.metrics[m.key] ? `${p.metrics[m.key].actual} of ${p.metrics[m.key].goal}` : '' }}</td></tr></tbody></table></div></section>
      </div>
    </template>
  </div>
</template>

<style scoped>
.gl-now, .gl-edit { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 16px; align-items: stretch; } .gl-edit { align-items: start; } @media (width < 1050px) { .gl-now, .gl-edit { grid-template-columns: minmax(0, 1fr); } }
.gl-h { font-size: 22px; line-height: 30px; font-weight: 600; } .gl-key { display: inline-flex; align-items: center; gap: 10px; color: var(--c-mid); font-size: 15px; } .gl-key i { width: 28px; border-top: 2px dashed var(--c-ink); }
.gl-bars { display: flex; gap: 12px; } .gl-bars li { flex: 1; min-width: 0; text-align: center; display: grid; justify-items: center; } .gl-bars li > div { position: relative; width: 100%; max-width: 68px; height: 230px; border-radius: 14px; background: var(--c-off); overflow: hidden; margin-bottom: 12px; } .gl-bars i { position: absolute; inset: auto 0 0; background: var(--c-blue); } .gl-bars .is-done i { background: var(--c-green); } .gl-bars .is-late i { background: #EE9A35; } .gl-bars s { position: absolute; left: 0; right: 0; border-top: 2px dashed var(--c-ink); } .gl-bars p { color: var(--c-mid); } .gl-bars b { font-size: 22px; line-height: 28px; font-weight: 600; color: var(--c-ink); } .gl-bars span { display: block; color: var(--c-mid); font-size: 15px; }
.gl-left { display: flex; flex-direction: column; } .gl-left ul { flex: 1; } .gl-left li { display: flex; align-items: baseline; gap: 10px; padding: 10px 0; } .gl-left li + li { border-top: 1px solid var(--c-line); } .gl-left li b { font-size: 20px; font-weight: 600; min-width: 30px; } .gl-left em { margin-left: auto; font-style: normal; color: var(--c-amber); font-weight: 500; font-size: 15px; } .gl-left em.is-calm { color: var(--c-mid); font-weight: 400; } .gl-left .is-ok { color: var(--c-green); align-items: center; font-weight: 500; }
.gl-score { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px 24px; align-items: center; } .gl-score b { font-size: 26px; line-height: 34px; font-weight: 600; margin-right: 10px; } .gl-score span { color: var(--c-mid); } .gl-fire { display: inline-flex; gap: 8px; color: var(--c-amber); font-weight: 500; }
.gl-trend { display: flex; gap: 10px; align-items: flex-end; margin-top: 16px; } .gl-trend li { flex: 1; max-width: 84px; display: grid; justify-items: center; gap: 4px; } .gl-trend i { width: 100%; border-radius: 6px 6px 0 0; background: var(--c-past); } .gl-trend i.is-full { background: var(--c-green); } .gl-trend i.is-off { background: var(--c-line2); } .gl-trend small { font-size: 14px; color: var(--c-mid); }
.gl-days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 8px; margin-bottom: 16px; } .gl-days button { background: var(--c-card); border: 1px solid var(--c-line); border-radius: 12px; padding: 10px 6px; min-width: 0; } .gl-days button:hover { border-color: var(--c-blue); } .gl-days b { display: block; font-weight: 600; } .gl-days span { font-size: 14px; line-height: 20px; color: var(--c-mid); } .gl-days [aria-pressed="true"] { background: var(--c-navy2); border-color: var(--c-navy2); color: #fff; } .gl-days [aria-pressed="true"] span { color: #C9D6E5; }
@media (width < 1000px) { .gl-days { display: flex; overflow-x: auto; margin-inline: -16px; padding-inline: 16px; scrollbar-width: none; } .gl-days button { flex: 0 0 118px; } }
.gl-edit li { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 0; } .gl-edit li + li { border-top: 1px solid var(--c-line); } .gl-edit li b { display: block; font-weight: 500; } .gl-edit li small { font-size: 14px; line-height: 20px; color: var(--c-mute); display: block; }
.gl-step { display: flex; align-items: center; gap: 6px; flex: none; } .gl-step button { width: 44px; height: 44px; border-radius: 10px; border: 1px solid var(--c-line2); display: grid; place-items: center; color: var(--c-blueink); } .gl-step button:hover:not(:disabled) { background: var(--c-tint); } .gl-step button:disabled { opacity: .4; } .gl-step input { width: 64px; height: 44px; text-align: center; font-size: 22px; font-weight: 600; background: transparent; border-radius: 10px; }
.gl-step input, .gl-cell { appearance: textfield; } .gl-step input::-webkit-inner-spin-button, .gl-cell::-webkit-inner-spin-button { appearance: none; margin: 0; }
.gl-cell { width: 58px; height: 42px; text-align: center; border: 1px solid var(--c-line2); border-radius: 8px; background: var(--c-card); font-weight: 600; } .gl-cell::placeholder { font-weight: 400; color: var(--c-mute); } .gl-cell:disabled { border-color: transparent; }
.gl-who { display: block; text-align: left; padding: 14px 16px; border: 1px solid var(--c-line2); border-radius: 12px; } .gl-who b { display: block; font-weight: 600; } .gl-who span { color: var(--c-mid); } .gl-who[aria-checked="true"] { border-color: var(--c-blue); background: var(--c-tint); box-shadow: inset 0 0 0 1px var(--c-blue); }
.gl-tick { display: flex; align-items: center; gap: 12px; min-height: 44px; cursor: pointer; } .gl-tick input { width: 20px; height: 20px; accent-color: var(--c-blue); } .gl-tick small { margin-left: auto; font-size: 14px; color: var(--c-blueink); }
.gl-w { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 8px 0; flex-wrap: wrap; } .gl-w + .gl-w { border-top: 1px solid var(--c-line); } .gl-w .c-pick button { padding: 0; width: 38px; } .gl-w .c-pick [aria-pressed="true"] { background: var(--c-blue); color: #fff; }
@media (width < 560px) { .gl-bars { gap: 6px; } .gl-bars li > div { height: 170px; border-radius: 10px; } .gl-bars span { font-size: 12px; line-height: 16px; overflow-wrap: anywhere; } .gl-bars b { font-size: 18px; } .gl-bars p { font-size: 13px; } }
</style>
