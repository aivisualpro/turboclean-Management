<script setup lang="ts">
import type { CrmContact, CrmDealership, CrmInteraction, InteractionInput } from '~/composables/useCrmDealerships'
import { localDay } from '~/composables/useCrmDealerships'
import { Check, ChevronDown, Loader2, TriangleAlert } from 'lucide-vue-next'
import { format } from 'date-fns'
import { INTERACTION_TIME_CATEGORY, INTERACTION_TYPES, INTERACTION_TYPE_MAP, LOST_REASONS, OPEN_STAGES, QUEUE_STAGES, TIME_CATEGORIES, WON_STAGE } from '~/constants/crm'
import { INTERACTION_ICONS } from '~/constants/crm-icons'
import { CRM_NEXT, crmClock, crmDay, crmSentence, crmStageAfter, crmWorkday } from '~/lib/crmWords'

/**
 * Write down what happened and plan what is next, saved together in one step.
 *
 *  - Today: opens after a tap ("We talked"), already knowing what happened (`start`).
 *  - Dealer page (`compose`): a line to write in, with Call / Visit / Meeting / Note / More under it.
 *
 * A note needs only its text. Nothing is saved before Save is pressed, and a failed save keeps every word.
 */
export interface QuickLogStart { type: string, outcome?: string, nextType?: string, askDay?: boolean, pickType?: boolean, /** Only plan the next step: nothing happened yet. */ plan?: boolean }
export interface QuickLogSaved { interaction: CrmInteraction, stageMoved: string | null, stageBefore: string, closed: string[], next: boolean, won: boolean }

const props = withDefaults(defineProps<{
  dealership: CrmDealership
  contacts: CrmContact[]
  /** Next steps still open on this dealer. */
  openActions: CrmInteraction[]
  /** The step being answered: closed by this save. */
  actionId?: string | null
  start?: QuickLogStart | null
  compose?: boolean
  /** "Next: Northline Ford, 11:45": shows the "Save and open next" button. */
  nextLabel?: string
}>(), { actionId: null, start: null, compose: false, nextLabel: '' })
const emit = defineEmits<{ saved: [r: QuickLogSaved], cancel: [] }>()

const { logInteraction } = useCrmDealerships()
const { user: me } = useAuth()
const { version: timeVersion } = useCrmTime()
const uid = useId()
const myId = computed(() => String((me.value as any)?.id || ''))

const now = () => format(new Date(), "yyyy-MM-dd'T'HH:mm")
const activeContacts = computed(() => props.contacts.filter(c => c.isActive))
const primary = computed(() => activeContacts.value.find(c => c.isPrimary) || activeContacts.value[0] || null)
const answered = computed(() => props.openActions.find(a => a.id === props.actionId) || null)
const blank = () => ({
  type: props.start?.type || 'note',
  outcome: props.start?.outcome || '',
  notes: '',
  occurredAt: '',
  contactId: (answered.value?.contactId && props.contacts.some(c => c.id === answered.value!.contactId) ? answered.value.contactId : primary.value?.id) || '',
  userId: myId.value,
  nextType: props.start?.nextType || '',
  nextText: '',
  nextDate: '',
  nextTime: '',
  minutes: '' as number | string,
  timeCategory: '',
})
const form = ref(blank())
const keepStage = ref(false)
const details = ref(false)
const allTypes = ref(!!props.start?.pickType)
const pickDay = ref(!!props.start?.askDay)
const lost = ref({ lostReason: '', lostNotes: '', lostCompetitor: '' })
const closing = ref<Set<string>>(new Set())
const saving = ref(false)
const error = ref('')
const askDiscard = ref(false)
const clean = ref('')
const snapshot = () => JSON.stringify([form.value, lost.value])

function reset() {
  form.value = blank()
  keepStage.value = false; details.value = false; allTypes.value = !!props.start?.pickType; pickDay.value = !!props.start?.askDay
  lost.value = { lostReason: '', lostNotes: '', lostCompetitor: '' }
  error.value = ''; askDiscard.value = false
  setDefaultsForNext()
  clean.value = snapshot()
}
const dirty = computed(() => snapshot() !== clean.value)
defineExpose({ dirty, reset })

