<script setup lang="ts">
import type { CrmActivity, CrmContact, CrmDealership, CrmInteraction } from '~/composables/useCrmDealerships'
import { Camera, Check, ChevronDown, Download, Pencil, Plus, RotateCcw, Search as SearchIcon, Settings2, Trash2, Undo2 } from 'lucide-vue-next'
import { toast } from 'vue-sonner'
import { format, isToday, isYesterday } from 'date-fns'
import { INTERACTION_TYPES, INTERACTION_TYPE_MAP } from '~/constants/crm'
import { INTERACTION_ICONS } from '~/constants/crm-icons'
import { CRM_INBOUND, crmClock, crmDay, crmLate, crmSentence, crmWordsOf } from '~/lib/crmWords'

/** Everything that happened with one dealer, newest first. Changes to the record stay out of it until they are asked for. */
const props = defineProps<{ dealership: CrmDealership, interactions: CrmInteraction[], activity: CrmActivity[], contacts: CrmContact[], canEdit: boolean, myId: string }>()
const emit = defineEmits<{ log: [], edit: [i: CrmInteraction], changed: [] }>()
const { updateInteraction } = useCrmDealerships()

const show = ref<'talk' | 'all' | 'record'>('talk')
const type = ref('all')
const person = ref('all')
const search = ref('')
const removed = ref(false)
const limit = ref(50)
const live = computed(() => props.interactions.filter(i => !i.voidedAt))
const gone = computed(() => props.interactions.length - live.value.length)
const filtered = computed(() => type.value !== 'all' || person.value !== 'all' || !!search.value.trim())
function clear() { type.value = 'all'; person.value = 'all'; search.value = '' }
const types = computed(() => INTERACTION_TYPES.filter(t => props.interactions.some(i => i.type === t.key)))

type Row = { key: string, at: string, i?: CrmInteraction, a?: CrmActivity }
const rows = computed<Row[]>(() => {
  const q = search.value.trim().toLowerCase(), out: Row[] = []
  if (show.value !== 'record') {
    for (const i of props.interactions) {
      if (i.voidedAt && !removed.value) continue
      if (type.value !== 'all' && i.type !== type.value) continue
      if (person.value !== 'all' && (person.value === 'none' ? i.contactId : i.contactId !== person.value)) continue
      if (q && ![i.typeLabel, i.notes, i.outcome, i.nextAction, i.contactName, i.user?.name].join(' ').toLowerCase().includes(q)) continue
      out.push({ key: `i${i.id}`, at: i.occurredAt, i })
    }
  }
  if (show.value !== 'talk' && type.value === 'all' && person.value === 'all') {
    for (const a of props.activity) if (a.type !== 'note' && (!q || `${a.message} ${a.actor?.name}`.toLowerCase().includes(q))) out.push({ key: `a${a.id}`, at: a.at, a })
  }
  return out.sort((x, y) => y.at.localeCompare(x.at))
})
watch([show, type, person, search], () => { limit.value = 50 })
const dayOf = (iso: string) => { const d = new Date(iso); return isToday(d) ? 'Today' : isYesterday(d) ? 'Yesterday' : format(d, d.getFullYear() === new Date().getFullYear() ? 'EEE, MMM d' : 'MMM d, yyyy') }
const title = (i: CrmInteraction) => i.source === 'audit' ? 'Photo check' : crmSentence(i.type, { me: i.user?.id === props.myId, user: i.user?.name, contact: i.contactName })
const text = (i: CrmInteraction) => { const t = i.source === 'audit' ? i.notes.replace(/^Inventory audit: /, '') : crmWordsOf(i); return [i.outcome && i.outcome !== t && i.source !== 'audit' ? `${i.outcome}.` : '', CRM_INBOUND.includes(i.type) && t ? `“${t}”` : t].filter(Boolean).join(' ') }
const open = ref<string | null>(null)

