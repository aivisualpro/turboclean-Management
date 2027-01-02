<script setup lang="ts">
import type { CrmContact, CrmDealership } from '~/composables/useCrmDealerships'
import type { CrmEmail } from '~/composables/useCrmEmail'
import { Plus } from 'lucide-vue-next'
import { toast } from 'vue-sonner'

definePageMeta({ layout: 'crm', crmScreen: true })
const { setHeader } = usePageHeader()
setHeader({ title: 'Email', icon: 'i-lucide-mail' })

// Replies first: they are what waits for somebody. `performance` and `experiments` are the earlier names of Results.
const route = useRoute()
const router = useRouter()
const TABS = [{ key: 'replies', label: 'Replies' }, { key: 'sent', label: 'Sent' }, { key: 'templates', label: 'Templates' }, { key: 'campaigns', label: 'Campaigns' }, { key: 'results', label: 'Results' }, { key: 'settings', label: 'Settings' }]
const tab = computed(() => { const t = String(route.query.tab || ''); return ['performance', 'experiments'].includes(t) ? 'results' : TABS.some(x => x.key === t) ? t : 'replies' })
function go(t: string) { router.push({ query: t === 'replies' ? {} : { tab: t } }) }
watch(() => route.query, () => setHeader({ title: 'Email', icon: 'i-lucide-mail' }), { flush: 'post' })

const { getStats, loadLibrary } = useCrmEmail()
const { fetchDealershipRecord } = useCrmDealerships()
const { isActionAllowed } = usePermissions()
const canEdit = computed(() => isActionAllowed('crm_dealership', 'Edit'))
const waiting = useState<number>('crm-replies-waiting', () => 0)
async function count() { try { const s = await getStats({ groupBy: 'none' }); waiting.value = (Number(s.unclassifiedReplies) || 0) + (Number(s.unmatchedReplies) || 0) } catch { /* a hint only */ } }
onMounted(() => { count(); loadLibrary().catch(() => {}) })

const writing = ref(false)
const rec = ref<{ dealership: CrmDealership, contacts: CrmContact[], emails: CrmEmail[] } | null>(null)
const followUp = ref<string | null>(null)
function write() { rec.value = null; followUp.value = null; writing.value = true }
/** Opens the email as an answer in the same conversation. */
async function answer(e: CrmEmail) {
  if (!e.dealershipId) return
  try { const d: any = await fetchDealershipRecord(e.dealershipId); rec.value = { dealership: d.dealership, contacts: d.contacts, emails: d.emails || [] }; followUp.value = e.direction === 'inbound' ? e.inReplyToEmailId || e.threadId : e.threadId || e.id; await nextTick(); writing.value = true }
  catch { toast.error('The dealer did not load. Try again.') }
}
const again = ref(0)
function sent(e: CrmEmail) { again.value++; router.push({ query: { tab: 'sent', email: e.id } }) }
const lead = computed(() => ({ replies: waiting.value ? `${waiting.value} ${waiting.value === 1 ? 'reply is' : 'replies are'} waiting for you` : 'Nobody is waiting for an answer', sent: 'Every email you sent, as the dealer got it', templates: 'The emails you send again and again', campaigns: 'Emails grouped under one name', results: 'What your emails led to', settings: 'Your name on the emails, and how they are sent' }[tab.value]))
</script>

<template>
  <div class="c-page">
    <header class="c-head"><div><h1 class="c-h1">Email</h1><p class="c-mid">{{ lead }}</p></div><div v-if="canEdit" class="c-head-actions"><button type="button" class="c-btn is-pri" @click="write"><Plus class="size-[18px]" />New email</button></div></header>
    <nav class="c-tabs" aria-label="Email"><button v-for="t in TABS" :key="t.key" type="button" class="c-tab" :aria-current="tab === t.key ? 'page' : undefined" @click="go(t.key)">{{ t.label }}<i v-if="t.key === 'replies' && waiting"> {{ waiting }}</i></button></nav>
    <ClientOnly>
      <CrmNewEmailReplies v-if="tab === 'replies'" :can-edit="canEdit" @changed="count" @follow-up="answer" />
      <CrmNewEmailSent v-else-if="tab === 'sent'" :key="again" :can-edit="canEdit" @follow-up="answer" @write="write" />
      <div v-else-if="tab === 'templates'" class="c-soft"><CrmEmailTemplatesTab :open-id="route.query.template ? String(route.query.template) : null" /></div>
      <CrmNewEmailCampaigns v-else-if="tab === 'campaigns'" :can-edit="canEdit" />
      <CrmNewEmailResults v-else-if="tab === 'results'" />
      <div v-else class="c-soft is-settings"><CrmEmailSettingsTab /></div>
      <CrmNewEmailCompose v-model:open="writing" :dealership="rec?.dealership" :contacts="rec?.contacts" :emails="rec?.emails" :follow-up-of="followUp" @sent="sent" />
    </ClientOnly>
  </div>
</template>

<style scoped>
/* The {{field}} names beside the labels are for template writers. They are listed in the template editor. */
.is-settings :deep(label code) { display: none; } .is-settings :deep(> div) { max-width: none; }
</style>
