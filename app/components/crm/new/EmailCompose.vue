<script setup lang="ts">
import type { CrmContact, CrmDealership } from '~/composables/useCrmDealerships'
import type { CrmEmail } from '~/composables/useCrmEmail'
import { ArrowRight, Download, FileText, Loader2, RotateCcw, ScanSearch, Search as SearchIcon, Send, X } from 'lucide-vue-next'
import { format } from 'date-fns'

/**
 * Write an email in three steps: who, which email, are the facts right. The dealer's view of it is beside
 * the steps the whole time, and nothing leaves before the last look ("Check and send", then "Send it").
 * Building and sending is the same as in the earlier composer (useEmailComposer).
 */
const isOpen = defineModel<boolean>('open', { default: false })
const props = withDefaults(defineProps<{
  /** Left out: the first step asks for the dealer. */
  dealership?: CrmDealership | null, contacts?: CrmContact[], emails?: CrmEmail[], followUpOf?: string | null, contactId?: string | null, auditEmail?: boolean
}>(), { dealership: null, contacts: () => [], emails: () => [], followUpOf: null, contactId: null })
const emit = defineEmits<{ sent: [e: CrmEmail], crawl: [] }>()

// ─── The dealer: given by the page, or picked here ───
const { dealerships, fetchDealerships, fetchDealershipRecord } = useCrmDealerships()
const picked = ref<{ dealership: CrmDealership, contacts: CrmContact[], emails: CrmEmail[] } | null>(null)
const find = ref('')
const getting = ref(false)
const pickError = ref('')
const found = computed(() => { const n = find.value.trim().toLowerCase(); return n ? dealerships.value.filter(d => !d.archivedAt && `${d.name} ${d.dealerGroup || ''} ${d.city || ''} ${d.contactSummary?.primary?.fullName || ''}`.toLowerCase().includes(n)).slice(0, 6) : [] })
async function pickDealer(id: string) {
  getting.value = true; pickError.value = ''
  try { const d: any = await fetchDealershipRecord(id); picked.value = { dealership: d.dealership, contacts: d.contacts, emails: d.emails || [] }; find.value = ''; await nextTick(); await c.start() }
  catch { pickError.value = 'That dealer did not load. Try again.' } finally { getting.value = false }
}
const from = reactive({
  dealership: computed(() => props.dealership || picked.value?.dealership || null),
  contacts: computed(() => props.dealership ? props.contacts : picked.value?.contacts || []),
  emails: computed(() => props.dealership ? props.emails : picked.value?.emails || []),
  followUpOf: computed(() => props.followUpOf), contactId: computed(() => props.contactId), auditEmail: computed(() => props.auditEmail),
})
const c = useEmailComposer(isOpen, from, ((e: any, v: any) => emit(e, v)) as any)
const { form, words, template, templates, campaigns, config, activeTemplates, contact, emailable, errors, device, thread, threads, version, designed, noAudit, auditDate, auditAgeDays, preview, previewing, previewError, previewHtml, fromLine, toLine, subjectShown, subjectEdited, subjectFilling, subjectResolved, sending, sendError, duplicate, blocked, pdfUrl, libraryLoaded, OTHER, NONE } = c
const dealer = computed(() => from.dealership)
const check = ref(false)
const more = ref(false)
const rewrite = ref(false)
const allTemplates = ref(false)
watch(isOpen, (o) => { if (!o) return; picked.value = null; find.value = ''; check.value = false; more.value = false; rewrite.value = false; allTemplates.value = false; if (!props.dealership && !dealerships.value.length) fetchDealerships().catch(() => {}) }, { flush: 'sync' })
const shownTemplates = computed(() => { const l = activeTemplates.value; if (allTemplates.value || l.length <= 5) return l; const top = l.slice(0, 4); return template.value && !top.some(t => t.id === template.value!.id) ? [...top, template.value] : top })
const first = computed(() => contact.value?.firstName || 'the dealer')
/** A plain-text email can be reworded for this dealer. It opens with the fields already filled in. */
async function startRewrite() {
  rewrite.value = true
  if (words.value || !version.value || !dealer.value) return
  const ctx = await loadPreviewContext(dealer.value.id).catch(() => null)
  const own = { firstName: contact.value?.firstName || '', lastName: contact.value?.lastName || '', fullName: contact.value?.fullName || '' }
  words.value = (version.value.body || '').replace(/\{\{\s*(\w+)\s*(?:\|\s*([^}]*))?\}\}/g, (m, k: string, f?: string) => (own as any)[k] || ctx?.vars[k] || f || m)
}
watch(() => form.value.templateId, () => { rewrite.value = false })
function look() { if (c.validate()) check.value = true }
const canLook = computed(() => !!dealer.value && !blocked.value && !getting.value)
const crawl = () => { c.goCrawl(); if (!props.dealership && dealer.value) navigateTo(`/crm/new/dealership/${dealer.value.id}?tab=audits&check=1`) }
const facts = computed(() => {
  if (!designed.value || !preview.value) return null
  if (noAudit.value) return 'none'
  return auditDate.value ? 'some' : null
})
const missing = computed(() => (preview.value?.missing || []).map(c.fieldLabel).join(', '))
const askLeave = ref(false)
function close() { if ((words.value || subjectEdited.value) && !askLeave.value) { askLeave.value = true; return } askLeave.value = false; isOpen.value = false }
</script>

