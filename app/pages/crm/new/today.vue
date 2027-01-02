<script setup lang="ts">
import type { FollowupBoardItem } from '~/composables/useCrmFollowups'
import type { CrmDealership, CrmInteraction, InteractionInput } from '~/composables/useCrmDealerships'
import type { QuickLogSaved, QuickLogStart } from '~/components/crm/QuickLog.vue'
import type { CrmEmail } from '~/composables/useCrmEmail'
import { localDay } from '~/composables/useCrmDealerships'
import { addDays, differenceInMinutes, format } from 'date-fns'
import {
  CalendarCheck, CalendarPlus, Check, CheckCircle2, ChevronDown, ChevronRight, ClipboardCheck, FileText, Loader2, Mail, MapPin,
  MessagesSquare, Moon, PenLine, Phone, PhoneMissed, Reply, Send, Store, UserX, Voicemail, XCircle,
} from 'lucide-vue-next'
import { toast } from 'vue-sonner'
import { INTERACTION_ICONS } from '~/constants/crm-icons'
import { crmStateName } from '~/constants/crm-steps'
import { CRM_GOAL_METRICS } from '~/composables/useCrmGoals'
import { CRM_INBOUND, CRM_TASK_ICON, crmClock, crmDay, crmSentence, crmStageAfter, crmWordsOf, crmWorkday } from '~/lib/crmWords'

definePageMeta({ layout: 'crm', crmScreen: true })

/**
 * Today: one dealer at a time. The step to do now is big and answered with one tap; the rest of the day
 * waits beside it. Appointments that are about to start come first, then what is late, then the rest of today.
 */
const { setHeader } = usePageHeader()
setHeader({ title: 'Today', icon: 'i-lucide-calendar-check' })

const { board, loading, load } = useCrmFollowups()
const { fetchDealershipRecord, logInteraction, updateInteraction, updateDealership } = useCrmDealerships()
const { undo, savedToast } = useCrmUndo()
const { isActionAllowed } = usePermissions()
const { user: me } = useAuth()
const myId = computed(() => String((me.value as any)?.id || ''))
const canEdit = computed(() => isActionAllowed('crm_dealership', 'Edit'))

// ─── Whose work, and where ───
const scope = useLocalStorage<string>('crm-new-today-scope', 'all')
const place = useLocalStorage<string>('crm-new-today-state', 'all')
const users = ref<{ id: string, name: string }[]>([])
onMounted(async () => {
  try { const res = await $fetch<any[]>('/api/users'); users.value = (res || []).filter(u => u.status !== 'Inactive').map(u => ({ id: u.id, name: u.name || u.email })).sort((a, b) => a.name.localeCompare(b.name)) } catch { /* "Everyone" and "My work" still work */ }
})
const failed = ref(false)
async function reload() {
  try { await load(scope.value); failed.value = false } catch { failed.value = true; if (board.value) toast.error('Could not refresh your day. Showing what was loaded before.') }
  loadGoals()
}
watch(scope, () => { picked.value = null; reload() })
const now = ref(new Date())
onMounted(() => {
  reload()
  // Another person may have logged something, and the clock moves the next appointment up.
  const focus = () => { if (document.visibilityState === 'visible') { now.value = new Date(); reload() } }
  const clock = setInterval(() => { now.value = new Date() }, 60_000)
  document.addEventListener('visibilitychange', focus)
  onBeforeUnmount(() => { document.removeEventListener('visibilitychange', focus); clearInterval(clock) })
})
const places = computed(() => [...new Set([...(board.value ? Object.values(board.value).filter(Array.isArray).flat().map((i: any) => i.state) : []), place.value].filter(s => s && s !== 'all'))].sort() as string[])
const personName = computed(() => users.value.find(u => u.id === scope.value)?.name || 'Their')
const whose = computed(() => scope.value === 'all' ? 'Everyone’s work' : scope.value === 'mine' || scope.value === myId.value ? 'My work' : `${personName.value}’s work`)
const scopeLabel = computed(() => place.value === 'all' ? whose.value : `${whose.value} in ${crmStateName(place.value)}`)
const here = (i: { state: string }) => place.value === 'all' || i.state === place.value

// ─── The day ───
type Task = FollowupBoardItem & { key: string, type: string, title: string, late: number, at: string | null }
const tasks = computed<Task[]>(() => {
  const b = board.value
  if (!b) return []
  return [...b.meetingsToday, ...b.callsDue, ...b.followUpsToday, ...b.overdueFollowUps, ...b.revisitsDue].filter(here).map((i) => {
    const a = i.nextAction
    return { ...i, key: a?.interactionId || `revisit-${i.dealershipId}`, type: a?.type || 'revisit', title: a?.text || `Look at ${i.name} again`, late: a?.daysOverdue || 0, at: a && !a.daysOverdue ? a.time : null }
  })
})
const timed = computed(() => tasks.value.filter(t => t.at).sort((a, b) => a.at!.localeCompare(b.at!)))
const untimed = computed(() => tasks.value.filter(t => !t.at).sort((a, b) => b.late - a.late || a.name.localeCompare(b.name)))
const startsIn = (t: Task) => differenceInMinutes(new Date(`${localDay(now.value)}T${t.at}:00`), now.value)
/** The order to work in. */
const queue = computed(() => {
  const near = timed.value.filter(t => startsIn(t) <= 30)
  const late = untimed.value.filter(t => t.late)
  return [...near, ...late, ...timed.value.filter(t => !near.includes(t)), ...untimed.value.filter(t => !t.late)]
})
const done = computed(() => (board.value?.doneToday || []).filter(here))
const showDone = ref(false)