// ─── What happened ───
const typeDef = computed(() => INTERACTION_TYPE_MAP[form.value.type])
const CALLS = ['phone_call', 'connected_call', 'voicemail']
const isCall = computed(() => CALLS.includes(form.value.type))
const isNote = computed(() => form.value.type === 'note')
const isEmailReply = computed(() => ['email_reply', 'positive_reply', 'negative_reply'].includes(form.value.type))
const KINDS = [{ type: 'phone_call', label: 'Call', icon: 'Phone' }, { type: 'walk_in', label: 'Visit', icon: 'Footprints' }, { type: 'meeting_completed', label: 'Meeting', icon: 'CalendarCheck' }, { type: 'note', label: 'Note', icon: 'StickyNote' }]
const isKind = (t: string) => t === 'phone_call' ? isCall.value : form.value.type === t
const otherType = computed(() => !KINDS.some(k => isKind(k.type)) && typeDef.value)
function setType(t: string) {
  if (isKind(t) && t !== 'note') return
  form.value.type = t
  form.value.outcome = ''
  closing.value = defaultClosing()
}
/** A call's result decides what kind of call it was, so it is only counted once. */
const RESULTS = [{ label: 'No answer', type: 'phone_call', outcome: 'No answer' }, { label: 'Left voicemail', type: 'voicemail', outcome: 'Left voicemail' }, { label: 'We talked', type: 'connected_call', outcome: '' }, { label: 'Meeting booked', type: 'connected_call', outcome: 'Meeting booked' }]
const resultIs = (r: typeof RESULTS[number]) => form.value.type === r.type && (r.type === 'connected_call' ? (r.outcome === 'Meeting booked') === (form.value.outcome === 'Meeting booked') : r.type !== 'phone_call' || form.value.outcome === r.outcome)
function setResult(r: typeof RESULTS[number]) {
  form.value.type = r.type; form.value.outcome = r.outcome
  if (r.outcome === 'Meeting booked') setNext('meeting')
}
const contact = computed(() => props.contacts.find(c => c.id === form.value.contactId) || null)
const firstName = computed(() => contact.value?.firstName || contact.value?.fullName || props.dealership.name)
const planning = computed(() => !!props.start?.plan)
const title = computed(() => planning.value ? 'Plan the next step' : crmSentence(form.value.type, { me: !form.value.userId || form.value.userId === myId.value, user: users.value.find(u => u.id === form.value.userId)?.name, contact: contact.value?.fullName, dealer: props.dealership.name }))

// ─── Steps this finishes ───
const today = localDay()
function defaultClosing() {
  if (props.actionId) return new Set([props.actionId])
  // On the dealer page: a real touch answers what was due; a note answers nothing.
  return new Set(isNote.value ? [] : props.openActions.filter(a => a.nextActionDate && a.nextActionDate <= today).map(a => a.id))
}
const otherOpen = computed(() => props.openActions.filter(a => a.id !== props.actionId))
function toggleClose(id: string) { const s = new Set(closing.value); s.has(id) ? s.delete(id) : s.add(id); closing.value = s }

// ─── What happens next ───
const nextDef = computed(() => CRM_NEXT.find(n => n.key === form.value.nextType) || null)
const nextPlaceholder = computed(() => nextDef.value?.text(contact.value?.fullName || props.dealership.name) || '')
const showNext = computed(() => planning.value || !isNote.value || !!form.value.nextType || planNote.value)
const planNote = ref(false)
const days = computed(() => {
  const out: { value: string, label: string }[] = []
  for (let i = 1; out.length < 4 && i < 9; i++) {
    const d = new Date(Date.now() + i * 86_400_000)
    if (i > 1 && (d.getDay() === 0 || d.getDay() === 6)) continue
    out.push({ value: localDay(d), label: i === 1 ? 'Tomorrow' : format(d, 'EEE d') })
  }
  return [...out, { value: localDay(crmWorkday(7)), label: '1 week' }, { value: localDay(crmWorkday(30)), label: '1 month' }].filter((d, i, a) => a.findIndex(x => x.value === d.value) === i)
})
function setDefaultsForNext() { closing.value = defaultClosing(); planNote.value = false }
function setNext(key: string) {
  form.value.nextType = key
  error.value = ''
  if (key === 'none') { form.value.nextDate = ''; form.value.nextTime = ''; form.value.nextText = '' }
  // A meeting needs its real day; anything else starts on the next working day.
  else if (!form.value.nextDate && key !== 'meeting') form.value.nextDate = localDay(crmWorkday(1))
}

