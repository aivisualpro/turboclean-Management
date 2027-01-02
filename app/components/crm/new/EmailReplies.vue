<script setup lang="ts">
import type { CrmEmail } from '~/composables/useCrmEmail'
import { localDay } from '~/composables/useCrmDealerships'
import { ArrowLeft, CalendarCheck, Check, CheckCircle2, Loader2, Mail, Minus, Phone, PenLine, Search as SearchIcon, Store, ThumbsDown, ThumbsUp } from 'lucide-vue-next'
import { toast } from 'vue-sonner'
import { format, isToday, isYesterday } from 'date-fns'
import { CRM_NEXT, crmDay, crmWorkday } from '~/lib/crmWords'

/** Answers from dealers, one at a time: is it good news, and what will you do about it? */
const props = defineProps<{ canEdit: boolean }>()
const emit = defineEmits<{ changed: [], followUp: [e: CrmEmail] }>()
const { listEmails, updateEmail, getEmail } = useCrmEmail()
const { dealerships, fetchDealerships, logInteraction } = useCrmDealerships()

const view = ref<'new' | 'all'>('new')
const items = ref<CrmEmail[]>([])
const loading = ref(true)
const failed = ref(false)
const openId = ref<string | null>(null)
const phone = useMediaQuery('(max-width: 899.98px)')
async function load() {
  loading.value = true; failed.value = false
  try {
    if (view.value === 'all') items.value = await listEmails({ direction: 'inbound', limit: 300 })
    else {
      const [review, unmatched] = await Promise.all([listEmails({ needsReview: '1' }), listEmails({ unmatched: '1' })])
      items.value = [...review, ...unmatched].sort((a, b) => at(b).localeCompare(at(a)))
    }
    if (!items.value.some(i => i.id === openId.value)) openId.value = phone.value ? null : items.value[0]?.id || null
  }
  catch { failed.value = true } finally { loading.value = false }
}
const at = (r: CrmEmail) => r.receivedAt || r.sentAt
watch(view, () => { openId.value = null; load() }, { immediate: true })
const r = computed(() => items.value.find(i => i.id === openId.value) || null)
const day = (iso: string) => { const d = new Date(iso); return isToday(d) ? format(d, 'h:mm a') : isYesterday(d) ? 'Yesterday' : format(d, 'MMM d') }
const who = (x: CrmEmail) => x.contactName || x.fromName || x.fromEmail

// ─── The open reply ───
const search = ref('')
const mood = ref<'positive' | 'neutral' | 'negative' | null>(null)
const plan = ref('')
const date = ref('')
const full = ref(false)
const body = ref('')
const original = ref<CrmEmail | null>(null)
const showOriginal = ref(false)
const saving = ref(false)
watch(openId, async (id) => {
  const x = r.value
  mood.value = x?.sentiment || null; plan.value = ''; date.value = ''; full.value = false; body.value = x?.bodyText || ''; original.value = null; showOriginal.value = false; search.value = guess(x)
  if (!x || !id) return
  if (!x.dealershipId && !dealerships.value.length) fetchDealerships().catch(() => {})
  try { const d = await getEmail(id); if (openId.value === id) { body.value = d.email.bodyText || body.value; original.value = d.thread.find(t => t.id === x.inReplyToEmailId) || null } } catch { /* the short text is enough */ }
}, { immediate: true })
const MOODS = [
  { k: 'positive', l: 'Yes', h: 'They want to talk', icon: ThumbsUp }, { k: 'neutral', l: 'Not sure', h: 'Just a question', icon: Minus }, { k: 'negative', l: 'No', h: 'Not interested', icon: ThumbsDown },
] as const
const PLANS = [{ k: 'call', l: 'Call them', icon: Phone }, { k: 'write', l: 'Write back now', icon: PenLine }, { k: 'meeting', l: 'Set a meeting', icon: CalendarCheck }, { k: 'none', l: 'Nothing now', icon: Check }]
const days = computed(() => [{ value: localDay(), label: 'Today' }, { value: localDay(crmWorkday(1)), label: format(crmWorkday(1), 'EEEE') }, { value: localDay(crmWorkday(2)), label: format(crmWorkday(2), 'EEEE') }, { value: localDay(crmWorkday(7)), label: 'In a week' }].filter((d, i, a) => a.findIndex(x => x.value === d.value) === i))
function pick(k: string) { plan.value = k; date.value = k === 'call' ? localDay(crmWorkday(1)) : '' }
const needsDay = computed(() => ['call', 'meeting'].includes(plan.value))
const ready = computed(() => !!mood.value && (!needsDay.value || !!date.value))
const last = computed(() => items.value.length < 2)
async function save() {
  const x = r.value
  if (!x || !x.dealershipId || !ready.value) return
  saving.value = true
  try {
    if (x.sentiment !== mood.value) await updateEmail(x.id, { sentiment: mood.value })
    if (needsDay.value) {
      const name = x.contactName || x.dealershipName
      await logInteraction(x.dealershipId, { type: 'note', occurredAt: new Date().toISOString(), contactId: x.contactId || null, notes: `Planned after ${name} answered “${x.subject}”`, outcome: '', nextAction: CRM_NEXT.find(n => n.key === plan.value)!.text(name), nextActionDate: date.value, nextActionType: plan.value } as any)
      toast.success('Saved', { description: `${plan.value === 'call' ? 'The call' : 'The meeting'} is on your Today list for ${crmDay(date.value)}.` })
    }
    else if (plan.value !== 'write') toast.success('Saved')
    emit('changed')
    const i = items.value.findIndex(z => z.id === x.id)
    if (view.value === 'new') { items.value = items.value.filter(z => z.id !== x.id); openId.value = phone.value ? null : (items.value[i] || items.value[0])?.id || null }
    else items.value = items.value.map(z => z.id === x.id ? { ...z, sentiment: mood.value } : z)
    if (plan.value === 'write') emit('followUp', x)
  }
  catch (e: any) { toast.error(e?.data?.statusMessage || 'Could not save. Nothing was lost, try again.') } finally { saving.value = false }
}

