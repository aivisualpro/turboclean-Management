<script setup lang="ts">
import type { CrmEmail, EmailOutcomeKey } from '~/composables/useCrmEmail'
import { ChevronDown, Code2, Download, ExternalLink, FileText, Loader2, Megaphone, Reply, Store, TriangleAlert } from 'lucide-vue-next'
import { toast } from 'vue-sonner'
import { format } from 'date-fns'
import { EMAIL_OUTCOMES } from '~/constants/crm'

/**
 * One email, opened: what happened to it, which template it came from, and the message exactly as it
 * went out (the stored copy, never drawn again), with the answers under it.
 */
const props = defineProps<{ emailId: string | null, canEdit?: boolean, /** Already on the dealer's page. */ noDealer?: boolean }>()
const emit = defineEmits<{ followUp: [e: CrmEmail], changed: [] }>()
const { getEmail, updateEmail } = useCrmEmail()
type Full = CrmEmail & { bodyHtml?: string, contentSha256?: string, inlineFiles?: { cid: string, fileId: string }[], envelope?: { from?: string } }
const email = ref<Full | null>(null)
const thread = ref<CrmEmail[]>([])
const loading = ref(false)
const failed = ref(false)
const details = ref(false)
const device = ref<'desktop' | 'mobile'>('desktop')
let seq = 0
async function load() {
  const id = props.emailId, n = ++seq
  if (!id) { email.value = null; return }
  loading.value = true; failed.value = false; details.value = false
  try { const r = await getEmail(id); if (n === seq) { email.value = r.email as Full; thread.value = r.thread } }
  catch { if (n === seq) { failed.value = true; email.value = null } }
  finally { if (n === seq) loading.value = false }
}
watch(() => props.emailId, load, { immediate: true })

const html = computed(() => {
  const e = email.value
  if (!e) return ''
  let h = e.bodyHtml || `<!doctype html><html><body style="margin:0;padding:24px;font:16px/1.6 Arial;color:#111;white-space:pre-wrap">${String(e.bodyText || '').replace(/&/g, '&amp;').replace(/</g, '&lt;')}</body></html>`
  for (const f of e.inlineFiles || []) h = h.split(`cid:${f.cid}`).join(`/api/crm/files/${f.fileId}`)
  return h
})
const when = (iso?: string | null) => iso ? format(new Date(iso), new Date(iso).getFullYear() === new Date().getFullYear() ? 'MMM d, h:mm a' : 'MMM d yyyy, h:mm a') : ''
const bad = computed(() => ['bounced', 'failed', 'complained'].includes(email.value?.status || ''))
/** What happened to it, in order. */
const journey = computed(() => {
  const e = email.value
  if (!e) return []
  if (e.status === 'failed') return [{ l: 'Not sent', at: '', on: true, bad: true }]
  if (e.status === 'bounced') return [{ l: 'Sent', at: when(e.sentAt), on: true }, { l: 'Came back', at: when(e.bouncedAt), on: true, bad: true }]
  return [
    { l: e.status === 'queued' ? 'Waiting to go out' : 'Sent', at: when(e.sentAt), on: true },
    { l: 'Arrived', at: when(e.deliveredAt), on: !!e.deliveredAt || e.status === 'delivered' },
    { l: 'Opened', at: when(e.openedAt), on: !!e.openedAt },
    { l: 'Answered', at: when(e.repliedAt), on: !!e.repliedAt },
  ]
})
const replies = computed(() => thread.value.filter(t => t.direction === 'inbound' && (t.inReplyToEmailId === email.value?.id || thread.value.filter(x => x.direction === 'outbound').length < 2)))
const template = computed(() => { const e = email.value; return e?.templateName ? `${e.templateName}, ${e.templateVersionLabel || `V${e.templateVersion}`}` : '' })
const file = computed(() => email.value ? `/api/crm/email/messages/${email.value.id}/archive` : '')
const busy = ref('')
async function credit(k: EmailOutcomeKey) {
  const e = email.value
  if (!e) return
  busy.value = k
  try { const u = await updateEmail(e.id, { outcomes: { [k]: !e.outcomes?.[k] } }); email.value = { ...e, outcomes: u.outcomes }; emit('changed') }
  catch (x: any) { toast.error(x?.data?.statusMessage || 'Could not save. Try again.') } finally { busy.value = '' }
}
</script>