// ─── Stage ───
const suggested = computed(() => {
  const booked = form.value.outcome === 'Meeting booked' || (form.value.nextType === 'meeting' && !!form.value.nextDate)
  return crmStageAfter(props.dealership, form.value.type, form.value.outcome, booked)
})
const moving = computed(() => !!suggested.value && !keepStage.value)
const losing = computed(() => suggested.value === 'Lost' && moving.value)
watch(() => form.value.outcome, (o) => { if ((LOST_REASONS as readonly string[]).includes(o)) lost.value = { ...lost.value, lostReason: o } })

const leftWithout = computed(() => {
  const d = props.dealership
  if (d.dealerId || losing.value || suggested.value === WON_STAGE || !OPEN_STAGES.includes(d.stage) || (QUEUE_STAGES.includes(d.stage) && !moving.value)) return false
  if (form.value.nextType && form.value.nextType !== 'none' && form.value.nextDate) return false
  return !props.openActions.some(a => a.nextActionDate && !closing.value.has(a.id))
})

// ─── Who did it ───
const users = ref<{ id: string, name: string }[]>([])
watch(details, async (v) => {
  if (!v || users.value.length) return
  try { const res = await $fetch<any[]>('/api/users'); users.value = (res || []).filter(u => u.status !== 'Inactive').map(u => ({ id: u.id, name: u.name || u.email })) } catch { /* "Me" stays selected */ }
})

function problem() {
  const f = form.value
  if (isNote.value && !planning.value && !f.notes.trim()) return 'Write the note first'
  if (f.occurredAt && new Date(f.occurredAt).getTime() > Date.now() + 10 * 60_000) { details.value = true; return 'That time has not happened yet. Plan it under “What happens next?”' }
  if (planning.value && (!f.nextType || f.nextType === 'none')) return 'Pick what happens next'
  if (f.nextType && f.nextType !== 'none' && !f.nextDate) { pickDay.value = true; return 'Pick the day for the next step' }
  if (!f.nextType && !isNote.value && leftWithout.value) return 'Pick what happens next, or “Nothing yet”'
  const m = Number(f.minutes)
  if (f.minutes !== '' && (!Number.isFinite(m) || m < 0 || m > 720)) { details.value = true; return 'Time spent is between 1 and 720 minutes' }
  if (losing.value) {
    if (!lost.value.lostReason) return 'Pick the reason this deal was lost'
    if (lost.value.lostReason === 'Other' && !lost.value.lostNotes.trim() && !f.notes.trim()) return 'Say why it was lost in the note'
  }
  return ''
}

async function save(next = false) {
  if (saving.value) return
  error.value = problem()
  if (error.value) return
  saving.value = true
  const f = form.value
  const planned = !!f.nextType && f.nextType !== 'none'
  const stageBefore = props.dealership.stage
  const wantsWon = suggested.value === WON_STAGE && moving.value
  const closed = [...closing.value]
  const minutes = Math.round(Number(f.minutes) || 0)
  const at = f.occurredAt ? new Date(f.occurredAt) : new Date()
  const payload: InteractionInput = {
    type: f.type, occurredAt: at.toISOString(), contactId: f.contactId || null, userId: f.userId || myId.value,
    notes: f.notes.trim() || (planning.value ? 'Planned the next step' : ''), outcome: f.outcome.trim(),
    nextAction: planned ? (f.nextText.trim() || nextPlaceholder.value) : '', nextActionDate: planned ? f.nextDate : null,
    nextActionType: planned ? f.nextType : null, nextActionTime: planned ? (f.nextTime || null) : null,
    completeIds: closed,
    moveStage: moving.value && !wantsWon ? suggested.value! : undefined,
    ...(minutes > 0 ? { minutesSpent: minutes, timeCategory: f.timeCategory || INTERACTION_TIME_CATEGORY[f.type] || 'admin', timeDate: localDay(at) } : {}),
    ...(losing.value ? { lostReason: lost.value.lostReason, lostNotes: lost.value.lostNotes.trim() || (lost.value.lostReason === 'Other' ? f.notes.trim() : ''), lostCompetitor: lost.value.lostCompetitor.trim() } : {}),
  }
  try {
    const r = await logInteraction(props.dealership.id, payload)
    if (minutes) timeVersion.value++
    clean.value = snapshot()
    emit('saved', { interaction: r.interaction, stageMoved: r.stageMoved, stageBefore, closed, next, won: wantsWon })
    if (props.compose) reset()
  }
  catch (e: any) { error.value = `Not saved. ${e?.data?.statusMessage || 'Check your connection and press Save again.'} Everything you wrote is still here.` }
  finally { saving.value = false }
}
function cancel() { if (dirty.value && !askDiscard.value) { askDiscard.value = true; return } reset(); emit('cancel') }
function onBeforeUnload(e: BeforeUnloadEvent) { if (dirty.value) e.preventDefault() }
onMounted(() => window.addEventListener('beforeunload', onBeforeUnload))
onBeforeUnmount(() => window.removeEventListener('beforeunload', onBeforeUnload))
onBeforeRouteLeave(() => { if (dirty.value && !confirm('You have not saved what you wrote. Leave without saving?')) return false })
watch(() => [props.dealership.id, props.start, props.actionId] as const, reset, { immediate: true })
// The steps of the dealer were refreshed while nothing was written yet.
watch(() => props.openActions, () => { if (!dirty.value) closing.value = defaultClosing() })
const heading = ref<HTMLElement | null>(null)
onMounted(() => { if (!props.compose) heading.value?.focus({ preventScroll: true }) })
</script>

