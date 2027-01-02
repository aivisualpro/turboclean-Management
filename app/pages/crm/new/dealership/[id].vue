<script setup lang="ts">
import type { CrmActivity, CrmAudit, CrmContact, CrmDealership, CrmInteraction, CrmStageChange, CrmStageDurations } from '~/composables/useCrmDealerships'
import { formatDuration, localDay, verificationState } from '~/composables/useCrmDealerships'
import type { CrmEmail } from '~/composables/useCrmEmail'
import { NURTURE_STAGE, OPEN_STAGES, QUEUE_STAGES } from '~/constants/crm'
import {
  ArrowLeft, ArrowRight, Pencil, Ellipsis, Archive, ArchiveRestore, UserPlus, Mail, Phone, Check, Camera, CalendarClock, Moon, XCircle, Globe, MapPin,
  Trash2, ChevronDown, ChevronRight, Copy, Trophy, ClipboardCheck, Target, ScanSearch, ListChecks, Loader2,
} from 'lucide-vue-next'
import type { QuickLogSaved, QuickLogStart } from '~/components/crm/QuickLog.vue'
import { toast } from 'vue-sonner'
import { format, formatDistanceToNow } from 'date-fns'
import { DEALERSHIP_STAGES, INTERACTION_TYPE_MAP, WON_STAGE } from '~/constants/crm'
import { INTERACTION_ICONS } from '~/constants/crm-icons'
import { crmStepIndex } from '~/constants/crm-steps'
import { CRM_INBOUND, CRM_TASK_ICON, crmClock, crmDay, crmLate, crmSentence, crmWordsOf } from '~/lib/crmWords'

definePageMeta({ layout: 'crm', crmScreen: true })

// Record page: overview, relationship history, emails, pipeline, contacts, audits.
const route = useRoute()
const router = useRouter()
const id = route.params.id as string
const { setHeader } = usePageHeader()
const { fetchDealershipRecord, updateDealership, updateContact, deleteDealership, updateInteraction } = useCrmDealerships()
const { undo, savedToast } = useCrmUndo()
const { user: me } = useAuth()
const myId = computed(() => String((me.value as any)?.id || ''))
const { isActionAllowed } = usePermissions()
const canEdit = computed(() => isActionAllowed('crm_dealership', 'Edit'))
const canDelete = computed(() => isActionAllowed('crm_dealership', 'Delete'))

const { data, pending, error, refresh } = await useAsyncData(`crm-dealership-${id}`, () => fetchDealershipRecord(id))
/** Only a real 404 / bad id means "not found"; anything else is a failed load, tried once more in the browser. */
const notFound = computed(() => { const c = (error.value as any)?.statusCode || (error.value as any)?.status; return c === 404 || c === 400 })
onMounted(() => { if (error.value && !notFound.value) refresh() })
const dealership = computed<CrmDealership | null>(() => data.value?.dealership || null)
const contacts = computed<CrmContact[]>(() => data.value?.contacts || [])
const activity = computed<CrmActivity[]>(() => data.value?.activity || [])
const interactions = computed<CrmInteraction[]>(() => data.value?.interactions || [])
const emails = computed<CrmEmail[]>(() => (data.value as any)?.emails || [])
const repliesToReview = computed(() => emails.value.filter(e => e.direction === 'inbound' && !e.sentiment).length)
// ─── Email ───
const showCompose = ref(false)
const composeFollowUp = ref<string | null>(null)
/** Open the composer on the inventory-audit email as a new conversation (from the audit tab). */
const composeAudit = ref(false)
const composeTo = ref<string | null>(null)
function openCompose(followUpOf?: string, to?: string) { composeTo.value = to || null; composeAudit.value = false; composeFollowUp.value = followUpOf || null; showCompose.value = true }
function openAuditEmail() { composeTo.value = null; composeFollowUp.value = null; composeAudit.value = true; showCompose.value = true }
const liveInteractions = computed(() => interactions.value.filter(i => !i.voidedAt))
const openNextActions = computed(() => liveInteractions.value.filter(i => i.nextAction && !i.nextActionDone).sort((a, b) => (a.nextActionDate || '9999').localeCompare(b.nextActionDate || '9999')))
const audits = computed<CrmAudit[]>(() => data.value?.audits || [])
const stageHistory = computed<CrmStageChange[]>(() => data.value?.stageHistory || [])
const stageDurations = computed<CrmStageDurations>(() => data.value?.stageDurations || {})
const inStageMs = computed(() => { const at = dealership.value?.stageChangedAt || stageHistory.value.at(-1)?.changedAt; return at ? Date.now() - new Date(at).getTime() : null })
const latestAudit = computed(() => [...audits.value].sort((a, b) => b.auditedAt.localeCompare(a.auditedAt))[0] || null)
const showAudit = ref(false)
const showScanner = ref(false)
// Re-open the crawl behind the latest automated audit to review / train it.
const showReview = ref(false)
const latestScanId = computed(() => { const a: any = latestAudit.value; return a?.source === 'automated' && a?.collector?.runId ? String(a.collector.runId) : null })
function openLatestAudit() { if (latestScanId.value) showReview.value = true; else tab.value = 'audits' }

const TABS = ['overview', 'history', 'emails', 'pipeline', 'contacts', 'audits']
// `?tab=activity` was the old name of the History tab.
const initialTab = route.query.tab === 'activity' ? 'history' : String(route.query.tab)
const tab = ref<string>(TABS.includes(initialTab) ? initialTab : 'overview')
// Keep the active tab in the URL so links / refreshes land on the same section.
// The global clear-header middleware runs on query changes too, so re-apply the header after each switch.
watch(tab, async (v) => {
  await router.replace({ query: { ...route.query, tab: v === 'overview' ? undefined : v } })
  applyHeader()
})