// ─── The one to do now ───
const picked = ref<string | null>(null)
const active = computed(() => queue.value.find(t => t.key === picked.value) || queue.value[0] || null)
const following = computed(() => { const i = queue.value.findIndex(t => t.key === active.value?.key); return queue.value[i + 1] || queue.value.find(t => t.key !== active.value?.key) || null })
const nextLabel = computed(() => following.value ? `Next: ${following.value.name}${following.value.at ? `, ${crmClock(following.value.at, true)}` : ''}` : '')

type Record_ = Awaited<ReturnType<typeof fetchDealershipRecord>> & { emails?: CrmEmail[] }
const record = ref<Record_ | null>(null)
const recordError = ref(false)
let seq = 0
async function loadRecord(id: string) {
  const n = ++seq
  recordError.value = false
  try { const r = await fetchDealershipRecord(id) as Record_; if (n === seq) record.value = r } catch { if (n === seq) recordError.value = true }
}
watch(() => active.value?.dealershipId, (id) => { record.value = null; if (id) loadRecord(id) }, { immediate: true })
const rec = computed(() => record.value?.dealership.id === active.value?.dealershipId ? record.value : null)
const openActions = computed(() => (rec.value?.interactions || []).filter(i => !i.voidedAt && i.nextAction && !i.nextActionDone).sort((a, b) => (a.nextActionDate || '9999').localeCompare(b.nextActionDate || '9999')))
/** The last thing anybody said or wrote about this dealer. */
const quote = computed(() => {
  const i = (rec.value?.interactions || []).filter(i => !i.voidedAt && i.source !== 'audit' && crmWordsOf(i)).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0]
  if (!i) return null
  const inbound = CRM_INBOUND.includes(i.type), day = format(new Date(i.occurredAt), 'MMMM d')
  return { text: inbound ? `“${crmWordsOf(i)}”` : crmWordsOf(i), from: inbound ? `${i.contactName || active.value?.name}, by email on ${day}` : `${crmSentence(i.type, { me: i.user?.id === myId.value, user: i.user?.name, contact: i.contactName })}, ${day}` }
})
const who = computed(() => {
  const t = active.value
  if (!t) return ''
  const where = `${t.name}${t.city ? `, ${[t.city, t.state].filter(Boolean).join(' ')}` : ''}`
  const c = t.contact
  if (!c?.name) return t.title.includes(t.name) ? [t.city, t.state].filter(Boolean).join(', ') : where
  const person = t.title.includes(c.name) ? c.title : [c.name, c.title].filter(Boolean).join(', ')
  return person ? `${person} at ${where}` : where
})
const phone = computed(() => active.value?.contact?.phone || rec.value?.dealership.phone || '')
const maps = computed(() => { const d = rec.value?.dealership; return d && (d.address || d.city) ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent([d.name, d.address, d.city, d.state, d.zip].filter(Boolean).join(' '))}` : '' })

// ─── How did it go? ───
interface Tile { label: string, hint: string, icon: any, quick?: { type: string, outcome: string, days: number, next: string }, start?: QuickLogStart, act?: 'compose' | 'done' | 'revisit' }
const again = (n: number) => { const d = localDay(crmWorkday(n)); return d === localDay(addDays(new Date(), 1)) ? 'tomorrow' : format(crmWorkday(n), 'EEEE') }
const TALKED: Tile = { label: 'We talked', hint: 'Add a quick note', icon: MessagesSquare, start: { type: 'connected_call' } }
const booked = (type: string): Tile => ({ label: 'Meeting booked', hint: 'Pick the day', icon: CalendarPlus, start: { type, outcome: 'Meeting booked', nextType: 'meeting', askDay: true } })
const voicemail = (): Tile => ({ label: 'Left voicemail', hint: `Try again ${again(2)}`, icon: Voicemail, quick: { type: 'voicemail', outcome: 'Left voicemail', days: 2, next: 'call' } })
const tiles = computed<{ title: string, list: Tile[] }>(() => {
  switch (active.value?.type) {
    case 'call': return { title: 'How did the call go?', list: [{ label: 'No answer', hint: `Try again ${again(1)}`, icon: PhoneMissed, quick: { type: 'phone_call', outcome: 'No answer', days: 1, next: 'call' } }, voicemail(), TALKED, booked('connected_call')] }
    case 'visit': return { title: 'How did the visit go?', list: [
      { label: 'We talked', hint: 'Add a quick note', icon: MessagesSquare, start: { type: 'walk_in' } },
      { label: 'Manager was away', hint: `Visit again ${again(2)}`, icon: UserX, quick: { type: 'walk_in', outcome: 'Manager unavailable', days: 2, next: 'visit' } },
      { label: 'Left materials', hint: `Call them ${again(2)}`, icon: FileText, quick: { type: 'walk_in', outcome: 'Left materials', days: 2, next: 'call' } },
      booked('walk_in')] }
    case 'email': return { title: 'Did you send it?', list: [
      { label: 'Write the email', hint: 'Opens it ready to send', icon: PenLine, act: 'compose' },
      { label: 'Sent another way', hint: 'Plan what is next', icon: Send, start: { type: 'email_sent', nextType: 'call' } },
      { label: 'They replied', hint: 'Note what they said', icon: Reply, start: { type: 'email_reply' } }, booked('conversation')] }
    case 'meeting': return { title: 'How did the meeting go?', list: [
      { label: 'We met', hint: 'Add a quick note', icon: CalendarCheck, start: { type: 'meeting_completed' } },
      { label: 'Wants a proposal', hint: 'Plan when to send it', icon: FileText, start: { type: 'meeting_completed', outcome: 'Wants a proposal', nextType: 'proposal' } },
      { label: 'Not a fit', hint: 'Note the reason', icon: XCircle, start: { type: 'meeting_completed', outcome: 'Not a fit' } },
      { label: 'Another meeting', hint: 'Pick the day', icon: CalendarPlus, start: { type: 'meeting_completed', outcome: 'Needs follow-up', nextType: 'meeting', askDay: true } }] }
    case 'proposal': return { title: 'How is the proposal going?', list: [
      { label: 'Proposal sent', hint: 'Plan the follow-up', icon: Send, start: { type: 'proposal_sent', nextType: 'call' } }, TALKED, booked('connected_call'),
      { label: 'They replied', hint: 'Note what they said', icon: Reply, start: { type: 'email_reply' } }] }
    case 'research': return { title: 'How did it go?', list: [
      { label: 'Research done', hint: 'Plan the first contact', icon: ClipboardCheck, start: { type: 'research_completed', nextType: 'call' } },
      { label: 'Just mark it done', hint: 'Nothing to write', icon: Check, act: 'done' }, TALKED, booked('connected_call')] }
    case 'revisit': return { title: 'What did you find?', list: [TALKED, voicemail(), booked('connected_call'), { label: 'Not yet', hint: 'Look again in 3 months', icon: Moon, act: 'revisit' }] }
    default: return { title: 'How did it go?', list: [TALKED, voicemail(), { label: 'They replied', hint: 'Note what they said', icon: Reply, start: { type: 'email_reply' } }, booked('connected_call')] }
  }
})

const start = ref<QuickLogStart | null>(null)
const log = ref<{ dirty: boolean } | null>(null)
const saving = ref('')
/** The last save, shown in place of the card until the person moves on. */
const saved = ref<{ title: string, text: string, dealershipId: string, emailStep?: string } | null>(null)
const mainCard = ref<HTMLElement | null>(null)
function show() { nextTick(() => { const el = mainCard.value; if (el && (el.getBoundingClientRect().top < 60)) el.scrollIntoView({ block: 'start', behavior: 'auto' }) }) }
function pick(t: Task | null) {
  if (log.value?.dirty && !confirm('You have not saved what you wrote. Open another one anyway?')) return
  picked.value = t?.key || null; start.value = null; saved.value = null
  show()
}
function openForm(s: QuickLogStart) { picked.value = active.value!.key; start.value = { ...s }; show() }

async function tap(t: Tile) {
  const task = active.value
  if (!task || saving.value) return
  if (t.act === 'compose') { picked.value = task.key; composing.value = true; return }
  if (t.act === 'done') return markDone()
  if (t.act === 'revisit') return later({ date: localDay(crmWorkday(90)), time: null })
  if (t.start) return openForm(t.start)
  const q = t.quick!, dealer = rec.value?.dealership
  if (!dealer) return
  saving.value = t.label
  const source = rec.value!.interactions.find(i => i.id === task.key)
  const day = localDay(crmWorkday(q.days)), name = task.contact?.name || task.name
  const stage = crmStageAfter(dealer, q.type, q.outcome)
  const body: InteractionInput = {
    type: q.type, outcome: q.outcome, contactId: source?.contactId || rec.value!.contacts.find(c => c.isActive && c.isPrimary)?.id || null,
    nextAction: q.next === task.type ? task.title : q.next === 'visit' ? `Visit ${name}` : `Call ${name}`, nextActionDate: day, nextActionType: q.next,
    completeIds: task.nextAction ? [task.key] : [], moveStage: stage || undefined,
  }
  try {
    const r = await logInteraction(task.dealershipId, body)
    const back = { interactionId: r.interaction.id, closed: body.completeIds!, stageBefore: r.stageMoved ? dealer.stage : null, revisitDate: dealer.revisitDate }
    savedToast(`${task.name}: ${t.label.toLowerCase()}`, `${body.nextAction}, ${crmDay(day)}`, () => undo(task.dealershipId, back), () => { picked.value = task.key; reload() })
    picked.value = null
    await reload()
    show()
  }
  catch (e: any) { toast.error(`Not saved. ${e?.data?.statusMessage || 'Check your connection and tap again.'}`) }
  finally { saving.value = '' }
}

async function onSaved(r: QuickLogSaved) {
  const task = active.value!, dealer = rec.value!.dealership, nextUp = following.value
  savedToast(`Saved for ${task.name}`, r.interaction.nextAction ? `${r.interaction.nextAction}, ${crmDay(r.interaction.nextActionDate)}` : undefined,
    () => undo(task.dealershipId, { interactionId: r.interaction.id, closed: r.closed, stageBefore: r.stageMoved ? r.stageBefore : null, revisitDate: dealer.revisitDate }), () => { saved.value = null; picked.value = task.key; reload() })
  if (r.won) return navigateTo(`/crm/new/dealership/${task.dealershipId}?won=1`)
  start.value = null
  if (r.next && nextUp) picked.value = nextUp.key
  else {
    picked.value = null
    saved.value = { title: crmSentence(r.interaction.type, { me: r.interaction.user?.id === myId.value, user: r.interaction.user?.name, contact: r.interaction.contactName, dealer: task.name }), dealershipId: task.dealershipId,
      text: r.interaction.nextAction ? `Next: ${r.interaction.nextAction}, ${crmDay(r.interaction.nextActionDate)}${r.interaction.nextActionTime ? ` at ${crmClock(r.interaction.nextActionTime)}` : ''}` : `${task.name} has no new step planned.` }
  }
  await reload()
  if (record.value?.dealership.id === task.dealershipId) loadRecord(task.dealershipId)
  show()
}

async function markDone() {
  const task = active.value
  if (!task?.nextAction || saving.value) return
  saving.value = 'done'
  try {
    await updateInteraction(task.dealershipId, task.key, { nextActionDone: true })
    savedToast(`Done: ${task.title}`, task.name, () => updateInteraction(task.dealershipId, task.key, { nextActionDone: false }), () => { picked.value = task.key; saved.value = null; reload() })
    const more = openActions.value.some(a => a.id !== task.key && a.nextActionDate)
    picked.value = null
    saved.value = { title: 'Marked as done', text: more ? `${task.name} still has another step planned.` : `${task.name} has no next step now.`, dealershipId: task.dealershipId }
    await reload()
  }
  catch (e: any) { toast.error(e?.data?.statusMessage || 'Could not save. Try again.') }
  finally { saving.value = '' }
}
async function later(v: { date: string, time: string | null }) {
  const task = active.value
  if (!task || saving.value) return
  saving.value = 'later'
  const before = { date: task.nextAction?.date || task.revisitDate, time: task.nextAction?.time || null }
  const put = (x: { date: string | null, time: string | null }) => task.nextAction
    ? updateInteraction(task.dealershipId, task.key, { nextActionDate: x.date, nextActionTime: x.time })
    : updateDealership(task.dealershipId, { revisitDate: x.date })
  try {
    await put(v)
    savedToast(`Moved to ${crmDay(v.date)}${v.time ? ` at ${crmClock(v.time)}` : ''}`, `${task.title}, ${task.name}`, () => put(before) as Promise<any>, () => { picked.value = task.key; reload() })
    picked.value = null
    await reload()
  }
  catch (e: any) { toast.error(e?.data?.statusMessage || 'Could not move it. Try again.') }
  finally { saving.value = '' }
}

// ─── Email ───
const composing = ref(false)
async function onSent(e: CrmEmail) {
  const task = active.value
  if (!task) return
  const answers = task.type === 'email' && !!task.nextAction
  try { if (answers) await updateInteraction(task.dealershipId, task.key, { nextActionDone: true }) } catch { toast.error('The email was sent, but this step is still open. Mark it done yourself.') }
  const id = task.dealershipId
  await loadRecord(id)
  // The email is already in the history; the follow-up is planned on that same entry, so nothing is counted twice.
  const entry = (record.value?.interactions as CrmInteraction[] | undefined)?.find(i => i.refs?.emailId === e.id)
  if (answers) { picked.value = null; saved.value = { title: `Email sent to ${task.contact?.name || task.name}`, text: entry ? 'When should you follow up if there is no answer?' : 'It is in the dealer’s history.', dealershipId: id, emailStep: entry?.id } }
  await reload()
}
async function planAfterEmail(days: number) {
  const s = saved.value
  if (!s?.emailStep || saving.value) return
  saving.value = 'plan'
  const date = localDay(crmWorkday(days))
  try {
    await updateInteraction(s.dealershipId, s.emailStep, { nextAction: 'Call about the email', nextActionDate: date, nextActionType: 'call' })
    saved.value = { ...s, text: `Next: call about the email, ${crmDay(date)}`, emailStep: undefined }
    await reload()
  }
  catch (e: any) { toast.error(e?.data?.statusMessage || 'Could not plan it. Try again.') }
  finally { saving.value = '' }
}

// ─── Goals ───
const goals = ref<any>(null)
const goalsOfTeam = ref(false)
let goalSeq = 0
async function loadGoals() {
  const n = ++goalSeq, day = localDay()
  const q = (s: string) => $fetch<any>('/api/crm/dashboard', { query: { from: day, to: day, fromTs: new Date(`${day}T00:00:00`).toISOString(), toTs: new Date(`${day}T23:59:59.999`).toISOString(), scope: s } })
  try {
    let r = (await q(scope.value))?.goals, team = scope.value === 'all'
    if (!r?.active && r?.reason === 'team' && !team) { r = (await q('all'))?.goals; team = true }
    if (n === goalSeq) { goals.value = r; goalsOfTeam.value = team }
  }
  catch { /* the strip is left out */ }
}
const SHORT: Record<string, string> = { emails: 'Emails', calls: 'Calls', walkIns: 'Walk-ins', followUps: 'Follow-ups', conversations: 'Conversations', meetingsHeld: 'Meetings' }
const goalRows = computed(() => goals.value?.active ? CRM_GOAL_METRICS.map(m => ({ key: m.key, label: SHORT[m.key] || m.label, ...(goals.value.metrics?.[m.key]?.today || { goal: 0, actual: 0 }) })).filter(g => g.goal > 0) : [])
const goalsTitle = computed(() => goalsOfTeam.value ? 'Team goals today' : scope.value === 'mine' || scope.value === myId.value ? 'Your goals today' : `${personName.value.split(' ')[0]}’s goals today`)

// ─── When you have time ───
const lists = computed(() => {
  const b = board.value
  if (!b) return []
  return [
    { key: 'nonext', title: 'No next step', hint: 'Active dealers with nothing planned', items: b.noNextStep, plan: true },
    { key: 'contact', title: 'Ready for a first contact', hint: 'Researched, not contacted yet', items: b.toContact },
    { key: 'research', title: 'To research', hint: 'Oldest first', items: b.toResearch },
    { key: 'stale', title: 'Deals standing still', hint: `No activity for ${b.rules.STALE_OPP_TOUCH_DAYS} days, or ${b.rules.STALE_OPP_STAGE_DAYS} days at the same stage`, items: b.staleOpportunities },
    { key: 'quiet', title: 'Gone quiet', hint: `Nothing logged for ${b.rules.NO_ACTIVITY_DAYS} days`, items: b.noRecentActivity },
    { key: 'soon', title: 'Coming up this week', hint: 'Planned for the next 7 days', items: b.upcoming, when: true },
  ].map(l => ({ ...l, items: l.items.filter(here) })).filter(l => l.items.length)
})
const openList = ref('')
const shown = ref(10)
function toggleList(k: string) { openList.value = openList.value === k ? '' : k; shown.value = 10 }
const left = computed(() => queue.value.length)
const iconOf = (t: string) => INTERACTION_ICONS[CRM_TASK_ICON[t] || ''] || (t === 'revisit' ? Moon : INTERACTION_ICONS.RefreshCw)
</script>

<template>
  <div class="c-page">
    <header class="c-head">
      <div>
        <h1 class="c-h1">Today</h1>
        <p class="c-mid"><ClientOnly>{{ format(now, 'EEEE, MMMM d') }}.</ClientOnly> <template v-if="board">{{ left ? `${left} ${left === 1 ? 'thing' : 'things'} left to do.` : 'Nothing left to do.' }}</template></p>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger as-child><button type="button" class="c-btn is-line max-w-[200px] shrink-0"><span class="truncate"><ClientOnly fallback="Work">{{ scopeLabel }}</ClientOnly></span><ChevronDown class="size-4 shrink-0" /></button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="c-pop c-menu max-h-[70vh] overflow-y-auto">
          <DropdownMenuLabel>Whose work</DropdownMenuLabel>
          <DropdownMenuItem @click="scope = 'mine'">My work<Check v-if="scope === 'mine'" class="ml-auto size-4" /></DropdownMenuItem>
          <DropdownMenuItem @click="scope = 'all'">Everyone’s work<Check v-if="scope === 'all'" class="ml-auto size-4" /></DropdownMenuItem>
          <DropdownMenuItem v-for="u in users.filter(u => u.id !== myId)" :key="u.id" @click="scope = u.id">{{ u.name }}<Check v-if="scope === u.id" class="ml-auto size-4" /></DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Where</DropdownMenuLabel>
          <DropdownMenuItem @click="place = 'all'">Everywhere<Check v-if="place === 'all'" class="ml-auto size-4" /></DropdownMenuItem>
          <DropdownMenuItem v-for="s in places" :key="s" @click="place = s">{{ crmStateName(s) }}<Check v-if="place === s" class="ml-auto size-4" /></DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>

    <div v-if="!board" class="c-card flex min-h-[320px] flex-col items-center justify-center gap-4 p-8 text-center">
      <template v-if="failed"><h2 class="c-h2">Your day could not be loaded</h2><p class="c-mid">Nothing is lost. Check your connection and try again.</p><button type="button" class="c-btn is-pri" @click="reload">Try again</button></template>
      <p v-else class="c-mid flex items-center gap-2"><Loader2 class="size-5 animate-spin" />Getting your day ready</p>
    </div>

    <div v-else class="t-grid" :class="!left && !done.length && 'is-clear'">
      <aside v-if="left || done.length" class="t-day" aria-label="Your day">
        <div class="mb-2 flex items-center justify-between">
          <h2 class="c-h3">{{ scope === 'mine' || scope === myId ? 'Your day' : 'The day' }}</h2>
          <button v-if="done.length" type="button" class="c-link !text-[15px]" style="color: var(--c-green)" :aria-expanded="showDone" @click="showDone = !showDone"><Check class="size-4" />{{ done.length }} done</button>
        </div>
        <ol v-if="showDone" class="t-list">
          <li v-for="d in done" :key="d.interactionId" class="is-done"><NuxtLink :to="`/crm/new/dealership/${d.dealershipId}`" class="t-row"><time>{{ format(new Date(d.at), 'h:mm a') }}</time><span class="t-dot"><Check class="size-4" /></span><span class="min-w-0"><b>{{ d.name }}</b><span class="t-sub t-what">{{ d.text }}</span></span></NuxtLink></li>
        </ol>
        <ol v-if="timed.length" class="t-list">
          <li v-for="t in timed" :key="t.key" :class="active?.key === t.key && !saved && 'is-on'">
            <button type="button" class="t-row" :aria-current="active?.key === t.key && !saved ? 'step' : undefined" @click="pick(t)"><time>{{ crmClock(t.at) }}</time><span class="t-dot"><component :is="iconOf(t.type)" class="size-4" /></span><span class="min-w-0"><b>{{ t.name }}</b><span class="t-sub t-what">{{ t.title }}</span></span></button>
          </li>
        </ol>
        <p v-if="timed.length && untimed.length" class="t-any">Any time today</p>
        <ol v-if="untimed.length" class="t-list" :class="!timed.length && !showDone && 'no-time'">
          <li v-for="t in untimed" :key="t.key" :class="active?.key === t.key && !saved && 'is-on'">
            <button type="button" class="t-row" :aria-current="active?.key === t.key && !saved ? 'step' : undefined" @click="pick(t)"><time /><span class="t-dot"><component :is="iconOf(t.type)" class="size-4" /></span><span class="min-w-0"><b>{{ t.name }}</b><span class="t-sub t-what">{{ t.title }}</span><span v-if="t.late" class="t-sub"><span class="c-warn whitespace-nowrap">{{ t.late }} day{{ t.late === 1 ? '' : 's' }} late</span></span></span></button>
          </li>
        </ol>
      </aside>

      <section ref="mainCard" class="t-main" aria-live="polite">
        <!-- Saved -->
        <div v-if="saved" class="c-card t-saved">
          <CheckCircle2 class="size-10" style="color: var(--c-green)" :stroke-width="1.5" />
          <h2 class="c-h2">{{ saved.title }}</h2>
          <p class="c-mid">{{ saved.text }}</p>
          <div v-if="saved.emailStep" class="c-chips justify-center"><button v-for="n in [2, 4, 7]" :key="n" type="button" class="c-chip" :disabled="!!saving" @click="planAfterEmail(n)">Call {{ format(crmWorkday(n), 'EEE, MMM d') }}</button></div>
          <div class="mt-2 flex flex-wrap justify-center gap-2">
            <button v-if="active" type="button" class="c-btn is-pri" @click="pick(null)">Open next: {{ active.name }}</button>
            <NuxtLink :to="`/crm/new/dealership/${saved.dealershipId}`" class="c-btn is-line">Open dealer</NuxtLink>
          </div>
        </div>

        <!-- Nothing left -->
        <div v-else-if="!active" class="c-card t-saved">
          <CheckCircle2 class="size-10" style="color: var(--c-green)" :stroke-width="1.5" />
          <h2 class="c-h2">{{ done.length ? 'That was everything for today' : 'Nothing is planned for today' }}</h2>
          <p class="c-mid">{{ lists.length ? 'Want to get ahead? The lists below are waiting for you.' : 'New steps show here on the day you plan them for.' }}</p>
          <NuxtLink to="/crm/new/dealership?stage=Ready+to+Contact" class="c-btn is-pri mt-2">Find a dealer to contact</NuxtLink>
        </div>

        <!-- Write it down -->
        <div v-else-if="start && rec" class="c-card t-log">
          <p class="c-mid c-only-phone mb-3">{{ active.name }}</p>
          <CrmQuickLog ref="log" :key="active.key" :dealership="rec.dealership" :contacts="rec.contacts" :open-actions="openActions" :action-id="active.nextAction ? active.key : null" :start="start" :next-label="nextLabel" @saved="onSaved" @cancel="start = null" />
        </div>

        <!-- Do this now -->
        <article v-else class="t-now">
          <div class="flex items-start justify-between gap-5">
            <div class="min-w-0">
              <p class="t-lbl">{{ active.key === queue[0]?.key ? 'Do this now' : 'You picked this one' }}<span v-if="active.late" class="t-late">{{ active.late }} day{{ active.late === 1 ? '' : 's' }} late</span><span v-else-if="active.at" class="t-at">{{ crmClock(active.at) }}</span></p>
              <h2 class="t-title">{{ active.title }}</h2>
              <p class="t-soft">{{ who }}</p>
            </div>
            <span class="w-[160px] shrink-0 c-hide-phone"><CrmStepStrip :stage="rec?.dealership.stage || active.stage" /></span>
          </div>

          <template v-if="quote"><blockquote class="t-quote">{{ quote.text }}</blockquote><p class="t-soft t-from">{{ quote.from }}</p></template>
          <p v-else-if="!rec && !recordError" class="t-soft t-from mt-5 flex items-center gap-2"><Loader2 class="size-4 animate-spin" />Looking up the last conversation</p>
          <p v-else-if="recordError" class="t-from mt-5">The details did not load. <button type="button" class="underline underline-offset-4" @click="loadRecord(active.dealershipId)">Try again</button></p>

          <div class="t-acts">
            <a v-if="['visit', 'meeting'].includes(active.type) && maps" :href="maps" target="_blank" rel="noopener" class="c-btn is-mint"><MapPin class="size-5" />Directions</a>
            <button v-if="active.type === 'email' && canEdit" type="button" class="c-btn is-mint" :disabled="!rec" @click="picked = active.key; composing = true"><Mail class="size-5" />Write the email</button>
            <a v-if="phone" :href="`tel:${phone}`" class="c-btn" :class="['visit', 'meeting', 'email'].includes(active.type) && (maps || active.type === 'email') ? 'is-dark' : 'is-mint'"><Phone class="size-5" />Call {{ phone }}</a>
            <NuxtLink v-else-if="rec" :to="`/crm/new/dealership/${active.dealershipId}?tab=contacts`" class="c-btn is-dark"><Phone class="size-5" />Add a phone number</NuxtLink>
            <button v-if="active.type !== 'email' && canEdit" type="button" class="c-btn is-dark c-hide-phone" :disabled="!rec" @click="picked = active.key; composing = true"><Mail class="size-5" />Email</button>
            <NuxtLink :to="`/crm/new/dealership/${active.dealershipId}`" class="c-btn is-dark c-hide-phone"><Store class="size-5" />Open dealer</NuxtLink>
          </div>

          <div v-if="canEdit" class="t-how">
            <div class="mb-3 flex flex-wrap items-baseline justify-between gap-x-4"><h3 class="c-h3">{{ tiles.title }}</h3><span v-if="tiles.list.some(t => t.quick)" class="t-soft !text-[15px] c-hide-phone">One tap saves it and plans the next step</span></div>
            <div class="t-tiles">
              <button v-for="t in tiles.list" :key="t.label" type="button" class="t-tile" :disabled="!rec || !!saving" @click="tap(t)">
                <Loader2 v-if="saving === t.label" class="size-[22px] animate-spin" /><component :is="t.icon" v-else class="size-[22px]" :stroke-width="1.75" />
                <span>{{ t.label }}<small>{{ t.hint }}</small></span>
              </button>
            </div>
            <div class="t-more">
              <button type="button" :disabled="!rec" @click="openForm({ type: 'note', pickType: true })">Something else</button>
              <CrmMoveStep :date="active.nextAction?.date" :time="active.nextAction?.time" :no-time="!active.nextAction" :busy="!!saving" @move="later"><button type="button">Do this later</button></CrmMoveStep>
              <button v-if="active.nextAction" type="button" :disabled="!!saving" @click="markDone">Mark done</button>
              <NuxtLink :to="`/crm/new/dealership/${active.dealershipId}`" class="c-only-phone">Open dealer</NuxtLink>
            </div>
          </div>
        </article>

        <div v-if="goalRows.length" class="c-card t-goals" :style="{ '--n': goalRows.length }">
          <div><h2 class="c-h3">{{ goalsTitle }}</h2><NuxtLink to="/crm/new/goals" class="c-link">See all</NuxtLink></div>
          <div v-for="g in goalRows" :key="g.key"><p>{{ g.label }}</p><b>{{ g.actual }}</b> <span class="c-mute">of {{ g.goal }}</span><div class="t-bar"><span :class="g.actual >= g.goal && 'is-full'" :style="{ width: `${Math.min(100, g.actual / g.goal * 100)}%` }" /></div></div>
        </div>
      </section>
    </div>

    <section v-if="board && lists.length" class="mt-7">
      <h2 class="c-h2 mb-3">When you have time</h2>
      <div class="c-card overflow-hidden">
        <div v-for="l in lists" :key="l.key" class="t-acc">
          <button type="button" class="t-acc-head" :aria-expanded="openList === l.key" @click="toggleList(l.key)"><b>{{ l.title }}</b><span class="c-mute c-hide-phone">{{ l.hint }}</span><span class="flex-1" /><span class="tabular-nums">{{ l.items.length }}</span><ChevronDown class="size-[18px] shrink-0 transition-transform" :class="openList === l.key && 'rotate-180'" /></button>
          <ul v-if="openList === l.key">
            <li v-for="i in l.items.slice(0, shown)" :key="`${i.dealershipId}-${i.nextAction?.interactionId || ''}`">
              <NuxtLink :to="`/crm/new/dealership/${i.dealershipId}${l.plan && canEdit ? '?log=follow_up' : ''}`" class="t-acc-row"><span class="min-w-0 flex-1"><b>{{ i.name }}</b><span class="t-sub">{{ [i.contact?.name, i.city].filter(Boolean).join(', ') }}</span></span>
                <span class="c-mid t-why">{{ l.when && i.nextAction ? `${i.nextAction.text}, ${crmDay(i.nextAction.date)}` : i.daysSinceTouch != null ? `Last contact ${i.daysSinceTouch === 0 ? 'today' : `${i.daysSinceTouch} day${i.daysSinceTouch === 1 ? '' : 's'} ago`}` : 'Never contacted' }}</span><span class="c-link">{{ l.plan && canEdit ? 'Plan' : 'Open' }}<ChevronRight class="size-4" /></span></NuxtLink>
            </li>
            <li v-if="l.items.length > shown"><button type="button" class="c-link px-5 py-3" @click="shown += 20">Show more</button></li>
          </ul>
        </div>
      </div>
    </section>

    <CrmNewEmailCompose v-if="rec" v-model:open="composing" :dealership="(rec.dealership as CrmDealership)" :contacts="rec.contacts" :emails="rec.emails || []" @sent="onSent" />
  </div>
</template>

<style scoped>
.t-grid { display: grid; grid-template-columns: 312px minmax(0, 1fr); gap: 20px; align-items: start; }
.t-grid.is-clear { grid-template-columns: minmax(0, 1fr); }
.t-main { scroll-margin-top: 12px; min-width: 0; }
.t-list { list-style: none; margin: 0; padding: 0; }
.t-list li { position: relative; border-radius: 12px; }
.t-list li:not(:last-child)::before { content: ""; position: absolute; left: 85px; top: 42px; bottom: -10px; width: 2px; background: var(--c-line2); opacity: .7; }
.no-time li:not(:last-child)::before { left: 27px; }
.t-row { position: relative; display: grid; grid-template-columns: 60px 32px minmax(0, 1fr); gap: 10px; width: 100%; padding: 10px 12px 10px 0; text-align: left; border-radius: 12px; }
.no-time .t-row { grid-template-columns: 32px minmax(0, 1fr); padding-left: 12px; } .no-time .t-row time { display: none; }
.t-row:hover b { color: var(--c-blueink); }
.t-row time { font-size: 14px; color: var(--c-mid); text-align: right; padding-top: 4px; font-variant-numeric: tabular-nums; }
.t-row b { display: block; font-weight: 500; overflow-wrap: anywhere; }
.t-sub { display: block; font-size: 15px; line-height: 20px; color: var(--c-mid); overflow-wrap: anywhere; }
.t-what { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.t-dot { z-index: 1; width: 32px; height: 32px; border-radius: 50%; background: var(--c-card); border: 1px solid var(--c-line2); display: grid; place-items: center; color: var(--c-mid); }
.is-on { background: var(--c-card); box-shadow: 0 0 0 1px var(--c-line); } .is-on b { font-weight: 600; }
.is-on .t-dot { background: #10243C; border-color: #10243C; color: #7FF0CE; }
.is-done .t-dot { background: var(--c-gtint); border-color: var(--c-gtint); color: var(--c-green); } .is-done b, .is-done .t-sub { color: var(--c-mute); }
.t-any { font-size: 14px; color: var(--c-mute); margin: 12px 0 4px 70px; }

.t-now { --c-off: #34506F; --c-past: #4C9E8C; --c-blue: #7FF0CE; background: var(--c-navy); color: #fff; border-radius: 20px; padding: 28px; }
.t-now :deep(.c-seg-label) { color: var(--c-navytext); } .t-now :deep(.c-ended) { background: var(--c-navy2); color: #fff; }
.t-lbl { color: var(--c-mint); font-weight: 500; margin-bottom: 4px; display: flex; gap: 12px; flex-wrap: wrap; }
.t-late { color: #FFC680; } .t-at { color: var(--c-navytext); }
.t-title { font-size: 32px; line-height: 40px; font-weight: 600; letter-spacing: -.01em; overflow-wrap: anywhere; }
.t-soft { color: var(--c-navytext); }
.t-quote { font-size: 20px; line-height: 30px; margin: 20px 0 4px; padding-left: 16px; border-left: 3px solid var(--c-mint); white-space: pre-line; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
.t-from { font-size: 15px; padding-left: 19px; }
.t-acts { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px; } .t-acts .c-btn { min-height: 52px; font-size: 17px; }
.t-how { margin-top: 24px; padding-top: 20px; border-top: 1px solid var(--c-navyline); }
.t-tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.t-tile { background: #fff; color: #10243C; border-radius: 14px; padding: 14px; text-align: left; font-weight: 600; display: flex; flex-direction: column; gap: 10px; transition: background-color .15s, transform .1s; }
.t-tile:hover:not(:disabled) { background: #E9F0FF; } .t-tile:active:not(:disabled) { transform: scale(.98); } .t-tile:disabled { opacity: .7; }
.t-tile svg { color: #2159D4; } .t-tile small { display: block; margin-top: 2px; font-size: 14px; line-height: 18px; font-weight: 400; color: #44566C; }
.t-more { display: flex; flex-wrap: wrap; gap: 4px 20px; margin-top: 10px; font-size: 15px; } .t-more > * { min-height: 36px; text-decoration: underline; text-underline-offset: 4px; display: inline-flex; align-items: center; } .t-more > .c-only-phone { display: none; }
.t-log { padding: 24px 28px; }
.t-saved { min-height: 300px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 32px 24px; text-align: center; }

.t-goals { display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); gap: 12px 16px; padding: 16px 20px; margin-top: 16px; align-items: center; }
.t-goals > :first-child { grid-column: 1 / -1; display: flex; justify-content: space-between; }
.t-goals p { font-size: 14px; line-height: 20px; color: var(--c-mid); } .t-goals b { font-size: 20px; font-weight: 600; font-variant-numeric: tabular-nums; }
.t-bar { height: 6px; border-radius: 3px; background: var(--c-off); margin-top: 6px; overflow: hidden; } .t-bar span { display: block; height: 100%; border-radius: 3px; background: var(--c-blue); } .t-bar .is-full { background: var(--c-gbar); }

.t-acc + .t-acc { border-top: 1px solid var(--c-line); }
.t-acc-head { width: 100%; min-height: 56px; padding: 8px 20px; display: flex; align-items: center; gap: 12px; text-align: left; } .t-acc-head b { font-weight: 500; } .t-acc-head:hover { background: var(--c-bg); } .t-acc :focus-visible { outline-offset: -3px; }
.t-acc ul { list-style: none; padding: 0 0 8px; margin: 0; }
.t-acc-row { display: flex; align-items: center; gap: 16px; padding: 10px 20px; } .t-acc-row:hover { background: var(--c-bg); } .t-acc-row b { font-weight: 500; }

@media (width < 1200px) { .t-grid { grid-template-columns: 264px minmax(0, 1fr); } .t-tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); } .t-goals { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (width < 900px) {
  .t-grid, .t-grid.is-clear { grid-template-columns: minmax(0, 1fr); }
  .t-main { order: -1; }
  .t-now { padding: 24px 20px; margin-inline: -4px; } .t-title { font-size: 28px; line-height: 34px; } .t-quote { font-size: 18px; line-height: 26px; }
  .t-acts .c-btn { width: 100%; } .t-log { padding: 16px; } .t-tile { padding: 14px 12px; }
  .t-more > .c-only-phone { display: inline-flex; } .t-more > * { min-height: 44px; }
  .t-acc-row { flex-wrap: wrap; gap: 2px 12px; } .t-acc-row > :first-child { flex-basis: 60%; } .t-why { order: 3; flex-basis: 100%; font-size: 15px; line-height: 20px; }
}
</style>