// ─── Which dealer is this? ───
function guess(x: CrmEmail | null) { const d = x?.dealershipId ? '' : (x?.fromEmail || '').split('@')[1] || ''; return d && !/gmail|yahoo|outlook|hotmail|icloud|aol/i.test(d) ? d.split('.')[0]! : '' }
const matches = computed(() => {
  const n = search.value.trim().toLowerCase()
  return n ? dealerships.value.filter(d => [d.name, d.dealershipId, d.website, d.city, d.contactSummary?.primary?.email].join(' ').toLowerCase().includes(n)).slice(0, 6) : []
})
async function attach(id: string, name: string) {
  const x = r.value
  if (!x) return
  saving.value = true
  try { const u = await updateEmail(x.id, { dealershipId: id }); items.value = items.value.map(z => z.id === x.id ? { ...z, ...u, dealershipId: id, dealershipName: name } : z); toast.success(`Added to ${name}`); emit('changed') }
  catch (e: any) { toast.error(e?.data?.statusMessage || 'Could not add it. Try again.') } finally { saving.value = false }
}
const MATCHED: Record<string, string> = { 'reply-address': 'the reply address', 'headers': 'the email thread', 'sender': 'the sender’s address', 'contact': 'the contact’s email', 'manual': 'hand' }
</script>