// On a phone the tabs are wider than the screen: keep the open one in sight.
const showTab = () => nextTick(() => document.getElementById(`dealer-tab-${tab.value}`)?.scrollIntoView({ block: 'nearest', inline: 'center' }))
onMounted(showTab)
watch(tab, showTab)

function applyHeader() {
  if (dealership.value) setHeader({ title: dealership.value.name, icon: 'i-lucide-store' })
}
watchEffect(applyHeader)

// ─── Derived ───
const activeContacts = computed(() => contacts.value.filter(c => c.isActive))
const location = computed(() => dealership.value ? [dealership.value.address, [dealership.value.city, dealership.value.state].filter(Boolean).join(', '), dealership.value.zip].filter(Boolean).join(' · ') : '')
const mapsHref = computed(() => dealership.value ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([dealership.value.name, dealership.value.address, dealership.value.city, dealership.value.state, dealership.value.zip].filter(Boolean).join(' '))}` : '#')
/** Rows of the "Basic information" box (stage is rendered separately as a picker). */
const basicInfo = computed(() => {
  const d = dealership.value
  if (!d) return []
  const rows: { label: string, value?: string, href?: string, copy?: boolean }[] = [
    { label: 'Dealership ID', value: d.dealershipId, copy: true },
    { label: 'Dealership name', value: d.name },
    { label: 'Dealer group / parent', value: d.dealerGroup },
    { label: 'Franchise / brands', value: d.brands?.join(', ') },
    { label: 'Website', value: d.website?.replace(/^https?:\/\//, '').replace(/\/$/, ''), href: d.website },
    { label: 'Main phone', value: d.phone, href: d.phone ? `tel:${d.phone}` : undefined },
    { label: 'Address', value: d.address, href: location.value ? mapsHref.value : undefined },
    { label: 'City', value: d.city },
    { label: 'State', value: d.state },
    { label: 'ZIP', value: d.zip },
    { label: 'Territory / market', value: d.territory },
    { label: 'Route / day', value: d.route },
    { label: 'Assigned salesperson', value: d.assignedUserName },
    { label: 'Lead source', value: d.leadSource + (d.leadSourceDetail ? ` — ${d.leadSourceDetail}` : '') },
    { label: 'Date added', value: format(new Date(d.createdAt), 'PPP') },
  ]
  return rows
})

// ─── Actions ───
const showEdit = ref(false)
const showContactForm = ref(false)
const editingContact = ref<CrmContact | null>(null)
const showHandover = ref(false)
const handoverTarget = ref<CrmContact | null>(null)
const busy = ref<string | null>(null)
// ─── Permanent delete (type the name to confirm) ───
const showDelete = ref(false)
const deleteConfirm = ref('')
const deleting = ref(false)
async function confirmDelete() {
  if (!dealership.value || deleteConfirm.value.trim() !== dealership.value.name.trim()) return
  deleting.value = true
  try {
    const name = dealership.value.name
    await deleteDealership(id)
    showDelete.value = false
    toast.success(`${name} deleted`)
    navigateTo('/crm/new/dealership')
  } catch (e: any) { toast.error(e?.data?.statusMessage || 'Could not delete') } finally { deleting.value = false }
}

function openAddContact() { editingContact.value = null; showContactForm.value = true }
function openEditContact(c: CrmContact) { editingContact.value = c; showContactForm.value = true }
function openHandover(c: CrmContact) { handoverTarget.value = c; showHandover.value = true }

async function run(key: string, fn: () => Promise<any>, ok: string) {
  busy.value = key
  try { await fn(); await refresh(); if (ok) toast.success(ok) } catch (e: any) { toast.error(e?.data?.statusMessage || e?.message || 'Action failed') } finally { busy.value = null }
}
const verifyContact = (c: CrmContact) => run(`verify-${c.id}`, () => updateContact(id, c.id, { verified: true }), `${c.fullName} verified`)
const setPrimary = (c: CrmContact) => run(`primary-${c.id}`, () => updateContact(id, c.id, { isPrimary: true }), `${c.fullName} is now the primary contact`)
const reactivate = (c: CrmContact) => run(`react-${c.id}`, () => updateContact(id, c.id, { isActive: true }), `${c.fullName} reactivated`)
const showConvert = ref(false)
function setStage(s: string) {
  if (dealership.value?.stage === s) return
  // Winning the account is a hand-off, not a label change — confirm what gets created.
  if (s === WON_STAGE && !dealership.value?.dealerId) { showConvert.value = true; return }
  // Parking a dealership needs a date to come back to it, so it never silently disappears.
  if (s === NURTURE_STAGE || s === 'Lost') { openPark(s); return }
  run('stage', () => updateDealership(id, { stage: s }), `Stage → ${s}`)
}

// ─── Park (Nurture / Lost) ───
const showPark = ref(false)
const park = ref({ stage: NURTURE_STAGE, revisitDate: '', note: '' })
const lost = ref({ lostReason: '', lostNotes: '', lostCompetitor: '' })
const lostError = ref('')
const PARK_QUICK = [{ l: '1 month', d: 30 }, { l: '3 months', d: 90 }, { l: '6 months', d: 182 }, { l: '1 year', d: 365 }]
function openPark(stage: string) {
  const d = dealership.value
  park.value = { stage, revisitDate: d?.revisitDate || (stage === NURTURE_STAGE ? localDay(new Date(Date.now() + 90 * 86_400_000)) : ''), note: '' }
  lost.value = { lostReason: d?.lostReason || '', lostNotes: d?.lostNotes || '', lostCompetitor: d?.lostCompetitor || '' }
  lostError.value = ''
  showPark.value = true
}
async function savePark() {
  if (park.value.stage === NURTURE_STAGE && !park.value.revisitDate) return toast.error('Pick a revisit date')
  if (park.value.stage === 'Lost') {
    if (!lost.value.lostReason) { lostError.value = 'Pick a reason — it drives the lost-deal report'; return }
    if (lost.value.lostReason === 'Other' && !lost.value.lostNotes.trim()) { lostError.value = 'Add a note explaining “Other”'; return }
  }
  showPark.value = false
  await run('stage', () => updateDealership(id, { stage: park.value.stage, revisitDate: park.value.revisitDate || null, parkedNote: park.value.note, ...(park.value.stage === 'Lost' ? lost.value : {}) } as any),
    park.value.stage === NURTURE_STAGE ? `Nurture — revisit ${park.value.revisitDate}` : 'Marked Lost')
}

// ─── Coverage: does this dealership have a next step? ───
const datedNextAction = computed(() => openNextActions.value.find(n => n.nextActionDate) || null)
const coverage = computed<'ok' | 'none' | 'undated' | 'queued' | 'parked' | 'closed'>(() => {
  const d = dealership.value
  if (!d || d.dealerId || d.stage === WON_STAGE) return 'closed'
  if (d.stage === NURTURE_STAGE || d.stage === 'Lost') return 'parked'
  if (datedNextAction.value) return 'ok'
  if (QUEUE_STAGES.includes(d.stage)) return 'queued'
  if (!OPEN_STAGES.includes(d.stage)) return 'closed'
  return openNextActions.value.length ? 'undated' : 'none'
})
// Links from other CRM pages: ?log=follow_up plans the next step, ?log=<activity> writes one down,
// ?add=contact opens the contact form, ?won=1 confirms the won deal, ?check=1 checks their website, ?write=1 starts an email.
onMounted(() => {
  const { log: t, add, won, check, write } = route.query
  if (!t && !add && !won && !check && !write) return
  if (canEdit.value) {
    if (t === 'follow_up') plan()
    else if (t && INTERACTION_TYPE_MAP[String(t)]) { tab.value = 'overview'; start.value = { type: String(t) } }
    if (add === 'contact' && !isConverted.value) openAddContact()
    if (won && !isConverted.value) showConvert.value = true
    if (check && !dealership.value?.archivedAt) showScanner.value = true
    if (write && !dealership.value?.archivedAt) openCompose()
  }
  router.replace({ query: { ...route.query, log: undefined, add: undefined, won: undefined, check: undefined, write: undefined } }).then(applyHeader)
})

// ─── Write it down, plan the next step ───
const start = ref<QuickLogStart | null>(null)
const logBox = ref<HTMLElement | null>(null)
function plan() { tab.value = 'overview'; start.value = { type: 'note', plan: true }; nextTick(() => logBox.value?.scrollIntoView({ block: 'nearest' })) }
function writeDown() { tab.value = 'overview'; start.value = { type: 'note', pickType: true }; nextTick(() => logBox.value?.scrollIntoView({ block: 'nearest' })) }
async function onLogged(r: QuickLogSaved) {
  const revisitDate = dealership.value?.revisitDate
  start.value = null
  savedToast('Saved', r.interaction.nextAction ? `Next: ${r.interaction.nextAction}, ${crmDay(r.interaction.nextActionDate)}` : undefined,
    () => undo(id, { interactionId: r.interaction.id, closed: r.closed, stageBefore: r.stageMoved ? r.stageBefore : null, revisitDate }), refresh)
  await refresh()
  if (r.won) showConvert.value = true
}
async function stepDone(i: CrmInteraction) {
  busy.value = `step-${i.id}`
  try {
    await updateInteraction(id, i.id, { nextActionDone: true })
    savedToast(`Done: ${i.nextAction}`, undefined, () => updateInteraction(id, i.id, { nextActionDone: false }), refresh)
    await refresh()
  }
  catch (e: any) { toast.error(e?.data?.statusMessage || 'Could not save. Try again.') }
  finally { busy.value = null }
}
async function stepMove(i: CrmInteraction, v: { date: string, time: string | null }) {
  busy.value = `step-${i.id}`
  const before = { nextActionDate: i.nextActionDate, nextActionTime: i.nextActionTime || null }
  try {
    await updateInteraction(id, i.id, { nextActionDate: v.date, nextActionTime: v.time })
    savedToast(`Moved to ${crmDay(v.date)}${v.time ? ` at ${crmClock(v.time)}` : ''}`, i.nextAction, () => updateInteraction(id, i.id, before), refresh)
    await refresh()
  }
  catch (e: any) { toast.error(e?.data?.statusMessage || 'Could not move it. Try again.') }
  finally { busy.value = null }
}
const allSteps = ref(false)
const stepWhen = (i: CrmInteraction) => !i.nextActionDate ? 'no date' : `${crmDay(i.nextActionDate)}${i.nextActionTime ? ` at ${crmClock(i.nextActionTime)}` : ''}`

// ─── The story so far ───
const story = computed(() => [...liveInteractions.value].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)).slice(0, 12).map((i) => {
  const inbound = CRM_INBOUND.includes(i.type), audit = i.source === 'audit'
  const text = audit ? i.notes.replace(/^Inventory audit: /, '').split('\n')[0]! : crmWordsOf(i)
  return {
    id: i.id, inbound, at: i.occurredAt, text: inbound && text ? `“${text}”` : text,
    icon: audit ? Camera : INTERACTION_ICONS[INTERACTION_TYPE_MAP[i.type]?.icon || 'StickyNote'],
    title: audit ? 'Photo check' : crmSentence(i.type, { me: i.user?.id === myId.value, user: i.user?.name, contact: i.contactName }),
    outcome: i.outcome && i.outcome !== text && !audit && !['Sent', 'Delivered', 'Needs review'].includes(i.outcome) ? i.outcome : '',
  }
}))
const storyWhen = (iso: string) => { const d = new Date(iso); return format(d, d.getFullYear() === new Date().getFullYear() ? 'MMM d, h:mm a' : 'MMM d, yyyy') }

const mainContact = computed(() => activeContacts.value.find(c => c.isPrimary) || activeContacts.value[0] || null)
const others = computed(() => activeContacts.value.filter(c => c.id !== mainContact.value?.id))
const phoneOf = (c: CrmContact) => c.mobile || c.phone
const reach = computed(() => {
  const c = mainContact.value
  return !c ? '' : [c.preferredContactMethod ? `Best by ${c.preferredContactMethod.toLowerCase()}.` : '', c.lastVerifiedAt ? `Checked ${format(new Date(c.lastVerifiedAt), 'MMM d')}.` : 'Details not checked yet.'].filter(Boolean).join(' ')
})
const whereLine = computed(() => {
  const d = dealership.value
  if (!d) return ''
  const by = !d.assignedUserId ? 'Nobody looks after it yet' : d.assignedUserId === myId.value ? 'Looked after by you' : `Looked after by ${d.assignedUserName}`
  return [[d.city, d.state].filter(Boolean).join(', '), d.route, by].filter(Boolean).map(x => `${x}.`).join(' ')
})
const showDetails = ref(false)
const isConverted = computed(() => !!dealership.value?.dealerId)
const dealerHref = computed(() => isConverted.value ? `/dealers/${dealership.value!.dealerId}/details` : '')
const toggleArchive = () => run('archive', () => updateDealership(id, { archived: !dealership.value?.archivedAt }), dealership.value?.archivedAt ? 'Dealership restored' : 'Dealership archived')
// ─── Relationship history ───
const showLog = ref(false)
const editingInteraction = ref<CrmInteraction | null>(null)
function openEditInteraction(i: CrmInteraction) { editingInteraction.value = i; showLog.value = true }
async function copyId() { try { await navigator.clipboard.writeText(dealership.value!.dealershipId); toast.success('ID copied') } catch {} }

const tabs = computed(() => [
  { key: 'overview', label: 'Overview', count: null },
  { key: 'history', label: 'History', count: liveInteractions.value.length },
  { key: 'emails', label: 'Emails', count: emails.value.filter(e => e.direction === 'outbound').length, fresh: repliesToReview.value },
  { key: 'pipeline', label: 'Pipeline', count: null },
  { key: 'contacts', label: 'Contacts', count: activeContacts.value.length },
  { key: 'audits', label: 'Audits', count: audits.value.length },
] as { key: string, label: string, count: number | null, fresh?: number }[])
function onTabKey(e: KeyboardEvent) {
  const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
  if (!by) return
  e.preventDefault()
  const i = tabs.value.findIndex(t => t.key === tab.value)
  tab.value = tabs.value[(i + by + tabs.value.length) % tabs.value.length]!.key
  nextTick(() => document.getElementById(`dealer-tab-${tab.value}`)?.focus())
}
</script>

<template>
  <div class="c-page">
    <div v-if="pending && !dealership" class="c-card r-note"><p class="c-mid flex items-center gap-2"><Loader2 class="size-5 animate-spin" />Getting the dealer</p></div>

    <!-- A failed request is not "not found" -->
    <div v-else-if="error && !notFound" class="c-card r-note" role="alert">
      <h1 class="c-h2">This dealer could not be loaded</h1><p class="c-mid">The record is safe. Only the page did not get its data.</p>
      <div class="flex flex-wrap justify-center gap-2"><button type="button" class="c-btn is-pri" @click="refresh()">Try again</button><NuxtLink to="/crm/new/dealership" class="c-btn is-line"><ArrowLeft class="size-[18px]" />All dealers</NuxtLink></div>
    </div>
    <div v-else-if="error || !dealership" class="c-card r-note">
      <h1 class="c-h2">Dealer not found</h1><p class="c-mid">It may have been removed, or the link is not right.</p>
      <NuxtLink to="/crm/new/dealership" class="c-btn is-line"><ArrowLeft class="size-[18px]" />All dealers</NuxtLink>
    </div>

    <template v-else>
      <NuxtLink to="/crm/new/dealership" class="c-link self-start mb-2"><ArrowLeft class="size-4" />Dealers</NuxtLink>
      <header class="c-head">
        <div><h1 class="c-h1">{{ dealership.name }}</h1><p class="c-mid">{{ whereLine }}</p></div>
        <div v-if="canEdit || canDelete" class="c-head-actions">
          <DropdownMenu>
            <DropdownMenuTrigger as-child><button type="button" class="c-btn is-line"><Ellipsis class="size-[18px]" />More</button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" class="c-pop c-menu">
              <template v-if="canEdit">
                <DropdownMenuItem @click="showEdit = true"><Pencil class="size-[18px]" />Edit details</DropdownMenuItem>
                <DropdownMenuItem v-if="!isConverted" @click="openAddContact"><UserPlus class="size-[18px]" />Add a contact</DropdownMenuItem>
                <DropdownMenuItem v-if="!dealership.archivedAt" @click="openCompose()"><Mail class="size-[18px]" />Write an email</DropdownMenuItem>
                <DropdownMenuItem v-if="!dealership.archivedAt" @click="showScanner = true"><ScanSearch class="size-[18px]" />Check photos on their website</DropdownMenuItem>
                <DropdownMenuItem @click="showAudit = true"><ClipboardCheck class="size-[18px]" />Record an audit by hand</DropdownMenuItem>
                <template v-if="!isConverted && !dealership.archivedAt">
                  <DropdownMenuSeparator />
                  <DropdownMenuItem @click="showConvert = true"><Trophy class="size-[18px]" />Mark as won</DropdownMenuItem>
                  <DropdownMenuItem @click="openPark(NURTURE_STAGE)"><Moon class="size-[18px]" />Look at it again later</DropdownMenuItem>
                  <DropdownMenuItem @click="openPark('Lost')"><XCircle class="size-[18px]" />Mark as lost</DropdownMenuItem>
                </template>
              </template>
              <template v-if="canDelete">
                <DropdownMenuSeparator />
                <DropdownMenuItem :disabled="busy === 'archive'" @click="toggleArchive"><component :is="dealership.archivedAt ? ArchiveRestore : Archive" class="size-[18px]" />{{ dealership.archivedAt ? 'Bring back from the archive' : 'Archive' }}</DropdownMenuItem>
                <DropdownMenuItem class="is-danger" @click="deleteConfirm = ''; showDelete = true"><Trash2 class="size-[18px]" />Delete for good</DropdownMenuItem>
              </template>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <!-- How far along: press it to change the stage -->
      <div class="mb-5">
        <DropdownMenu v-if="canEdit">
          <DropdownMenuTrigger as-child>
            <button type="button" class="r-steps" :aria-label="`Stage: ${dealership.stage}. Change it`"><CrmStepStrip :stage="dealership.stage" big /><span v-if="crmStepIndex(dealership.stage) < 0" class="c-link">Change<ChevronDown class="size-4" /></span></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" class="c-pop c-menu max-h-[60vh] overflow-y-auto">
            <DropdownMenuLabel>Move to<template v-if="inStageMs !== null">. {{ formatDuration(inStageMs) }} at {{ dealership.stage }}</template></DropdownMenuLabel>
            <template v-for="s in DEALERSHIP_STAGES" :key="s">
              <DropdownMenuSeparator v-if="s === WON_STAGE" />
              <DropdownMenuItem :disabled="busy === 'stage' || (isConverted && s !== WON_STAGE)" @click="setStage(s)">{{ s }}<Check v-if="s === dealership.stage" class="ml-auto size-4" /></DropdownMenuItem>
            </template>
          </DropdownMenuContent>
        </DropdownMenu>
        <CrmStepStrip v-else :stage="dealership.stage" big />
      </div>

      <div class="c-tabs" role="tablist" aria-label="About this dealer" @keydown="onTabKey">
        <button v-for="t in tabs" :id="`dealer-tab-${t.key}`" :key="t.key" type="button" role="tab" class="c-tab" :aria-selected="tab === t.key" :tabindex="tab === t.key ? 0 : -1" @click="tab = t.key">{{ t.label }}<i v-if="t.count"> {{ t.count }}</i><span v-if="t.fresh" class="c-warn">, {{ t.fresh }} new</span></button>
      </div>

      <div v-if="dealership.archivedAt" class="r-bar is-grey"><Archive class="size-5" /><span class="flex-1">Archived {{ formatDistanceToNow(new Date(dealership.archivedAt), { addSuffix: true }) }}. Hidden from the list, with everything kept.</span><button v-if="canDelete" type="button" class="c-btn is-line" @click="toggleArchive">Bring back</button></div>
      <div v-if="coverage === 'parked'" class="r-bar is-grey">
        <Moon class="size-5" />
        <span class="flex-1"><b>{{ dealership.stage === 'Lost' ? 'Lost' : 'For later' }}</b><template v-if="dealership.lostReason">: {{ dealership.lostReason }}<template v-if="dealership.lostCompetitor"> ({{ dealership.lostCompetitor }})</template></template>. <template v-if="dealership.lostNotes">“{{ dealership.lostNotes }}” </template><template v-if="dealership.revisitDate">Look again {{ crmDay(dealership.revisitDate) }}.</template><template v-else-if="dealership.stage === 'Lost'">No date to try again.</template><span v-if="dealership.stage === 'Lost' && !dealership.lostReason" class="c-warn"> No reason written down.</span></span>
        <button v-if="canEdit" type="button" class="c-btn is-line" @click="openPark(dealership.stage)">Change</button>
      </div>
      <div v-if="isConverted" class="r-won">
        <div class="r-bar is-green !mb-0"><Trophy class="size-5" /><span class="flex-1"><b>Won.</b> This dealer is a customer now<template v-if="dealership.convertedAt">, since {{ format(new Date(dealership.convertedAt), 'MMMM d, yyyy') }}</template>. This page keeps the sales story.</span><NuxtLink :to="dealerHref" class="c-btn is-pri">Open customer<ArrowRight class="size-[18px]" /></NuxtLink></div>
        <CrmWonDealCard :key="dealership.convertedAt || 'won'" :dealership-id="id" :lead-source="dealership.leadSource" :can-edit="canEdit" />
      </div>

      <div class="flex-1 flex flex-col">
        <!-- ═══ OVERVIEW ═══ -->
        <div v-if="tab === 'overview'" class="r-grid">
          <div class="r-side">
            <section class="c-card c-pad r-person" aria-label="Who to ask for">
              <template v-if="mainContact">
                <h2 class="c-h2">{{ mainContact.fullName }}</h2><p class="c-mid">{{ mainContact.jobTitle || mainContact.role }}</p>
                <div class="my-3.5 grid gap-2">
                  <a v-if="phoneOf(mainContact)" :href="`tel:${phoneOf(mainContact)}`" class="c-btn is-pri is-wide"><Phone class="size-[18px]" /><span>{{ phoneOf(mainContact) }}</span></a>
                  <button v-if="mainContact.email && canEdit && !dealership.archivedAt" type="button" class="c-btn is-soft is-wide" :title="mainContact.email" @click="openCompose()"><Mail class="size-[18px] shrink-0" /><span>{{ mainContact.email }}</span></button>
                  <a v-else-if="mainContact.email" :href="`mailto:${mainContact.email}`" class="c-btn is-soft is-wide"><Mail class="size-[18px] shrink-0" /><span>{{ mainContact.email }}</span></a>
                  <button v-if="canEdit && !isConverted && (!phoneOf(mainContact) || !mainContact.email)" type="button" class="c-link justify-self-start" @click="openEditContact(mainContact)">Add {{ !phoneOf(mainContact) ? 'a phone number' : 'an email address' }}</button>
                </div>
                <p class="c-mute">{{ reach }} <button v-if="canEdit && !isConverted && verificationState(mainContact.lastVerifiedAt) !== 'fresh'" type="button" class="c-link" :disabled="busy === `verify-${mainContact.id}`" @click="verifyContact(mainContact)">Still right</button></p>
                <ul v-if="others.length" class="r-others"><li v-for="c in others.slice(0, 3)" :key="c.id"><span class="min-w-0"><b>{{ c.fullName }}</b><span class="c-mute block">{{ c.jobTitle || c.role }}</span></span><a v-if="phoneOf(c)" :href="`tel:${phoneOf(c)}`" class="c-link" :aria-label="`Call ${c.fullName}`"><Phone class="size-[18px]" /></a></li></ul>
                <button v-if="others.length > 3" type="button" class="c-link mt-2" @click="tab = 'contacts'">See all {{ activeContacts.length }} people</button>
              </template>
              <template v-else>
                <h2 class="c-h2">Who to ask for</h2><p class="c-mid mt-1">Nobody yet. Add the owner or the general manager.</p>
                <button v-if="canEdit && !isConverted" type="button" class="c-btn is-pri is-wide mt-3.5" @click="openAddContact"><UserPlus class="size-[18px]" />Add a contact</button>
                <a v-if="dealership.phone" :href="`tel:${dealership.phone}`" class="c-btn is-soft is-wide mt-2"><Phone class="size-[18px]" /><span>{{ dealership.phone }}</span></a>
              </template>
            </section>

            <section class="c-card c-pad r-photos">
              <h3 class="c-h3">{{ latestAudit && !latestAudit.usedTotal && latestAudit.totalVehicles ? 'Cars with no photo' : 'Used cars with no photo' }}</h3>
              <template v-if="latestAudit">
                <CrmPhotoGrid :audit="latestAudit">, checked {{ format(new Date(latestAudit.auditedAt), 'MMM d') }}</CrmPhotoGrid>
                <button type="button" class="c-link mt-3" @click="openLatestAudit">See the audit<ChevronRight class="size-4" /></button>
              </template>
              <template v-else><p class="c-mid mt-1">Not checked yet.</p><button v-if="canEdit && !dealership.archivedAt" type="button" class="c-btn is-soft is-wide mt-3" @click="dealership.website ? showScanner = true : showAudit = true"><Camera class="size-[18px]" />{{ dealership.website ? 'Check their website' : 'Record an audit' }}</button></template>
            </section>

            <section class="c-card c-pad r-facts">
              <div class="flex items-center justify-between"><h3 class="c-h3">Dealer details</h3><button v-if="canEdit" type="button" class="c-link" @click="showEdit = true">Edit</button></div>
              <div class="mt-2 grid gap-1.5">
                <a v-if="dealership.phone" :href="`tel:${dealership.phone}`" class="r-fact"><Phone class="size-[18px]" />{{ dealership.phone }}</a>
                <a v-if="dealership.website" :href="dealership.website" target="_blank" rel="noopener" class="r-fact"><Globe class="size-[18px]" />{{ dealership.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') }}</a>
                <a v-if="location" :href="mapsHref" target="_blank" rel="noopener" class="r-fact"><MapPin class="size-[18px]" />{{ [dealership.address, dealership.city, dealership.state].filter(Boolean).join(', ') }} {{ dealership.zip }}</a>
              </div>
              <dl v-if="showDetails" class="r-dl"><div v-for="f in basicInfo.filter(f => !['Website', 'Main phone', 'Address'].includes(f.label))" :key="f.label"><dt>{{ f.label }}</dt><dd><button v-if="f.copy" type="button" class="inline-flex items-center gap-1.5" title="Copy" @click="copyId">{{ f.value }}<Copy class="size-3.5" /></button><template v-else>{{ f.value || 'Not set' }}</template></dd></div></dl>
              <button type="button" class="c-link mt-2" :aria-expanded="showDetails" @click="showDetails = !showDetails">{{ showDetails ? 'Show less' : 'Show everything' }}</button>
              <div v-if="dealership.notes" class="mt-3 border-t pt-3" style="border-color: var(--c-line)"><p class="c-label">Notes about this dealer</p><p class="whitespace-pre-wrap" style="overflow-wrap: anywhere">{{ dealership.notes }}</p></div>
            </section>
          </div>

          <section class="c-card r-main" aria-label="What is next, and the story so far">
            <template v-if="!dealership.archivedAt">
              <div v-for="n in openNextActions.slice(0, allSteps ? 50 : 1)" :key="n.id" class="r-bar" :class="n.nextActionDate && crmLate(n.nextActionDate) && 'is-late'">
                <component :is="INTERACTION_ICONS[CRM_TASK_ICON[n.nextActionType || ''] || 'RefreshCw']" class="size-5" />
                <span class="min-w-0 flex-1"><b>Next: {{ n.nextAction }}</b><span class="block c-mid">{{ n.nextActionDate && crmLate(n.nextActionDate) ? `${crmLate(n.nextActionDate)}, planned for ${stepWhen(n)}` : stepWhen(n).replace(/^./, c => c.toUpperCase()) }}<template v-if="n.user?.id && n.user.id !== myId">, by {{ n.user.name }}</template></span></span>
                <div v-if="canEdit" class="r-bar-acts">
                  <CrmMoveStep :date="n.nextActionDate" :time="n.nextActionTime" align="end" :busy="busy === `step-${n.id}`" @move="stepMove(n, $event)"><button type="button" class="c-btn is-line"><CalendarClock class="size-[18px]" />Move</button></CrmMoveStep>
                  <button type="button" class="c-btn is-line" :disabled="busy === `step-${n.id}`" @click="stepDone(n)"><Check class="size-[18px]" />Done</button>
                </div>
              </div>
              <button v-if="openNextActions.length > 1" type="button" class="c-link mb-4" :aria-expanded="allSteps" @click="allSteps = !allSteps"><ListChecks class="size-[18px]" />{{ allSteps ? 'Show only the first step' : `${openNextActions.length - 1} more planned` }}</button>
              <div v-if="(coverage === 'none' || coverage === 'undated' || (coverage === 'queued' && !openNextActions.length)) && !start?.plan" class="r-bar" :class="coverage !== 'queued' && 'is-late'">
                <Target class="size-5" /><span class="min-w-0 flex-1"><b>{{ coverage === 'undated' ? 'No day picked for the next step' : 'No next step' }}</b><span class="block c-mid">{{ coverage === 'undated' ? 'It will not show on Today until it has a day.' : 'Plan one so this dealer is not forgotten.' }}</span></span>
                <div v-if="canEdit" class="r-bar-acts"><button type="button" class="c-btn is-line" @click="plan">Plan it</button></div>
              </div>
            </template>

            <div v-if="canEdit" ref="logBox" class="r-log" :class="start && 'is-open'">
              <CrmQuickLog :key="start ? `${start.type}-${!!start.plan}` : 'line'" :compose="!start" :start="start" :dealership="dealership" :contacts="contacts" :open-actions="openNextActions" @saved="onLogged" @cancel="start = null" />
            </div>

            <div class="mb-3.5 flex items-baseline justify-between gap-3"><h3 class="c-h3">The story so far</h3><button v-if="liveInteractions.length" type="button" class="c-link" @click="tab = 'history'">{{ liveInteractions.length > story.length ? `See all ${liveInteractions.length}` : 'Full history' }}</button></div>
            <ol v-if="story.length" class="r-story">
              <li v-for="e in story" :key="e.id"><span class="r-dot" :class="e.inbound && 'is-in'"><component :is="e.icon" class="size-4" /></span><div class="min-w-0"><p class="r-line"><b>{{ e.title }}</b><time class="c-mute" :datetime="e.at">{{ storyWhen(e.at) }}</time></p><p v-if="e.text || e.outcome" class="c-mid r-text">{{ [e.outcome, e.text].filter(Boolean).join('. ') }}</p></div></li>
            </ol>
            <p v-else class="c-mid">Nothing has happened yet. The first call, visit or email starts the story.</p>
          </section>
        </div>

        <CrmNewDealerPipeline v-else-if="tab === 'pipeline'" :dealership="dealership" :history="stageHistory" :durations="stageDurations" />
        <CrmNewDealerPeople v-else-if="tab === 'contacts'" :dealership="dealership" :contacts="contacts" :interactions="interactions" :can-edit="canEdit" :busy="busy" @add="openAddContact" @edit="openEditContact" @handover="openHandover" @verify="verifyContact" @primary="setPrimary" @reactivate="reactivate" @write="openCompose(undefined, $event.id)" />
        <CrmNewDealerAudits v-else-if="tab === 'audits'" :dealership="dealership" :audits="audits" :can-edit="canEdit" :can-email="canEdit && !dealership.archivedAt" :can-delete="canDelete" :can-review="!!latestScanId" @record="showAudit = true" @scan="showScanner = true" @review="showReview = true" @email="openAuditEmail" @changed="refresh()" />
        <CrmNewDealerEmails v-else-if="tab === 'emails'" :emails="emails" :can-edit="canEdit && !dealership.archivedAt" :archived="!!dealership.archivedAt" :has-audit="audits.length > 0" @compose="openCompose" @audit="openAuditEmail" @changed="refresh()" />
        <CrmNewDealerHistory v-else-if="tab === 'history'" :dealership="dealership" :interactions="interactions" :activity="activity" :contacts="contacts" :can-edit="canEdit" :my-id="myId" @log="writeDown" @edit="openEditInteraction" @changed="refresh()" />
      </div>
    </template>

    <CrmDealershipForm v-model:open="showEdit" :dealership="dealership" @saved="refresh()" />
    <CrmContactForm v-model:open="showContactForm" :dealership-id="id" :contact="editingContact" @saved="refresh()" />
    <CrmHandoverDialog v-model:open="showHandover" :dealership-id="id" :contact="handoverTarget" @done="refresh()" />
    <Dialog v-model:open="showDelete">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2 text-destructive"><Trash2 class="size-4" /> Delete {{ dealership?.name }}?</DialogTitle>
          <DialogDescription class="text-xs">This permanently removes the dealership with its contacts, activity, emails, audits, stage history and time entries. It can't be undone in the app (daily backups keep a copy). To just hide it, use Archive instead.</DialogDescription>
        </DialogHeader>
        <div class="space-y-1.5">
          <Label for="del-confirm" class="text-xs">Type <b>{{ dealership?.name }}</b> to confirm</Label>
          <Input id="del-confirm" v-model="deleteConfirm" autocomplete="off" @keydown.enter.prevent="confirmDelete" />
        </div>
        <DialogFooter>
          <Button variant="ghost" @click="showDelete = false">Cancel</Button>
          <Button variant="destructive" :disabled="deleting || deleteConfirm.trim() !== dealership?.name.trim()" @click="confirmDelete">Delete permanently</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <CrmConvertDialog v-model:open="showConvert" :dealership="dealership" :contacts="contacts" @converted="refresh()" />
    <CrmAuditForm v-model:open="showAudit" :dealership="dealership" :previous="latestAudit" @saved="refresh()" />
    <ClientOnly><CrmInventoryScanner v-if="dealership" v-model:open="showScanner" :dealership="{ id, name: dealership.name, website: dealership.website }" @saved="refresh()" @email="openAuditEmail" /></ClientOnly>
    <ClientOnly><CrmScannerReviewDialog v-if="dealership" v-model:open="showReview" :scan-id="latestScanId" :dealership-name="dealership.name" :audit-id="latestAudit ? String((latestAudit as any).id) : null" :audited-at="latestAudit?.auditedAt" @saved="refresh()" :can-email="canEdit && !dealership.archivedAt" @email="showReview = false; openAuditEmail()" /></ClientOnly>
    <Dialog v-model:open="showPark">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{{ park.stage === NURTURE_STAGE ? 'Move to Nurture' : 'Mark as Lost' }}</DialogTitle>
          <DialogDescription class="text-xs">{{ park.stage === NURTURE_STAGE ? 'Pick when to look at this dealership again — it will come back on the Today board that day.' : 'Pick the reason — every loss feeds the lost-deal report. Optionally set a date to try again.' }}</DialogDescription>
        </DialogHeader>
        <div class="space-y-2">
          <CrmLostReasonFields v-if="park.stage === 'Lost'" v-model="lost" :error="lostError" />
          <div class="space-y-1.5">
            <Label class="text-xs">Revisit date <span v-if="park.stage === NURTURE_STAGE" class="text-destructive">*</span><span v-else class="text-muted-foreground font-normal">(optional)</span></Label>
            <Input v-model="park.revisitDate" type="date" :min="localDay()" />
            <div class="flex flex-wrap gap-1.5"><button v-for="q in PARK_QUICK" :key="q.d" type="button" class="rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-muted" @click="park.revisitDate = localDay(new Date(Date.now() + q.d * 86_400_000))">{{ q.l }}</button></div>
          </div>
          <div class="space-y-1.5"><Label class="text-xs">Note <span class="text-muted-foreground font-normal">(optional)</span></Label><Input v-model="park.note" placeholder="e.g. Contract with current vendor ends in March" /></div>
        </div>
        <DialogFooter><Button variant="ghost" @click="showPark = false">Cancel</Button><Button @click="savePark">{{ park.stage === NURTURE_STAGE ? 'Move to Nurture' : 'Mark Lost' }}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
    <CrmNewEmailCompose v-model:open="showCompose" :dealership="dealership" :contacts="contacts" :emails="emails" :follow-up-of="composeFollowUp" :contact-id="composeTo" :audit-email="composeAudit" @sent="refresh()" @crawl="showScanner = true" />
    <CrmInteractionForm v-model:open="showLog" :dealership="dealership" :contacts="contacts" :interaction="editingInteraction" :open-next-actions="openNextActions.length" @saved="refresh()" @won="showConvert = true" />
  </div>
</template>

<style scoped>
.r-note { min-height: 320px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 24px; text-align: center; }
.r-steps { display: flex; align-items: center; gap: 16px; width: 100%; padding: 6px 0; border-radius: 10px; text-align: left; } .r-steps:hover :deep(.is-cur em) { text-decoration: underline; text-underline-offset: 3px; }
.r-bar { display: flex; align-items: center; gap: 12px; margin-bottom: 20px; padding: 14px 16px; border-radius: 12px; background: var(--c-tint); } .r-bar > svg { flex: none; color: var(--c-blueink); } .r-bar b { font-weight: 600; overflow-wrap: anywhere; } .r-bar .c-mid { font-size: 15px; line-height: 20px; }
.r-bar + .r-bar { margin-top: -10px; }
.r-bar.is-late { background: var(--c-atint); } .r-bar.is-late > svg, .r-bar.is-late .c-mid { color: var(--c-amber); }
.r-bar.is-grey { background: var(--c-off); } .r-bar.is-grey > svg { color: var(--c-mid); } .r-bar.is-green { background: var(--c-gtint); } .r-bar.is-green > svg { color: var(--c-green); }
.r-bar-acts { display: flex; gap: 8px; }
.r-won { margin-bottom: 20px; border: 1px solid var(--c-line); border-radius: 12px; background: var(--c-card); overflow: hidden; } .r-won .r-bar { border-radius: 0; }
.r-grid { display: grid; grid-template-columns: 320px minmax(0, 1fr); gap: 20px; align-items: start; }
.r-side { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.r-main { padding: 20px 24px 24px; min-width: 0; }
.r-others { list-style: none; margin: 14px 0 0; padding: 8px 0 0; border-top: 1px solid var(--c-line); } .r-others li { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 48px; } .r-others b { font-weight: 500; } .r-others a { min-width: 40px; min-height: 40px; justify-content: center; }
.r-fact { display: flex; gap: 10px; align-items: flex-start; min-height: 32px; padding: 4px 0; overflow-wrap: anywhere; } .r-fact svg { flex: none; margin-top: 3px; color: var(--c-mute); } .r-fact:hover { color: var(--c-blueink); }
.r-dl { margin: 8px 0 0; } .r-dl div { padding: 8px 0; border-top: 1px solid var(--c-line); } .r-dl dt { font-size: 14px; line-height: 20px; color: var(--c-mute); } .r-dl dd { margin: 0; overflow-wrap: anywhere; }
.r-log { margin-bottom: 24px; scroll-margin: 12px; } .r-log.is-open { border: 1px solid var(--c-line2); border-radius: 16px; padding: 20px; }
.r-story { list-style: none; margin: 0; padding: 0; } .r-story li { position: relative; display: grid; grid-template-columns: 32px minmax(0, 1fr); gap: 14px; padding-bottom: 18px; } .r-story li:not(:last-child)::before { content: ""; position: absolute; left: 15px; top: 34px; bottom: 2px; width: 2px; background: var(--c-line); }
.r-dot { width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; background: var(--c-off); color: var(--c-mid); } .r-dot.is-in { background: var(--c-gtint); color: var(--c-green); }
.r-line { display: flex; justify-content: space-between; gap: 4px 12px; } .r-line b { font-weight: 600; } .r-line time { flex: none; line-height: 24px; }
.r-text { white-space: pre-line; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; overflow: hidden; }
@media (width < 1200px) { .r-grid { grid-template-columns: 280px minmax(0, 1fr); } }
@media (width < 900px) {
  .r-grid { grid-template-columns: minmax(0, 1fr); gap: 16px; } .r-side { display: contents; }
  .r-person { order: 1; } .r-main { order: 2; padding: 16px; } .r-photos { order: 3; } .r-facts { order: 4; }
  .r-bar { flex-wrap: wrap; } .r-bar-acts { width: 100%; } .r-bar-acts > * { flex: 1; } .r-line { flex-direction: column; gap: 0; } .r-log.is-open { padding: 16px; }
}
</style>