<template>
  <Sheet :open="isOpen" @update:open="(o: boolean) => { if (!o) close() }">
    <SheetContent side="right" class="co !w-full !max-w-[1180px] !p-0 !gap-0 flex flex-col [&>button]:hidden">
      <header class="co-head">
        <div class="min-w-0"><SheetTitle class="c-h1 !text-[26px]">{{ thread ? 'Follow-up email' : 'New email' }}</SheetTitle><SheetDescription class="c-mid !text-base">{{ dealer ? `To ${dealer.name}` : 'Start with the dealer' }}</SheetDescription></div>
        <div class="flex gap-2"><button type="button" class="c-btn is-line" @click="close"><X class="size-[18px]" />Close</button><button type="button" class="c-btn is-pri" :disabled="!canLook" @click="look">Check and send<ArrowRight class="size-[18px]" /></button></div>
      </header>
      <div v-if="askLeave" class="c-say is-warn mx-6 mt-4 flex flex-wrap items-center gap-3" role="alertdialog" aria-label="Leave this email?"><span class="flex-1">Your changed words are not sent yet. Close anyway?</span><button type="button" class="c-btn is-line" @click="askLeave = false">Keep writing</button><button type="button" class="c-btn is-line" @click="close">Close without sending</button></div>

      <div class="co-body">
        <div class="c-card co-steps">
          <p v-if="config && !config.canSend" class="c-say is-bad mb-4" role="alert">This app cannot send email yet. The email service key is missing on the server.</p>
          <ol>
            <li><span class="co-n">1</span><div class="min-w-0 flex-1">
              <h3 class="c-h3 mb-2">Who is it for?</h3>
              <template v-if="!dealer">
                <label class="c-find !max-w-none block"><span class="sr-only">Find the dealer</span><SearchIcon class="size-[18px]" /><input v-model="find" type="search" class="c-input" placeholder="Type the dealer’s name" autofocus></label>
                <p v-if="getting" class="c-mute mt-2 flex gap-2"><Loader2 class="size-4 animate-spin" />Getting the dealer</p><p v-if="pickError" class="c-err mt-2" role="alert">{{ pickError }}</p>
                <ul v-if="found.length" class="co-found"><li v-for="d in found" :key="d.id"><button type="button" @click="pickDealer(d.id)"><b>{{ d.name }}</b><span class="c-mute">{{ [d.city, d.state].filter(Boolean).join(', ') }}</span></button></li></ul>
                <p v-else-if="find && dealerships.length" class="c-mute mt-2">No dealer with that name.</p>
              </template>
              <template v-else>
                <select v-model="form.contactId" class="c-select is-wide" aria-label="Person" :aria-invalid="!!errors.to"><option v-for="p in emailable" :key="p.id" :value="p.id">{{ p.fullName }}{{ p.jobTitle || p.role ? `, ${p.jobTitle || p.role}` : '' }}{{ p.isActive ? '' : ' (left)' }}</option><option :value="OTHER">Another address</option></select>
                <input v-if="form.contactId === OTHER" v-model="form.to" type="email" class="c-input mt-2" placeholder="name@dealership.com" autocomplete="off" aria-label="Email address">
                <p v-else-if="contact" class="c-mute mt-1.5 break-all">{{ contact.email }}</p>
                <p v-if="errors.to" class="c-err mt-1.5" role="alert">{{ errors.to }}</p>
                <p v-if="c.bounced.value" class="c-warn mt-1.5">An earlier email to this address came back.</p>
                <button v-if="!dealership" type="button" class="c-link mt-1.5" @click="picked = null">Another dealer</button>
              </template>
            </div></li>
            <li :class="!dealer && 'is-off'"><span class="co-n">2</span><div class="min-w-0 flex-1">
              <h3 class="c-h3 mb-2">Which email?</h3>
              <div v-if="dealer" class="grid gap-2">
                <p v-if="libraryLoaded && !activeTemplates.length" class="c-say is-warn" role="alert">There is no template to send yet. Make one under Email, Templates.</p>
                <button v-for="t in shownTemplates" :key="t.id" type="button" class="co-t" :aria-pressed="form.templateId === t.id" @click="c.applyTemplate(t.id)"><FileText class="size-5 shrink-0" /><span class="min-w-0"><b>{{ t.name }}</b><small>{{ t.description || t.category }}</small></span></button>
                <button v-if="activeTemplates.length > shownTemplates.length" type="button" class="c-link" @click="allTemplates = true">All {{ activeTemplates.length }} templates</button>
                <p v-if="errors.template" class="c-err">{{ errors.template }}</p>
              </div>
              <p v-else class="c-mute">Pick the dealer first</p>
            </div></li>
            <li :class="!dealer && 'is-off'"><span class="co-n">3</span><div class="min-w-0 flex-1">
              <h3 class="c-h3 mb-2">Is it right?</h3>
              <div v-if="dealer" class="grid gap-3">
                <div v-if="facts === 'none'" class="c-say is-warn" role="alert"><b class="font-semibold">No photo check yet</b><p>This email needs the numbers from the dealer’s website. Check it first, then send.</p><button type="button" class="c-btn is-line mt-3" @click="crawl"><ScanSearch class="size-[18px]" />Check their website</button></div>
                <div v-else-if="facts === 'some'" class="c-say" :class="(auditAgeDays || 0) > 14 ? 'is-warn' : 'is-good'"><b class="font-semibold">Numbers from {{ auditDate }}</b><p>{{ (auditAgeDays || 0) > 14 ? `That is ${auditAgeDays} days ago. Check the website again before you send.` : auditAgeDays ? `Checked ${auditAgeDays} day${auditAgeDays === 1 ? '' : 's'} ago` : 'Checked today' }}</p><button v-if="(auditAgeDays || 0) > 0" type="button" class="c-link mt-1" @click="crawl"><RotateCcw class="size-4" />Check the website again</button></div>
                <p v-if="missing && facts !== 'none'" class="c-say is-warn">Nothing on file for: {{ missing }}. Those spots stay empty.</p>
                <label><span class="c-label">Subject</span><span class="relative block"><input v-model="subjectShown" class="c-input" autocomplete="off" :placeholder="subjectFilling ? 'Filling it in' : 'What the dealer reads first'" :aria-invalid="!!errors.subject"><Loader2 v-if="subjectFilling" class="absolute right-3 top-3.5 size-5 animate-spin" /></span></label>
                <p v-if="errors.subject" class="c-err !-mt-1" role="alert">{{ errors.subject }}</p>
                <button v-if="subjectEdited" type="button" class="c-link justify-self-start !-mt-1" @click="c.resetSubject()"><RotateCcw class="size-4" />Use the template’s subject</button>
                <template v-if="version?.format === 'text'"><label v-if="rewrite"><span class="c-label">Message</span><textarea v-model="words" rows="9" class="c-input" /></label><button type="button" class="c-link justify-self-start" @click="rewrite ? (words = '', rewrite = false) : startRewrite()">{{ rewrite ? 'Use the template’s words' : 'Change the words for this dealer' }}</button></template>
                <p v-else-if="version" class="c-mute">The words come from the template. <NuxtLink :to="`/crm/new/email?tab=templates&template=${form.templateId}`" class="c-link !inline" @click="isOpen = false">Change the template</NuxtLink></p>
              </div>
              <p v-else class="c-mute">You see the finished email before it goes</p>
            </div></li>
          </ol>
          <div v-if="dealer" class="co-more">
            <p>{{ thread ? `Follow-up ${c.followUpNumber.value} to “${thread.first.subject}”` : 'First email of a new conversation' }}. {{ campaigns.find(x => x.id === form.campaignId)?.name ? `Campaign: ${campaigns.find(x => x.id === form.campaignId)!.name}.` : 'No campaign.' }} <button type="button" class="c-link !inline" :aria-expanded="more" @click="more = !more">{{ more ? 'Close' : 'Change' }}</button></p>
            <div v-if="more" class="mt-3 grid gap-3">
              <label><span class="c-label">New conversation or follow-up</span><select v-model="form.followUpOf" class="c-select is-wide"><option :value="NONE">A new conversation</option><option v-for="t in threads" :key="t.id" :value="t.id">Follow-up {{ t.count }} to “{{ t.first.subject.slice(0, 50) }}”, {{ format(new Date(t.last.sentAt), 'MMM d') }}{{ t.replied ? ' (answered)' : '' }}</option></select></label>
              <label><span class="c-label">Campaign</span><select v-model="form.campaignId" class="c-select is-wide"><option :value="NONE">No campaign</option><option v-for="x in campaigns.filter(x => !x.archivedAt && x.status !== 'completed')" :key="x.id" :value="x.id">{{ x.name }}</option></select></label>
              <template v-if="template && version">
                <label v-if="template.versions.length > 1"><span class="c-label">Version of the template</span><select :value="form.templateVersion" class="c-select is-wide" @change="c.applyVersion(Number(($event.target as HTMLSelectElement).value))"><option v-for="v in template.versions" :key="v.version" :value="v.version" :disabled="v.status !== 'active'">{{ v.label || `V${v.version}` }}, {{ c.used('versions', v.version) }} sent{{ v.status !== 'active' ? ' (stopped)' : '' }}</option></select></label>
                <label v-if="template.subjects.length > 1"><span class="c-label">Subject line to test</span><select :value="form.subjectVariant" class="c-select is-wide" @change="c.applySubject(($event.target as HTMLSelectElement).value)"><option v-for="s in template.subjects" :key="s.key" :value="s.key" :disabled="s.status !== 'active'">{{ s.key }}: {{ s.text.slice(0, 50) }}, {{ c.used('subjects', s.key) }} sent</option></select></label>
                <p v-if="c.activeVersions.value.length > 1 || c.activeSubjects.value.length > 1" class="c-mute">Picked for you, so every version gets a fair try.</p>
              </template>
            </div>
          </div>
        </div>

        <div class="c-card co-see">
          <div class="c-cardhead"><h3 class="c-h3">What {{ first }} will see</h3><div class="flex gap-2"><div class="c-pick"><button type="button" :aria-pressed="device === 'desktop'" @click="device = 'desktop'">Computer</button><button type="button" :aria-pressed="device === 'mobile'" @click="device = 'mobile'">Phone</button></div><a v-if="pdfUrl" :href="pdfUrl" class="c-btn is-line !px-3" title="Save as PDF" aria-label="Save as PDF"><Download class="size-[18px]" /></a></div></div>
          <p v-if="previewError" class="c-say is-bad m-4" role="alert">{{ previewError }} <button type="button" class="c-link" @click="c.loadPreview()">Try again</button></p>
          <p v-if="!dealer" class="c-mid c-pad">The email shows here once you pick a dealer.</p>
          <CrmEmailPreview v-else v-model:device="device" class="co-frame" :html="previewHtml" :subject="subjectResolved || preview?.subject || ''" :from="fromLine" :to="toLine" :loading="previewing" />
        </div>
      </div>

      <Dialog v-model:open="check">
        <DialogContent class="sm:max-w-lg">
          <DialogHeader><DialogTitle class="!text-[22px] !leading-[30px]">Send it to {{ contact?.fullName || toLine.email }}?</DialogTitle><DialogDescription class="!text-base">One last look. It goes out as soon as you press Send.</DialogDescription></DialogHeader>
          <dl class="co-dl"><div><dt>To</dt><dd>{{ toLine.email }}</dd></div><div><dt>Dealer</dt><dd>{{ dealer?.name }}</dd></div><div><dt>Subject</dt><dd>{{ subjectResolved }}</dd></div><div><dt>Email</dt><dd>{{ template?.name }}, {{ version?.label || `V${version?.version}` }}{{ words ? ', words changed' : '' }}</dd></div><div v-if="auditDate"><dt>Numbers from</dt><dd :class="(auditAgeDays || 0) > 14 && 'c-warn'">{{ auditDate }}</dd></div><div><dt>From</dt><dd>{{ fromLine.name }}, {{ fromLine.email }}</dd></div></dl>
          <p class="c-mute">{{ c.repliesTo.value }} The email is added to the dealer’s history.</p>
          <p v-if="duplicate" class="c-say is-warn" role="alert">{{ duplicate }}</p><p v-if="sendError" class="c-say is-bad" role="alert">{{ sendError }}</p>
          <div class="flex flex-wrap justify-end gap-2"><button type="button" class="c-btn is-line" :disabled="sending" @click="check = false">Go back</button><button type="button" class="c-btn is-pri" :disabled="blocked" @click="c.submit(!!duplicate)"><Loader2 v-if="sending" class="size-5 animate-spin" /><Send v-else class="size-[18px]" />{{ duplicate ? 'Send it again anyway' : 'Send it' }}</button></div>
        </DialogContent>
      </Dialog>
    </SheetContent>
  </Sheet>
