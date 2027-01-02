<script setup lang="ts">
import type { CrmEmail } from '~/composables/useCrmEmail'
import { ArrowLeft, Download, Loader2, Mail, Search as SearchIcon } from 'lucide-vue-next'
import { format, isToday, isYesterday } from 'date-fns'
import { EMAIL_OUTCOMES, EMAIL_STATUS_STYLE } from '~/constants/crm'

/** Every sent email as an inbox: the list on the left, the real email on the right. */
const props = defineProps<{ canEdit: boolean }>()
const emit = defineEmits<{ followUp: [e: CrmEmail], write: [] }>()
const route = useRoute()
const router = useRouter()
const { listEmails, templates, campaigns } = useCrmEmail()
const search = ref('')
const q = refDebounced(search, 300)
const show = ref('all')
const templateId = ref(String(route.query.by || 'all'))
const campaignId = ref('all')
const rows = ref<CrmEmail[]>([])
const loading = ref(true)
const failed = ref(false)
const limit = ref(60)
let seq = 0
async function load() {
  const n = ++seq
  loading.value = true; failed.value = false
  try {
    const list = await listEmails({ direction: 'outbound', limit: 1000, search: q.value || undefined, campaignId: campaignId.value === 'all' ? undefined : campaignId.value, templateId: templateId.value === 'all' ? undefined : templateId.value })
    if (n === seq) { rows.value = list; limit.value = 60 }
  }
  catch { if (n === seq) failed.value = true }
  finally { if (n === seq) loading.value = false }
}
watch([q, campaignId, templateId], load, { immediate: true })

const BAD = ['bounced', 'complained', 'failed']
const GROUPS = [
  { key: 'all', label: 'All', is: (_: CrmEmail) => true },
  { key: 'waiting', label: 'No answer yet', is: (e: CrmEmail) => !e.repliedAt && !BAD.includes(e.status || '') },
  { key: 'answered', label: 'Answered', is: (e: CrmEmail) => !!e.repliedAt },
  { key: 'bad', label: 'Did not arrive', is: (e: CrmEmail) => BAD.includes(e.status || '') },
]
const matches = (e: CrmEmail) => show.value.startsWith('s:') ? (e.status || 'sent') === show.value.slice(2) : (GROUPS.find(g => g.key === show.value) || GROUPS[0]!).is(e)
const list = computed(() => rows.value.filter(matches))
const phone = useMediaQuery('(max-width: 899.98px)')
const openId = ref<string | null>(route.query.email ? String(route.query.email) : null)
/** On a computer something is always open; on a phone the list comes first. */
const shownId = computed(() => openId.value || (phone.value ? null : list.value[0]?.id || null))
function open(id: string | null) { openId.value = id; router.replace({ query: { ...route.query, email: id || undefined } }) }
watch(show, () => { if (openId.value && !list.value.some(e => e.id === openId.value)) open(null); limit.value = 60 })
const day = (iso: string) => { const d = new Date(iso); return isToday(d) ? format(d, 'h:mm a') : isYesterday(d) ? 'Yesterday' : format(d, d.getFullYear() === new Date().getFullYear() ? 'MMM d' : 'MMM d, yyyy') }
function result(e: CrmEmail): { l: string, c: string } {
  if (e.status === 'failed') return { l: 'Not sent', c: 'is-bad' }
  if (e.status === 'bounced') return { l: 'Came back', c: 'is-bad' }
  if (e.status === 'complained') return { l: 'Marked as spam', c: 'is-bad' }
  if (e.repliedAt) return { l: e.replySentiment === 'positive' ? 'Good answer' : e.replySentiment === 'negative' ? 'Said no' : 'Answered', c: e.replySentiment === 'negative' ? '' : 'is-good' }
  if (e.openedAt) return { l: 'Opened', c: 'is-blue' }
  return { l: e.status === 'queued' ? 'Waiting to go out' : e.status === 'delivered' || e.deliveredAt ? 'Arrived' : 'Sent', c: '' }
}