<template>
  <div class="ev">
    <p v-if="loading && !email" class="c-mid flex items-center gap-2 p-6"><Loader2 class="size-5 animate-spin" />Opening the email</p>
    <div v-else-if="failed" class="c-empty" role="alert"><h3 class="c-h3">This email could not be opened</h3><button type="button" class="c-btn is-line" @click="load">Try again</button></div>
    <template v-else-if="email">
      <header class="ev-head">
        <div class="min-w-0 flex-1">
          <h2 class="c-h2" tabindex="-1">{{ email.subject || 'No subject' }}</h2>
          <p class="c-mid">To {{ email.contactName || email.toEmail }}<template v-if="email.dealershipName && !noDealer"> at {{ email.dealershipName }}</template></p>
          <p class="c-mute">{{ email.toEmail }}<template v-if="email.sentBy?.name">, sent by {{ email.sentBy.name }}</template></p>
        </div>
        <div class="ev-acts">
          <button v-if="canEdit && email.dealershipId && !bad" type="button" class="c-btn is-pri" @click="emit('followUp', email)"><Reply class="size-[18px]" />Follow up</button>
          <NuxtLink v-if="email.dealershipId && !noDealer" :to="`/crm/new/dealership/${email.dealershipId}`" class="c-btn is-line"><Store class="size-[18px]" />Open dealer</NuxtLink>
          <DropdownMenu>
            <DropdownMenuTrigger as-child><button type="button" class="c-btn is-line"><Download class="size-[18px]" />Save</button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" class="c-pop c-menu">
              <DropdownMenuItem as-child><a :href="`${file}?format=pdf&download=1`"><Download class="size-[18px]" />Save as PDF</a></DropdownMenuItem>
              <DropdownMenuItem as-child><a :href="`${file}?format=pdf`" target="_blank"><ExternalLink class="size-[18px]" />Open the PDF</a></DropdownMenuItem>
              <DropdownMenuItem as-child><a :href="`${file}?format=html&download=1`"><Code2 class="size-[18px]" />Save as HTML</a></DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <ol class="ev-trip" aria-label="What happened to this email">
        <li v-for="j in journey" :key="j.l" :class="[j.on && 'is-on', (j as any).bad && 'is-bad']"><b>{{ j.l }}</b><span>{{ j.at || (j.on ? '' : 'Not yet') }}</span></li>
      </ol>
      <p v-if="bad" class="c-say is-bad mb-4 flex gap-2"><TriangleAlert class="size-5 shrink-0" />{{ email.status === 'failed' ? `It was not sent. ${email.failedReason || ''}` : email.status === 'complained' ? 'The dealer marked it as spam. Do not email this address again.' : `The address did not accept it. ${email.bounceReason || 'Check the address with the dealer.'}` }}</p>

      <div class="ev-from">
        <span class="inline-flex items-center gap-2"><FileText class="size-[18px] shrink-0" /><span><template v-if="template">Template: <NuxtLink :to="`/crm/new/email?tab=templates&template=${email.templateId}`" class="c-link">{{ template }}</NuxtLink><template v-if="email.templateEdited">, words changed for this dealer</template></template><template v-else>Written without a template</template></span></span>
        <span v-if="email.campaignName" class="inline-flex items-center gap-2"><Megaphone class="size-[18px] shrink-0" />Campaign: {{ email.campaignName }}</span>
        <button type="button" class="c-link" :aria-expanded="details" @click="details = !details">{{ details ? 'Less' : 'More details' }}<ChevronDown class="size-4 transition-transform" :class="details && 'rotate-180'" /></button>
      </div>
      <dl v-if="details" class="ev-dl">
        <div><dt>From</dt><dd>{{ email.envelope?.from || email.fromEmail }}</dd></div>
        <div><dt>Place in the series</dt><dd>{{ email.followUpNumber ? `Follow-up ${email.followUpNumber}` : 'First email' }}</dd></div>
        <div v-if="email.subjectVariant"><dt>Subject line</dt><dd>{{ email.subjectVariant }}</dd></div>
        <div><dt>Opened</dt><dd>{{ email.openCount || (email.openedAt ? 1 : 0) }} times. Mail apps report this, so it is only a hint.</dd></div>
        <div v-if="email.clickedAt"><dt>Links pressed</dt><dd class="break-all">{{ (email.clickedLinks || []).join(', ') || when(email.clickedAt) }}</dd></div>
        <div v-if="email.contentSha256"><dt>Fingerprint of the stored copy</dt><dd class="break-all font-mono !text-[13px]">{{ email.contentSha256 }}</dd></div>
      </dl>

      <section v-for="r in replies" :key="r.id" class="ev-reply">
        <p class="c-h3">{{ r.contactName || r.fromName || r.fromEmail }} answered <span class="c-mute font-normal">{{ when(r.receivedAt || r.sentAt) }}</span></p>
        <p class="whitespace-pre-wrap mt-1" style="overflow-wrap: anywhere">{{ r.snippet || r.bodyText }}</p>
      </section>
      <div v-if="email.repliedAt && canEdit" class="mb-4">
        <p class="c-label">What came of it?</p>
        <div class="c-chips"><button v-for="o in EMAIL_OUTCOMES" :key="o.key" type="button" class="c-chip" :aria-pressed="!!email.outcomes?.[o.key]" :disabled="busy === o.key" @click="credit(o.key)">{{ o.label }}</button></div>
      </div>

      <p class="c-label">The email as the dealer got it</p>
      <div class="c-soft"><CrmEmailPreview v-model:device="device" compact :html="html" :loading="loading" /></div>
    </template>
  </div>
