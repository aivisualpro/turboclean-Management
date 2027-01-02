<script setup lang="ts">
import type { CrmEmail } from '~/composables/useCrmEmail'
import { ArrowLeft, Loader2, Mail, Minus, Reply, Send, ThumbsDown, ThumbsUp } from 'lucide-vue-next'
import { toast } from 'vue-sonner'
import { format } from 'date-fns'

/** Every email with one dealer, both ways, newest first. Press one to read it as it was sent or received. */
const props = defineProps<{ emails: CrmEmail[], canEdit: boolean, archived?: boolean, hasAudit?: boolean }>()
const emit = defineEmits<{ compose: [followUpOf?: string], audit: [], changed: [] }>()
const { updateEmail, getEmail } = useCrmEmail()
const phone = useMediaQuery('(max-width: 899px)', { ssrWidth: 1280 })
const at = (e: CrmEmail) => e.direction === 'inbound' ? e.receivedAt || e.sentAt : e.sentAt
const list = computed(() => [...props.emails].sort((a, b) => at(b).localeCompare(at(a))))
const picked = ref<string | null>(null)
const open = computed(() => list.value.find(e => e.id === picked.value) || (phone.value ? null : list.value.find(e => e.direction === 'inbound' && !e.sentiment) || list.value[0]) || null)
const sent = computed(() => props.emails.filter(e => e.direction === 'outbound' && e.status !== 'failed'))
const line = computed(() => { const a = sent.value.filter(e => e.repliedAt).length, o = sent.value.filter(e => e.openedAt).length, b = sent.value.filter(e => e.status === 'bounced').length; return [`${sent.value.length} sent`, `${o} opened`, `${a} answered`, b ? `${b} came back` : ''].filter(Boolean).join(', ') })
const status = (e: CrmEmail): [string, string] => e.direction === 'inbound' ? (e.sentiment ? [{ positive: 'Interested', neutral: 'Not sure yet', negative: 'Not interested' }[e.sentiment], e.sentiment === 'positive' ? 'is-good' : ''] : ['Read and decide', 'is-warn'])
  : e.status === 'failed' ? ['Not sent', 'is-bad'] : e.status === 'bounced' ? ['Came back', 'is-bad'] : e.status === 'complained' ? ['Marked as spam', 'is-bad'] : e.repliedAt ? ['Answered', 'is-good'] : e.openedAt ? ['Opened', 'is-blue'] : e.status === 'queued' ? ['Waiting to go out', ''] : e.status === 'delivered' || e.deliveredAt ? ['Arrived', ''] : ['Sent', '']
const day = (iso: string) => format(new Date(iso), new Date(iso).getFullYear() === new Date().getFullYear() ? 'MMM d' : 'MMM d, yyyy')

const full = ref('')
const showFull = ref(false)
watch(() => open.value?.id, async (id) => { full.value = ''; showFull.value = false; const e = open.value; if (!id || e?.direction !== 'inbound') return; full.value = e.bodyText || ''; if (!e.bodyText) try { const r = await getEmail(id); if (open.value?.id === id) full.value = r.email.bodyText } catch {} }, { immediate: true })
const original = computed(() => open.value?.inReplyToEmailId ? list.value.find(e => e.id === open.value!.inReplyToEmailId) : null)
const MOODS = [{ k: 'positive', l: 'Interested', icon: ThumbsUp }, { k: 'neutral', l: 'Not sure yet', icon: Minus }, { k: 'negative', l: 'Not interested', icon: ThumbsDown }] as const
const busy = ref(false)
async function mood(k: 'positive' | 'neutral' | 'negative') {
  const e = open.value; if (!e) return
  busy.value = true
  try { await updateEmail(e.id, { sentiment: e.sentiment === k ? null : k }); picked.value = e.id; emit('changed') } catch (x: any) { toast.error(x?.data?.statusMessage || 'Could not save. Try again.') } finally { busy.value = false }
}
</script>