</template>

<style scoped>
:global(.co) { background: var(--c-bg) !important; }
.co-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px 16px; padding: 18px 24px; background: var(--c-card); border-bottom: 1px solid var(--c-line); }
.co-body { flex: 1; min-height: 0; overflow-y: auto; display: grid; grid-template-columns: minmax(340px, 430px) minmax(0, 1fr); gap: 16px; padding: 20px 24px 24px; align-items: start; }
.co-steps { padding: 20px; } .co-steps ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 24px; } .co-steps li:not(.co-found li) { display: flex; gap: 14px; }
.co-steps .is-off { opacity: .6; }
.co-n { width: 30px; height: 30px; border-radius: 50%; background: var(--c-navy); color: #fff; font-weight: 600; display: grid; place-items: center; flex: none; font-size: 15px; }
.co-t { display: flex; gap: 12px; align-items: flex-start; width: 100%; padding: 11px 14px; border: 1px solid var(--c-line2); border-radius: 10px; text-align: left; } .co-t:hover { background: var(--c-bg); } .co-t svg { color: var(--c-mute); margin-top: 2px; } .co-t b { font-weight: 600; display: block; } .co-t small { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; font-size: 14px; line-height: 20px; color: var(--c-mute); }
.co-t[aria-pressed="true"] { border-color: var(--c-blue); background: var(--c-tint); box-shadow: inset 0 0 0 1px var(--c-blue); } .co-t[aria-pressed="true"] svg { color: var(--c-blue); }
.co-found { list-style: none; margin: 8px 0 0; padding: 0; border: 1px solid var(--c-line); border-radius: 10px; overflow: hidden; } .co-found li + li { border-top: 1px solid var(--c-line); } .co-found button { display: block; width: 100%; padding: 10px 14px; text-align: left; } .co-found button:hover { background: var(--c-tint); } .co-found b { display: block; font-weight: 600; }
.co-more { border-top: 1px solid var(--c-line); margin-top: 20px; padding-top: 14px; color: var(--c-mid); }
.co-see { overflow: hidden; position: sticky; top: 0; max-height: calc(100dvh - 130px); display: flex; flex-direction: column; } .co-frame { flex: 1; min-height: 0; } .co-frame { border: 0 !important; border-radius: 0 !important; } .co-frame :deep(> :first-child) { display: none; }
.co-dl { margin: 0; } .co-dl div { display: grid; grid-template-columns: 120px minmax(0, 1fr); gap: 12px; padding: 9px 0; border-top: 1px solid var(--c-line); } .co-dl dt { color: var(--c-mute); } .co-dl dd { margin: 0; overflow-wrap: anywhere; font-weight: 500; }
@media (width < 900px) { .co-see { position: static; max-height: none; } .co-body { grid-template-columns: minmax(0, 1fr); padding: 16px; } .co-head { padding: 14px 16px; } .co-head > :last-child { width: 100%; } .co-head .c-btn { flex: 1; } }
</style>