const FIELD: Record<string, string> = { stage: 'Stage', assignedUserName: 'Looked after by', leadSource: 'Where you found them', name: 'Name', dealer: 'Customer', type: 'Kind', occurredAt: 'Date', contactName: 'Person', outcome: 'Result', nextAction: 'Next step', nextActionDate: 'Next step on', user: 'By' }
const val = (k: string, v: any) => v == null || v === '' ? 'empty' : k === 'occurredAt' ? format(new Date(v), 'MMM d, yyyy h:mm a') : Array.isArray(v) ? v.join(', ') : String(v)
const changes = (a: CrmActivity) => a.changes ? Object.entries(a.changes).filter(([k]) => FIELD[k]).map(([k, v]: any) => `${FIELD[k]}: ${val(k, v.from)} to ${val(k, v.to)}`) : []

const busy = ref('')
async function save(i: CrmInteraction, body: Record<string, any>, done: string) {
  busy.value = i.id
  try { await updateInteraction(props.dealership.id, i.id, body); toast.success(done); emit('changed'); return true }
  catch (e: any) { toast.error(e?.data?.statusMessage || 'Could not save. Try again.'); return false } finally { busy.value = '' }
}
const target = ref<CrmInteraction | null>(null)
const reason = ref('')
async function remove() { if (target.value && await save(target.value, { voided: true, voidReason: reason.value.trim() }, 'Removed. You can bring it back from here.')) target.value = null }