<template>
  <div class="flex flex-col flex-1 min-w-0">
    <div v-if="!phone || !r" class="c-bar"><div class="c-pick"><button type="button" :aria-pressed="view === 'new'" @click="view = 'new'">Waiting for you</button><button type="button" :aria-pressed="view === 'all'" @click="view = 'all'">All replies</button></div></div>
    <div v-if="failed" class="c-card c-empty" role="alert"><h2 class="c-h2">The replies did not load</h2><button type="button" class="c-btn is-line" @click="load">Try again</button></div>
    <p v-else-if="loading && !items.length" class="c-card c-pad c-mid flex items-center gap-2"><Loader2 class="size-5 animate-spin" />Getting the replies</p>
    <div v-else-if="!items.length" class="c-card c-empty"><CheckCircle2 class="size-9" :stroke-width="1.5" /><h2 class="c-h2">{{ view === 'new' ? 'Every reply is dealt with' : 'No replies yet' }}</h2><p>When a dealer answers one of your emails, it shows here and waits for you.</p><button v-if="view === 'new'" type="button" class="c-btn is-line" @click="view = 'all'">See earlier replies</button></div>

    <div v-else class="c-card rp">
      <ul v-if="!phone || !r" class="rp-list">
        <li v-for="x in items" :key="x.id"><button type="button" :aria-current="x.id === openId ? 'true' : undefined" @click="openId = x.id">
          <span class="flex justify-between gap-2"><b class="truncate">{{ who(x) }}</b><time class="c-mute shrink-0">{{ day(at(x)) }}</time></span>
          <span class="block truncate c-mid" :class="!x.dealershipId && '!text-[var(--c-amber)] font-medium'">{{ x.dealershipName || 'Which dealer is this?' }}</span>
          <span class="block truncate c-mid">{{ x.snippet || x.bodyText }}</span>
        </button></li>
      </ul>
      <section v-if="r" class="rp-main" :aria-label="`Reply from ${who(r)}`">
        <button v-if="phone" type="button" class="c-link mb-3" @click="openId = null"><ArrowLeft class="size-4" />All replies</button>
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0"><h2 class="c-h2">{{ who(r) }}</h2><p class="c-mid">{{ r.dealershipName || r.fromEmail }}</p></div>
          <NuxtLink v-if="r.dealershipId" :to="`/crm/new/dealership/${r.dealershipId}`" class="c-btn is-line"><Store class="size-[18px]" />Open dealer</NuxtLink>
        </div>
        <p class="c-mute mt-3">{{ r.subject }}, {{ format(new Date(at(r)), 'MMM d, h:mm a') }}</p>
        <div class="c-say mt-1.5 whitespace-pre-wrap" style="overflow-wrap: anywhere">{{ full ? body : r.snippet || body }}</div>
        <p class="c-mute mt-2 flex flex-wrap gap-x-4">
          <button v-if="body.length > (r.snippet || '').length + 20" type="button" class="c-link" @click="full = !full">{{ full ? 'Show less' : 'Show the whole email' }}</button>
          <button v-if="original" type="button" class="c-link" @click="showOriginal = true"><Mail class="size-4" />See the email they answered</button>
          <span v-if="r.matchedBy">Linked to this dealer by {{ MATCHED[r.matchedBy] || r.matchedBy }}</span>
        </p>

        <div v-if="!r.dealershipId" class="mt-6">
          <h3 class="c-h3 mb-2">Which dealer is this?</h3>
          <label class="c-find !max-w-none block"><span class="sr-only">Find the dealer</span><SearchIcon class="size-[18px]" /><input v-model="search" type="search" class="c-input" placeholder="Dealer name or city"></label>
          <ul class="c-rows mt-2 rounded-xl border" style="border-color: var(--c-line)"><li v-for="d in matches" :key="d.id" class="!p-0"><button type="button" class="flex w-full justify-between gap-3 px-4 py-3 text-left" :disabled="saving || !canEdit" @click="attach(d.id, d.name)"><b class="font-semibold">{{ d.name }}</b><span class="c-mute">{{ [d.city, d.state].filter(Boolean).join(', ') }}</span></button></li><li v-if="!matches.length" class="c-mute">{{ search ? 'No dealer fits. Try another word.' : 'Type a few letters of the dealer’s name.' }}</li></ul>
        </div>
        <form v-else-if="canEdit" class="mt-6 grid gap-6" @submit.prevent="save">
          <fieldset><legend class="c-h3 mb-2">Is this good news?</legend>
            <div class="rp-mood"><button v-for="m in MOODS" :key="m.k" type="button" class="c-chip" :aria-pressed="mood === m.k" @click="mood = m.k"><component :is="m.icon" class="size-5 shrink-0" /><span>{{ m.l }}<small>{{ m.h }}</small></span></button></div>
          </fieldset>
          <fieldset><legend class="c-h3 mb-2">What will you do?</legend>
            <div class="c-chips"><button v-for="p in PLANS" :key="p.k" type="button" class="c-chip" :aria-pressed="plan === p.k" @click="pick(p.k)"><component :is="p.icon" class="size-[18px]" />{{ p.l }}</button></div>
            <div v-if="needsDay" class="mt-3"><p class="c-label">When?</p><div class="c-chips"><button v-for="d in days" :key="d.value" type="button" class="c-chip" :aria-pressed="date === d.value" @click="date = d.value">{{ d.label }}</button><input v-model="date" type="date" class="c-input c-chip-input" :min="localDay()" aria-label="Another day"></div></div>
          </fieldset>
          <div class="flex flex-wrap items-center gap-3"><button type="submit" class="c-btn is-pri" :disabled="!ready || saving"><Loader2 v-if="saving" class="size-5 animate-spin" /><Check v-else class="size-[18px]" />{{ plan === 'write' ? 'Save and write back' : last || view === 'all' ? 'Save' : 'Save and open next' }}</button><span class="c-mute">{{ !mood ? 'First say if it is good news' : needsDay && !date ? 'Pick a day' : needsDay ? `Goes on your Today list for ${crmDay(date)}` : '' }}</span></div>
        </form>
      </section>
    </div>
    <Dialog v-model:open="showOriginal"><DialogContent class="sm:max-w-4xl max-h-[92vh] overflow-y-auto"><DialogHeader class="sr-only"><DialogTitle>The email they answered</DialogTitle><DialogDescription>As it was sent</DialogDescription></DialogHeader><CrmNewEmailView v-if="original" :email-id="original.id" /></DialogContent></Dialog>
  </div>
</template>

<style scoped>
.rp { display: grid; grid-template-columns: 320px minmax(0, 1fr); flex: 1; overflow: hidden; }
.rp-list { list-style: none; margin: 0; padding: 0; border-right: 1px solid var(--c-line); max-height: calc(100dvh - 300px); min-height: 420px; overflow-y: auto; } .rp-list li { border-bottom: 1px solid var(--c-line); }
.rp-list button { width: 100%; padding: 14px 16px; text-align: left; border-left: 4px solid transparent; } .rp-list button:hover { background: var(--c-bg); } .rp-list button[aria-current] { background: var(--c-tint); border-color: var(--c-blue); } .rp-list b { font-weight: 600; } .rp-list button:focus-visible { outline-offset: -3px; }
.rp-main { padding: 20px 24px 24px; min-width: 0; }
.rp-mood { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; max-width: 620px; } .rp-mood .c-chip { white-space: normal; text-align: left; padding: 12px 14px; align-items: flex-start; } .rp-mood small { display: block; font-size: 14px; line-height: 20px; font-weight: 400; color: var(--c-mute); }
@media (width < 900px) { .rp { grid-template-columns: minmax(0, 1fr); } .rp-list { border: 0; max-height: none; min-height: 0; } .rp-main { padding: 16px; } .rp-mood .c-chip { flex-direction: column; gap: 4px; padding: 12px 10px; } }
</style>