function exportCsv() {
  const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const head = ['Date', 'Time', 'Dealership', 'Contact', 'Recipient', 'Subject', 'Template', 'Version', 'Subject line', 'Edited', 'Campaign', 'First / follow-up', 'Follow-up #', 'Sent by', 'Status', 'Delivered', 'Bounced', 'Opened (reported)', 'Clicked (reported)', 'Replied', 'Reply sentiment', 'Conversation', 'Meeting', 'Opportunity', 'Proposal', 'Won']
  const lines = list.value.map(e => [format(new Date(e.sentAt), 'yyyy-MM-dd'), format(new Date(e.sentAt), 'HH:mm'), e.dealershipName, e.contactName, e.toEmail, e.subject, e.templateName, e.templateVersionLabel || e.templateVersion, e.subjectVariant, e.templateEdited ? 'yes' : '', e.campaignName,
    e.followUpNumber ? 'Follow-up' : 'First email', e.followUpNumber, e.sentBy?.name, e.status, e.deliveredAt || '', e.bouncedAt || '', e.openedAt ? 'Yes' : '', e.clickedAt ? 'Yes' : '', e.repliedAt || '', e.replySentiment || '',
    ...EMAIL_OUTCOMES.map(o => e.outcomes?.[o.key] ? 'Yes' : '')].map(esc).join(','))
  const blob = new Blob([[head.map(esc).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' })
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `crm_emails_${format(new Date(), 'yyyy-MM-dd')}.csv` })
  a.click(); URL.revokeObjectURL(a.href)
}
const filtered = computed(() => show.value !== 'all' || templateId.value !== 'all' || campaignId.value !== 'all' || !!search.value)
function clear() { show.value = 'all'; templateId.value = 'all'; campaignId.value = 'all'; search.value = '' }
</script>

<template>
  <div class="flex flex-col flex-1 min-w-0">
    <template v-if="!phone || !shownId">
      <div class="c-bar">
        <label class="c-find"><span class="sr-only">Find a sent email</span><SearchIcon class="size-[18px]" /><input v-model="search" type="search" class="c-input" placeholder="Dealer, person or subject"></label>
        <select v-model="templateId" class="c-select" :class="templateId !== 'all' && 'is-on'" aria-label="Template"><option value="all">Any template</option><option v-for="t in templates" :key="t.id" :value="t.id">{{ t.name }}</option></select>
        <select v-if="campaigns.length" v-model="campaignId" class="c-select" :class="campaignId !== 'all' && 'is-on'" aria-label="Campaign"><option value="all">Any campaign</option><option v-for="c in campaigns" :key="c.id" :value="c.id">{{ c.name }}</option></select>
        <button type="button" class="c-btn is-line ml-auto" :disabled="!list.length" @click="exportCsv"><Download class="size-[18px]" />Export</button>
      </div>
      <div class="c-bar">
        <button v-for="g in GROUPS" :key="g.key" type="button" class="c-chip" :aria-pressed="show === g.key" @click="show = g.key">{{ g.label }}<i>{{ rows.filter(g.is).length }}</i></button>
        <select :value="show.startsWith('s:') ? show : ''" class="c-select" :class="show.startsWith('s:') && 'is-on'" aria-label="Exact status" @change="show = ($event.target as HTMLSelectElement).value || 'all'"><option value="">Exact status</option><option v-for="(s, k) in EMAIL_STATUS_STYLE" :key="k" :value="`s:${k}`">{{ s.label }}</option></select>
        <button v-if="filtered" type="button" class="c-link" @click="clear">Show all</button>
      </div>
    </template>

    <div v-if="failed" class="c-card c-empty" role="alert"><h2 class="c-h2">The sent emails did not load</h2><button type="button" class="c-btn is-line" @click="load">Try again</button></div>
    <p v-else-if="loading && !rows.length" class="c-card c-pad c-mid flex items-center gap-2"><Loader2 class="size-5 animate-spin" />Getting the sent emails</p>
    <div v-else-if="!list.length" class="c-card c-empty"><Mail class="size-8" :stroke-width="1.5" /><h2 class="c-h2">{{ filtered ? 'No email fits these filters' : 'No email sent yet' }}</h2><p>{{ filtered ? 'Change or clear them to see more.' : 'Every email you send shows here, with what happened to it.' }}</p><button v-if="filtered" type="button" class="c-btn is-line" @click="clear">Show all</button><button v-else-if="canEdit" type="button" class="c-btn is-pri" @click="emit('write')">Write the first one</button></div>
    <div v-else class="se">
      <div v-if="!phone || !shownId" class="c-card se-list">
        <ul :aria-busy="loading">
          <li v-for="e in list.slice(0, limit)" :key="e.id">
            <button type="button" :aria-current="shownId === e.id ? 'true' : undefined" @click="open(e.id)">
              <span class="se-top"><b>{{ e.dealershipName || e.toEmail }}</b><time :datetime="e.sentAt">{{ day(e.sentAt) }}</time></span>
              <span class="se-sub">{{ e.subject || 'No subject' }}</span>
              <span class="se-top"><span class="c-mute truncate">{{ e.templateName || e.contactName || e.toEmail }}</span><span class="c-tag" :class="result(e).c">{{ result(e).l }}</span></span>
            </button>
          </li>
        </ul>
        <button v-if="list.length > limit" type="button" class="c-link p-4" @click="limit += 60">Show more, {{ list.length - limit }} left</button>
      </div>
      <div v-if="shownId" class="min-w-0">
        <button v-if="phone" type="button" class="c-link mb-3" @click="open(null)"><ArrowLeft class="size-4" />All sent emails</button>
        <div class="c-card c-pad"><CrmNewEmailView :email-id="shownId" :can-edit="props.canEdit" @follow-up="emit('followUp', $event)" @changed="load" /></div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.se { display: grid; grid-template-columns: 340px minmax(0, 1fr); gap: 16px; align-items: start; }
.se-list { overflow: hidden; position: sticky; top: 16px; max-height: calc(100dvh - 120px); overflow-y: auto; } .se-list ul { list-style: none; margin: 0; padding: 0; } .se-list li + li { border-top: 1px solid var(--c-line); }
.se-list li button { display: grid; gap: 2px; width: 100%; padding: 14px 16px; text-align: left; border-left: 4px solid transparent; } .se-list li button:hover { background: var(--c-bg); } .se-list li button[aria-current] { background: var(--c-tint); border-color: var(--c-blue); } .se-list button:focus-visible { outline-offset: -3px; }
.se-top { display: flex; justify-content: space-between; align-items: center; gap: 10px; min-width: 0; } .se-top b { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .se-top time { flex: none; font-size: 14px; color: var(--c-mute); }
.se-sub { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (width < 1100px) { .se { grid-template-columns: 290px minmax(0, 1fr); } }
@media (width < 900px) { .se { grid-template-columns: minmax(0, 1fr); } .se-list { position: static; max-height: none; } }
</style>