<template>
  <form class="c-log" :class="compose && 'is-compose'" @submit.prevent="save(!!nextLabel)" @keydown.ctrl.enter.prevent="save(!!nextLabel)" @keydown.meta.enter.prevent="save(!!nextLabel)">
    <div v-if="!compose" class="flex flex-wrap items-center justify-between gap-2">
      <h2 ref="heading" tabindex="-1" class="c-h2 flex items-center gap-2.5 outline-none"><span class="c-tick"><Check class="size-[18px]" /></span>{{ title }}</h2>
      <span v-if="!planning" class="c-mute">{{ form.occurredAt ? format(new Date(form.occurredAt), 'MMM d, h:mm a') : 'Just now' }} <button type="button" class="c-link ml-1.5" @click="details = true">Change</button></span>
    </div>

    <div v-if="!compose && start?.pickType">
      <h3 class="c-h3 mb-2.5">What happened?</h3>
      <div class="c-chips">
        <button v-for="t in INTERACTION_TYPES" :key="t.key" type="button" class="c-chip" :aria-pressed="form.type === t.key" @click="form.type = t.key; form.outcome = ''"><component :is="INTERACTION_ICONS[t.icon]" class="size-[18px]" />{{ t.label }}</button>
      </div>
    </div>

    <div>
      <label :for="`${uid}-note`" :class="compose ? 'sr-only' : 'c-label'">{{ compose ? 'Write what happened' : planning ? 'Anything to remember? (optional)' : isNote ? 'Your note' : isEmailReply ? 'What did they say?' : 'What should you remember? (optional)' }}</label>
      <textarea :id="`${uid}-note`" v-model="form.notes" class="c-input" :rows="compose ? 1 : 3" :placeholder="compose ? 'Write what happened' : ''" @input="error = ''" />
    </div>

    <div v-if="compose" class="flex flex-wrap items-start gap-2">
      <div class="c-chips flex-1" role="group" aria-label="What was it?">
        <button v-for="k in KINDS" :key="k.type" type="button" class="c-chip" :aria-pressed="isKind(k.type)" @click="setType(k.type)"><component :is="INTERACTION_ICONS[k.icon]" class="size-[18px]" />{{ k.label }}</button>
        <DropdownMenu>
          <DropdownMenuTrigger as-child><button type="button" class="c-chip" :class="otherType && 'is-on'">{{ otherType ? otherType.label : 'More' }}<ChevronDown class="size-4" /></button></DropdownMenuTrigger>
          <DropdownMenuContent align="start" class="c-pop c-menu"><DropdownMenuItem v-for="t in INTERACTION_TYPES" :key="t.key" @click="setType(t.key)"><component :is="INTERACTION_ICONS[t.icon]" class="size-[18px]" />{{ t.label }}</DropdownMenuItem></DropdownMenuContent>
        </DropdownMenu>
      </div>
      <button v-if="isNote && !showNext" type="submit" class="c-btn is-soft" :disabled="saving"><Loader2 v-if="saving" class="size-4 animate-spin" />Save</button>
    </div>
    <button v-if="compose && isNote && !showNext && form.notes.trim()" type="button" class="c-link self-start" @click="planNote = true">Plan a next step too</button>

    <div v-if="isCall && compose">
      <h3 class="c-h3 mb-2.5">How did the call go?</h3>
      <div class="c-chips"><button v-for="r in RESULTS" :key="r.label" type="button" class="c-chip" :aria-pressed="resultIs(r)" @click="setResult(r)">{{ r.label }}</button></div>
    </div>

    <template v-if="showNext">
      <div>
        <h3 class="c-h3 mb-2.5">What happens next?</h3>
        <div class="c-chips" role="group" aria-label="What happens next?">
          <button v-for="n in CRM_NEXT.filter(n => !n.rare || form.nextType === n.key)" :key="n.key" type="button" class="c-chip" :aria-pressed="form.nextType === n.key" @click="setNext(n.key)"><component :is="INTERACTION_ICONS[n.icon]" class="size-[18px]" />{{ n.label }}</button>
          <button v-if="!planning" type="button" class="c-chip" :aria-pressed="form.nextType === 'none'" @click="setNext('none')">Nothing yet</button>
        </div>
        <input v-if="nextDef" v-model="form.nextText" class="c-input mt-2.5" :placeholder="nextPlaceholder" aria-label="What to do, in your words (optional)">
      </div>
      <div v-if="nextDef">
        <h3 class="c-h3 mb-2.5">When?</h3>
        <div class="c-chips" role="group" aria-label="When?">
          <button v-for="d in days" :key="d.value" type="button" class="c-chip" :aria-pressed="form.nextDate === d.value" @click="form.nextDate = d.value; pickDay = false; error = ''">{{ d.label }}</button>
          <input v-if="pickDay || (form.nextDate && !days.some(d => d.value === form.nextDate))" v-model="form.nextDate" type="date" class="c-input c-chip-input" :min="today" aria-label="Day" @change="error = ''">
          <button v-else type="button" class="c-chip" @click="pickDay = true">Pick a date</button>
          <label class="c-time"><span>at</span><input v-model="form.nextTime" type="time" class="c-input c-chip-input" aria-label="Time (optional)"></label>
        </div>
      </div>
    </template>

    <div v-if="suggested" class="c-move">
      <span v-if="moving" class="w-[120px] shrink-0 c-hide-phone"><CrmStepStrip :stage="suggested" :label="false" /></span>
      <span class="min-w-0 flex-1">
        <template v-if="!moving">{{ dealership.name }} stays at <b>{{ dealership.stage }}</b></template>
        <template v-else-if="suggested === WON_STAGE">Next you confirm the won deal and its details</template>
        <template v-else>{{ dealership.name }} moves from {{ dealership.stage }} to <b>{{ suggested }}</b></template>
      </span>
      <button type="button" class="c-link shrink-0" @click="keepStage = !keepStage">{{ moving ? 'Keep as is' : `Move to ${suggested}` }}</button>
    </div>
    <div v-if="losing"><CrmLostReasonFields v-model="lost" /></div>

    <div v-if="otherOpen.length && !planning && !(compose && isNote && !showNext)">
      <h3 class="c-h3 mb-2">{{ actionId ? 'Did this finish anything else?' : 'Did this finish a planned step?' }}</h3>
      <label v-for="a in otherOpen.slice(0, details ? 50 : 3)" :key="a.id" class="c-check"><input type="checkbox" :checked="closing.has(a.id)" @change="toggleClose(a.id)"><span>{{ a.nextAction }}<span class="c-mute">{{ a.nextActionDate ? ` ${crmDay(a.nextActionDate)}${a.nextActionTime ? `, ${crmClock(a.nextActionTime)}` : ''}` : ' no date' }}</span></span></label>
    </div>

    <section v-if="details" class="c-details" aria-label="More details">
      <div><label :for="`${uid}-at`" class="c-label">When it happened</label><input :id="`${uid}-at`" type="datetime-local" class="c-input" :max="now()" :value="form.occurredAt || now()" @change="form.occurredAt = ($event.target as HTMLInputElement).value"></div>
      <div><label :for="`${uid}-who`" class="c-label">With</label><select :id="`${uid}-who`" v-model="form.contactId" class="c-input"><option value="">Nobody in particular</option><option v-for="c in contacts" :key="c.id" :value="c.id">{{ c.fullName }}{{ c.isActive ? '' : ' (left)' }}</option></select></div>
      <div><label :for="`${uid}-by`" class="c-label">Done by</label><select :id="`${uid}-by`" v-model="form.userId" class="c-input"><option :value="myId">Me</option><option v-for="u in users.filter(u => u.id !== myId)" :key="u.id" :value="u.id">{{ u.name }}</option></select></div>
      <div><label :for="`${uid}-min`" class="c-label">Time spent, in minutes</label><div class="flex gap-2"><input :id="`${uid}-min`" v-model="form.minutes" type="number" min="1" max="720" class="c-input !w-24"><select v-if="Number(form.minutes) > 0" :value="form.timeCategory || INTERACTION_TIME_CATEGORY[form.type] || 'admin'" class="c-input" aria-label="Kind of time" @change="form.timeCategory = ($event.target as HTMLSelectElement).value"><option v-for="t in TIME_CATEGORIES" :key="t.key" :value="t.key">{{ t.label }}</option></select></div></div>
      <div v-if="!isNote" class="is-wide">
        <label :for="`${uid}-out`" class="c-label">Result</label><input :id="`${uid}-out`" v-model="form.outcome" class="c-input">
        <div v-if="typeDef?.outcomes?.length" class="c-chips mt-2"><button v-for="o in typeDef.outcomes" :key="o" type="button" class="c-chip" :aria-pressed="form.outcome === o" @click="form.outcome = form.outcome === o ? '' : o">{{ o }}</button></div>
      </div>
    </section>

    <p v-if="error" class="c-err flex items-start gap-2" role="alert"><TriangleAlert class="size-[18px] shrink-0" />{{ error }}</p>
    <p v-else-if="form.nextType === 'none' && leftWithout" class="c-warn">{{ dealership.name }} will have no next step. It shows under “No next step” until you plan one.</p>

    <div v-if="askDiscard" class="c-foot" role="alertdialog" aria-label="Discard what you wrote?">
      <b class="c-h3">Discard what you wrote?</b>
      <button type="button" class="c-btn is-line" @click="askDiscard = false">Keep writing</button>
      <button type="button" class="c-btn is-line" style="color: var(--c-red)" @click="cancel">Discard</button>
    </div>
    <div v-else-if="!compose || showNext" class="c-foot">
      <button v-if="nextLabel" type="submit" class="c-btn is-pri"><Loader2 v-if="saving" class="size-[18px] animate-spin" /><Check v-else class="size-[18px]" />Save and open next</button>
      <button type="button" class="c-btn" :class="nextLabel ? 'is-line' : 'is-pri'" :disabled="saving" @click="save(false)"><Loader2 v-if="saving && !nextLabel" class="size-[18px] animate-spin" />Save</button>
      <button type="button" class="c-btn !px-2.5" :disabled="saving" @click="cancel">Cancel</button>
      <span v-if="nextLabel" class="c-mute c-hide-phone">{{ nextLabel }}</span>
      <span class="flex-1" />
      <button type="button" class="c-link" :aria-expanded="details" @click="details = !details">{{ details ? 'Fewer details' : 'More details' }}</button>
    </div>
  </form>