function exportCsv() {
  const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const head = ['Date', 'Time', 'Dealership', 'Contact', 'Contact title', 'Activity type', 'User', 'Notes', 'Result / outcome', 'Next action', 'Next-action date', 'Next action done', 'Voided', 'Source']
  const lines = [...props.interactions].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt)).map(i => [format(new Date(i.occurredAt), 'yyyy-MM-dd'), format(new Date(i.occurredAt), 'HH:mm'), `${i.dealershipName} (${i.dealershipCode})`, i.contactName, i.contactTitle, i.typeLabel, i.user?.name, i.notes, i.outcome, i.nextAction, i.nextActionDate, i.nextActionDone ? 'Yes' : '', i.voidedAt ? `Yes — ${i.voidReason}` : '', i.source].map(esc).join(','))
  const el = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([[head.map(esc).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' })), download: `${props.dealership.dealershipId || 'dealership'}_history.csv` })
  el.click(); URL.revokeObjectURL(el.href)
}
</script>

<template>
  <div>
    <div class="c-bar">
      <label class="c-find"><span class="sr-only">Search the history</span><SearchIcon class="size-[18px]" /><input v-model="search" type="search" class="c-input" placeholder="Search the history"></label>
      <select v-model="type" class="c-select" :class="type !== 'all' && 'is-on'" aria-label="Kind"><option value="all">Calls, emails, all kinds</option><option v-for="t in types" :key="t.key" :value="t.key">{{ t.label }}</option></select>
      <select v-model="person" class="c-select" :class="person !== 'all' && 'is-on'" aria-label="With whom"><option value="all">With anyone</option><option value="none">No person named</option><option v-for="c in contacts" :key="c.id" :value="c.id">{{ c.fullName }}{{ c.isActive ? '' : ' (left)' }}</option></select>
      <span class="ml-auto flex gap-2"><button v-if="interactions.length" type="button" class="c-btn is-line" @click="exportCsv"><Download class="size-[18px]" />Export</button><button v-if="canEdit" type="button" class="c-btn is-pri" @click="emit('log')"><Plus class="size-[18px]" />Write it down</button></span>
    </div>
    <div class="c-bar">
      <div class="c-pick"><button v-for="v in [{ k: 'talk', l: 'Calls, emails and visits' }, { k: 'record', l: 'Changes to the record' }, { k: 'all', l: 'Both' }]" :key="v.k" type="button" :aria-pressed="show === v.k" @click="show = v.k as any">{{ v.l }}</button></div>
      <button v-if="gone && show !== 'record'" type="button" class="c-chip" :aria-pressed="removed" @click="removed = !removed">Show removed<i>{{ gone }}</i></button>
      <button v-if="filtered" type="button" class="c-link" @click="clear">Show all</button>
    </div>
    <section class="c-card">
      <div v-if="!rows.length" class="c-empty"><h2 class="c-h2">{{ filtered ? 'Nothing fits these filters' : show === 'record' ? 'Nothing was changed yet' : 'Nothing has happened yet' }}</h2><button v-if="filtered" type="button" class="c-btn is-line" @click="clear">Show all</button><p v-else-if="show !== 'record'">The first call, visit or email starts the story.</p></div>
      <ol v-else>
        <template v-for="(r, n) in rows.slice(0, limit)" :key="r.key">
          <li v-if="!n || dayOf(rows[n - 1]!.at) !== dayOf(r.at)" class="dh-day">{{ dayOf(r.at) }}</li>
          <li v-if="r.i" class="dh" :class="[r.i.voidedAt && 'is-gone', open === r.key && 'is-open']">
            <button type="button" class="dh-row" :aria-expanded="open === r.key" @click="open = open === r.key ? null : r.key">
              <span class="dh-dot" :class="CRM_INBOUND.includes(r.i.type) && 'is-in'"><component :is="r.i.source === 'audit' ? Camera : INTERACTION_ICONS[INTERACTION_TYPE_MAP[r.i.type]?.icon || 'StickyNote']" class="size-[18px]" /></span>
              <span class="min-w-0 flex-1"><b>{{ title(r.i) }}</b><span v-if="r.i.voidedAt" class="c-tag ml-2">Removed</span><span v-if="text(r.i)" class="dh-text c-mid">{{ text(r.i) }}</span><span v-if="r.i.nextAction && !r.i.nextActionDone && !r.i.voidedAt" class="dh-next" :class="r.i.nextActionDate && crmLate(r.i.nextActionDate) && 'c-warn'">Next: {{ r.i.nextAction }}{{ r.i.nextActionDate ? `, ${crmDay(r.i.nextActionDate)}` : '' }}</span></span>
              <time class="c-mute" :datetime="r.at">{{ format(new Date(r.at), 'h:mm a') }}</time><ChevronDown class="size-[18px] shrink-0 c-mute transition-transform" :class="open === r.key && 'rotate-180'" />
            </button>
            <div v-if="open === r.key" class="dh-more">
              <dl>
                <div><dt>Kind</dt><dd>{{ r.i.typeLabel }}{{ r.i.outcome ? `, ${r.i.outcome}` : '' }}</dd></div>
                <div v-if="r.i.contactName"><dt>With</dt><dd>{{ r.i.contactName }}{{ r.i.contactTitle ? `, ${r.i.contactTitle}` : '' }}</dd></div>
                <div><dt>Written down by</dt><dd>{{ (r.i.createdBy || r.i.user)?.name || 'The app' }}{{ r.i.source === 'audit' ? ', from a photo check' : r.i.source === 'conversion' ? ', when the deal was won' : '' }}</dd></div>
                <div v-if="r.i.notes"><dt>Notes</dt><dd class="whitespace-pre-wrap">{{ r.i.notes }}</dd></div>
                <div v-if="r.i.nextAction"><dt>Next step</dt><dd>{{ r.i.nextAction }}, {{ r.i.nextActionDate ? crmDay(r.i.nextActionDate) : 'no day picked' }}{{ r.i.nextActionTime ? ` at ${crmClock(r.i.nextActionTime)}` : '' }}<template v-if="r.i.nextActionDone">. Done{{ r.i.nextActionDoneAt ? ` ${format(new Date(r.i.nextActionDoneAt), 'MMM d')}` : '' }}{{ r.i.nextActionDoneBy?.name ? ` by ${r.i.nextActionDoneBy.name}` : '' }}</template></dd></div>
                <div v-if="r.i.voidedAt"><dt>Removed</dt><dd>{{ format(new Date(r.i.voidedAt), 'MMM d, yyyy') }} by {{ r.i.voidedBy?.name }}{{ r.i.voidReason ? `. ${r.i.voidReason}` : '' }}</dd></div>
              </dl>
              <div v-if="canEdit" class="flex flex-wrap gap-2">
                <button v-if="r.i.voidedAt" type="button" class="c-btn is-line" :disabled="busy === r.i.id" @click="save(r.i, { voided: false }, 'It is back in the history')"><RotateCcw class="size-[18px]" />Bring back</button>
                <template v-else><button type="button" class="c-btn is-line" @click="emit('edit', r.i)"><Pencil class="size-[18px]" />Edit</button>
                  <button v-if="r.i.nextAction" type="button" class="c-btn is-line" :disabled="busy === r.i.id" @click="save(r.i, { nextActionDone: !r.i.nextActionDone }, r.i.nextActionDone ? 'The next step is open again' : 'Next step done')"><component :is="r.i.nextActionDone ? Undo2 : Check" class="size-[18px]" />{{ r.i.nextActionDone ? 'Next step is not done' : 'Next step is done' }}</button>
                  <button type="button" class="c-btn" @click="target = r.i; reason = ''"><Trash2 class="size-[18px]" />Remove</button></template>
              </div>
            </div>
          </li>
          <li v-else-if="r.a" class="dh"><div class="dh-row"><span class="dh-dot is-small"><Settings2 class="size-4" /></span><span class="min-w-0 flex-1"><span>{{ r.a.message }}</span><span v-for="c in changes(r.a)" :key="c" class="block c-mute">{{ c }}</span></span><span class="c-mute text-right">{{ r.a.actor?.name || 'The app' }}<br>{{ format(new Date(r.at), 'h:mm a') }}</span></div></li>
        </template>
      </ol>
      <button v-if="rows.length > limit" type="button" class="c-link p-5" @click="limit += 50">Show more, {{ rows.length - limit }} left</button>
    </section>
    <Dialog :open="!!target" @update:open="(o: boolean) => { if (!o) target = null }"><DialogContent class="sm:max-w-md"><DialogHeader><DialogTitle>Remove this from the history?</DialogTitle><DialogDescription>It stops counting, but it is kept. Press “Show removed” to see it or bring it back.</DialogDescription></DialogHeader><label><span class="c-label">Why? You can leave this empty</span><textarea v-model="reason" rows="2" class="c-input" placeholder="For example: this was another dealer" /></label><DialogFooter><button type="button" class="c-btn is-line" @click="target = null">Cancel</button><button type="button" class="c-btn is-pri" :disabled="!!busy" @click="remove">Remove</button></DialogFooter></DialogContent></Dialog>
  </div>
</template>

<style scoped>
ol { list-style: none; margin: 0; padding: 0; } .dh-day { padding: 18px 20px 6px; font-weight: 600; } .dh-day:not(:first-child) { border-top: 1px solid var(--c-line); }
.dh-row { display: flex; gap: 14px; align-items: flex-start; width: 100%; padding: 12px 20px; text-align: left; } button.dh-row:hover, .is-open { background: var(--c-bg); } .dh-row b { font-weight: 600; } .dh-row time { flex: none; line-height: 24px; } button.dh-row:focus-visible { outline-offset: -3px; } .dh-row > svg { margin-top: 3px; }
.dh-dot { width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; flex: none; background: var(--c-off); color: var(--c-mid); } .dh-dot.is-in { background: var(--c-gtint); color: var(--c-green); } .dh-dot.is-small { background: none; }
.dh-text { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; } .is-open .dh-text { display: none; } .dh-next { display: block; font-weight: 500; } .is-gone b { text-decoration: line-through; color: var(--c-mute); }
.dh-more { padding: 0 20px 18px 70px; } dl { margin: 0 0 14px; } dl div { display: grid; grid-template-columns: 150px minmax(0, 1fr); gap: 12px; padding: 4px 0; } dt { color: var(--c-mute); } dd { margin: 0; overflow-wrap: anywhere; }
@media (width < 700px) { .dh-row { padding: 12px 16px; gap: 12px; } .dh-more { padding: 0 16px 16px; } dl div { grid-template-columns: 1fr; gap: 0; } }
</style>