<template>
  <div>
    <div v-if="!phone || !open" class="c-bar"><p class="c-mid">{{ emails.length ? line : '' }}</p><span v-if="canEdit && emails.length" class="ml-auto flex flex-wrap gap-2"><button v-if="hasAudit" type="button" class="c-btn is-line" @click="emit('audit')">Email the photo results</button><button type="button" class="c-btn is-pri" @click="emit('compose')"><Send class="size-[18px]" />Write an email</button></span></div>
    <div v-if="!list.length" class="c-card c-empty"><Mail class="size-9" :stroke-width="1.5" /><h2 class="c-h2">No emails yet</h2><p>{{ archived ? 'This dealer is archived.' : 'Every email you send and every answer shows here.' }}</p><button v-if="canEdit" type="button" class="c-btn is-pri" @click="emit('compose')"><Send class="size-[18px]" />Write the first email</button></div>
    <div v-else class="de">
      <ul v-if="!phone || !open" class="c-card de-list">
        <li v-for="e in list" :key="e.id"><button type="button" :aria-current="open?.id === e.id ? 'true' : undefined" @click="picked = e.id">
          <span class="de-top"><b>{{ e.direction === 'inbound' ? `${e.contactName || e.fromName || e.fromEmail} answered` : `To ${e.contactName || e.toEmail}` }}</b><time class="c-mute" :datetime="at(e)">{{ day(at(e)) }}</time></span>
          <span class="de-sub">{{ e.direction === 'inbound' ? e.snippet || e.bodyText || e.subject : e.subject || 'No subject' }}</span>
          <span class="de-top"><span class="c-mute truncate">{{ e.direction === 'inbound' ? '' : e.templateName || (e.followUpNumber ? `Follow-up ${e.followUpNumber}` : '') }}</span><span class="c-tag" :class="status(e)[1]">{{ status(e)[0] }}</span></span>
        </button></li>
      </ul>
      <div v-if="open" class="min-w-0">
        <button v-if="phone" type="button" class="c-link mb-3" @click="picked = null"><ArrowLeft class="size-4" />All emails</button>
        <section class="c-card c-pad">
          <CrmNewEmailView v-if="open.direction === 'outbound'" :email-id="open.id" :can-edit="canEdit" no-dealer @follow-up="emit('compose', $event.threadId || $event.id)" @changed="emit('changed')" />
          <template v-else>
            <h2 class="c-h2">{{ open.contactName || open.fromName || open.fromEmail }} answered</h2><p class="c-mute">{{ open.subject }}, {{ format(new Date(at(open)), 'MMM d, h:mm a') }}</p>
            <div class="c-say is-good !text-[var(--c-ink)] mt-4 whitespace-pre-wrap" style="overflow-wrap: anywhere">{{ showFull ? full : open.snippet || full }}</div>
            <p class="mt-2 flex flex-wrap gap-x-5"><button v-if="full.length > (open.snippet || '').length + 20" type="button" class="c-link" @click="showFull = !showFull">{{ showFull ? 'Show less' : 'Show the whole email' }}</button><button v-if="original" type="button" class="c-link" @click="picked = original.id"><Mail class="size-4" />See the email they answered</button><span v-else class="c-mute">Linked to this dealer by the sender’s address.</span></p>
            <template v-if="canEdit"><p class="c-h3 mt-6 mb-2">Is this good news?</p><div class="c-chips"><button v-for="m in MOODS" :key="m.k" type="button" class="c-chip" :aria-pressed="open.sentiment === m.k" :disabled="busy" @click="mood(m.k)"><component :is="m.icon" class="size-[18px]" />{{ m.l }}</button><Loader2 v-if="busy" class="size-5 animate-spin self-center" /></div>
              <button type="button" class="c-btn is-pri mt-6" @click="emit('compose', original?.threadId || original?.id)"><Reply class="size-[18px]" />Write back</button></template>
          </template>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.de { display: grid; grid-template-columns: 330px minmax(0, 1fr); gap: 16px; align-items: start; }
.de-list { overflow-y: auto; max-height: calc(100dvh - 120px); } .de-list li + li { border-top: 1px solid var(--c-line); }
.de-list button { display: grid; gap: 2px; width: 100%; padding: 14px 16px; text-align: left; border-left: 4px solid transparent; } .de-list button:hover { background: var(--c-bg); } .de-list button[aria-current] { background: var(--c-tint); border-color: var(--c-blue); } .de-list button:focus-visible { outline-offset: -3px; }
.de-top { display: flex; justify-content: space-between; align-items: center; gap: 10px; min-width: 0; } .de-top b { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .de-top time { flex: none; } .de-sub { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (width < 1100px) { .de { grid-template-columns: 280px minmax(0, 1fr); } } @media (width < 900px) { .de { grid-template-columns: minmax(0, 1fr); } .de-list { max-height: none; } }
</style>