</template>

<style scoped>
.c-log { display: flex; flex-direction: column; gap: 18px; }
.c-log textarea { min-height: 84px; }
.c-log.is-compose { gap: 12px; }
.is-compose textarea { min-height: 52px; padding-top: 13px; }
.c-tick { width: 32px; height: 32px; flex: none; border-radius: 50%; background: var(--c-gtint); color: var(--c-green); display: grid; place-items: center; }
.c-time { display: inline-flex; align-items: center; gap: 8px; color: var(--c-mid); }
.c-move { background: var(--c-bg); border-radius: 12px; padding: 14px 16px; display: flex; gap: 16px; align-items: center; }
.c-move b { font-weight: 600; }
.c-check { display: flex; align-items: flex-start; gap: 10px; padding: 8px 0; cursor: pointer; }
.c-check input { width: 20px; height: 20px; margin-top: 2px; accent-color: var(--c-blue); flex: none; }
.c-details { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; padding-top: 18px; border-top: 1px solid var(--c-line); }
.c-details .is-wide { grid-column: 1 / -1; }
.c-foot { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
@media (width < 900px) {
  .c-details { grid-template-columns: 1fr; }
  .c-move { flex-wrap: wrap; gap: 8px; }
  .c-foot { position: sticky; bottom: 0; z-index: 5; margin: 0 -16px -16px; padding: 12px 16px; background: var(--c-card); border-top: 1px solid var(--c-line); border-radius: 0 0 16px 16px; }
}
</style>