</template>

<style scoped>
:global([role="dialog"] .ev-head) { padding-right: 36px; }
.ev { min-width: 0; }
.ev-head { display: flex; gap: 12px 16px; align-items: flex-start; flex-wrap: wrap; margin-bottom: 16px; } .ev-head > :first-child { flex-basis: 260px; }
.ev-acts { display: flex; gap: 8px; flex-wrap: wrap; }
.ev-trip { list-style: none; margin: 0 0 16px; padding: 0; display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 6px; }
.ev-trip li { border-top: 6px solid var(--c-off); border-radius: 3px; padding-top: 8px; color: var(--c-mute); } .ev-trip b { display: block; font-weight: 600; line-height: 20px; } .ev-trip span { font-size: 14px; line-height: 20px; }
.ev-trip .is-on { border-color: var(--c-blue); } .ev-trip .is-on b { color: var(--c-ink); } .ev-trip .is-bad { border-color: var(--c-red); } .ev-trip .is-bad b { color: var(--c-red); }
.ev-from { display: flex; flex-wrap: wrap; gap: 6px 20px; align-items: center; padding: 12px 16px; border-radius: 12px; background: var(--c-bg); margin-bottom: 16px; } .ev-from svg { color: var(--c-mute); } .ev-from .c-link { display: inline; } .ev-from button.c-link { display: inline-flex; margin-left: auto; }
.ev-dl { margin: -8px 0 16px; padding: 4px 16px 8px; background: var(--c-bg); border-radius: 12px; } .ev-dl div { display: grid; grid-template-columns: 180px minmax(0, 1fr); gap: 12px; padding: 6px 0; } .ev-dl dt { color: var(--c-mute); } .ev-dl dd { margin: 0; overflow-wrap: anywhere; }
.ev-reply { border-left: 4px solid var(--c-gbar); background: var(--c-gtint); border-radius: 4px 12px 12px 4px; padding: 12px 16px; margin-bottom: 16px; }
@media (width < 700px) { .ev-dl div { grid-template-columns: 1fr; gap: 0; } .ev-trip span { font-size: 13px; } }
</style>
