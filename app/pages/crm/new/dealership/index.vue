<script setup lang="ts">
import type { CrmDealership } from '~/composables/useCrmDealerships'
import { dueState, formatDuration, verificationState } from '~/composables/useCrmDealerships'
import type { Condition, DealershipFacts } from '~/composables/useCrmFilters'
import type { GridColumnDef } from '~/lib/gridLayout'
import type { DealershipView } from '~/lib/dealershipView'
import { VIEW_PARAMS, dealershipViewFromQuery, dealershipViewToQuery, normalizeDealershipView } from '~/lib/dealershipView'
import { matchAll } from '~/composables/useCrmFilters'
import { INTERACTION_TYPE_MAP } from '~/constants/crm'
import { INTERACTION_ICONS } from '~/constants/crm-icons'
import {
  Plus, Search as SearchIcon, ShieldAlert, Download, RefreshCw, X, UserCircle2, Check, ChevronDown, ChevronRight, Ellipsis, UserPlus, ListFilter, Columns3, ArrowDownUp,
  CheckSquare, Tag, UserCheck, Loader2, ExternalLink, Briefcase, Upload, Binoculars,
  ScanSearch, Radar, Layers, CheckCircle2, CircleDashed, Route, Grid3x3, Trash2, ArchiveRestore, ShieldCheck, AlertTriangle, CopyX,
} from 'lucide-vue-next'
import type { Ref } from 'vue'
import type { Batch as ScanBatch } from '~/composables/useBatchScan'
import { toast } from 'vue-sonner'
import { checkScanPage } from '~/lib/scanScope'
import { format, formatDistanceToNow } from 'date-fns'
import { NEXT_ACTION_TYPES, OPEN_STAGES, QUEUE_STAGES, CLOSED_STAGES, DEALERSHIP_STAGES, LEAD_SOURCES, LEAD_SOURCE_STYLE, STAGE_STYLE, STALLED_STAGE_DAYS, WON_STAGE } from '~/constants/crm'
import { CRM_STAGE_FILTERS, CRM_STEPS, crmStageMatches, crmStateName } from '~/constants/crm-steps'
import { crmClock, crmDay, crmLate } from '~/lib/crmWords'

definePageMeta({ layout: 'crm', crmScreen: true })

const { setHeader } = usePageHeader()
setHeader({ title: 'Dealers', icon: 'i-lucide-store' })
const { user: me } = useAuth()
const myId = computed(() => String((me.value as any)?.id || ''))

const { dealerships, isLoading, lastFetchedAt, loadError, fetchDealerships, updateDealership } = useCrmDealerships()
const { isActionAllowed } = usePermissions()
const canAdd = computed(() => isActionAllowed('crm_dealership', 'Add'))
const canEdit = computed(() => isActionAllowed('crm_dealership', 'Edit'))
const canDelete = computed(() => isActionAllowed('crm_dealership', 'Delete'))

const { pending } = await useAsyncData('crm-dealerships-bootstrap', async () => {
  // A failed load is kept in `loadError` (never shown as an empty book) and tried again in the browser below.
  if (dealerships.value.length === 0) await fetchDealerships().catch(() => {})
  return true
}, { lazy: false })
/** Load the list again (the "Try again" button, and automatically when the first load did not get through). */
async function retryLoad() { try { await fetchDealerships() } catch {} }
function reloadPage() { window.location.reload() }
onMounted(() => { if (!dealerships.value.length && (loadError.value || !lastFetchedAt.value)) retryLoad() })

// ─── Column model — one value per column ───
type ColKey = 'dealershipId' | 'name' | 'dealerGroup' | 'route' | 'brands' | 'stage' | 'inStage' | 'leadSource' | 'city' | 'state' | 'zip' | 'phone' | 'website' | 'scanPages'
  | 'territory' | 'lastTouch' | 'nextAction' | 'primaryContact' | 'primaryTitle' | 'primaryEmail' | 'contacts' | 'owner' | 'lastAudit' | 'missingPhotos' | 'inventory' | 'added' | 'updated' | 'notes' | 'primaryPhone'
/** `width` is the starting width; everyone can then drag, hide, reorder and freeze columns for themselves. */
const COLUMNS: GridColumnDef<ColKey>[] = [
  { key: 'name', label: 'Dealership', sortable: true, width: 240, minWidth: 140, required: true, pinned: true },
  { key: 'dealershipId', label: 'ID', sortable: true, width: 104, minWidth: 80, hidden: true },
  { key: 'dealerGroup', label: 'Dealer group', sortable: true, width: 170 },
  { key: 'route', label: 'Route', sortable: true, width: 96, minWidth: 76 },
  { key: 'brands', label: 'Brands', width: 170 },
  { key: 'stage', label: 'Stage', sortable: true, width: 190, minWidth: 96 },
  { key: 'inStage', label: 'In stage', sortable: true, width: 116, minWidth: 72, align: 'right' },
  { key: 'leadSource', label: 'Lead source', sortable: true, width: 150 },
  { key: 'city', label: 'City', sortable: true, width: 132 },
  { key: 'state', label: 'State', sortable: true, width: 80 },
  { key: 'zip', label: 'ZIP', sortable: true, width: 80 },
  { key: 'phone', label: 'Phone', width: 136, minWidth: 80 },
  { key: 'website', label: 'Website', width: 210 },
  { key: 'scanPages', label: 'Scan pages', sortable: true, width: 132, minWidth: 96, align: 'right' },
  { key: 'territory', label: 'Territory', sortable: true, width: 130 },
  { key: 'lastTouch', label: 'Last touch', sortable: true, width: 220 },
  { key: 'nextAction', label: 'Next action', sortable: true, width: 260 },
  { key: 'primaryContact', label: 'Primary contact', sortable: true, width: 200 },
  { key: 'primaryTitle', label: 'Contact title', width: 170 },
  { key: 'primaryEmail', label: 'Contact email', width: 220 },
  { key: 'primaryPhone', label: 'Contact phone', width: 150, minWidth: 80, hidden: true },
  { key: 'contacts', label: 'Contacts', sortable: true, width: 116, minWidth: 72, align: 'right' },
  { key: 'owner', label: 'Owner', sortable: true, width: 150 },
  { key: 'missingPhotos', label: 'Missing photos', sortable: true, width: 164, minWidth: 80, align: 'right' },
  { key: 'inventory', label: 'Inventory', sortable: true, width: 124, minWidth: 72, align: 'right' },
  { key: 'lastAudit', label: 'Last audit', sortable: true, width: 156 },
  { key: 'added', label: 'Added', sortable: true, width: 124 },
  { key: 'updated', label: 'Updated', sortable: true, width: 148 },
  { key: 'notes', label: 'Notes', width: 280, hidden: true },
]
// Each person arranges the table for themselves: drag a header to move it, drag its edge to resize,
// "Columns" to show / hide / freeze. Saved in the browser and in their account (see useGridLayout).
const scroller = ref<HTMLElement | null>(null)
const gridTable = ref<HTMLElement | null>(null)
const SELECT_COL_WIDTH = 36
const grid = useGridLayout<ColKey>('crm-dealerships', COLUMNS, {
  table: gridTable,
  scroller,
  leadWidth: SELECT_COL_WIDTH,
  onPinRefused: c => toast.info(`No room to freeze “${c.label}”`, { description: 'Frozen columns can take up to 60% of the table. Narrow or unfreeze one first.' }),
})
const shownColumns = grid.columns
const columnsOpen = ref(false)
// Quick edit draws this same table (same columns, same header, same layout). While it is open the layout works on
// its table and scroller, so resizing, moving, freezing and "fit to content" behave exactly as they do on the list.
let quickEditTable: HTMLElement | null = null
let quickEditScroller: HTMLElement | null = null
function bindQuickEditTable(el: HTMLElement | null) {
  if (el) { quickEditTable = el; gridTable.value = el }
  else { if (gridTable.value === quickEditTable) gridTable.value = null; quickEditTable = null }
}
function bindQuickEditScroller(el: HTMLElement | null) {
  if (el) { quickEditScroller = el; scroller.value = el }
  else { if (scroller.value === quickEditScroller) scroller.value = null; quickEditScroller = null }
}
/** Attributes every body cell of a column shares (frozen position, last-column edge). */
const cellBind = computed(() => {
  const out = {} as Record<ColKey, Record<string, unknown>>
  const offsets = grid.offsets.value
  for (const c of shownColumns.value) {
    const left = offsets[c.key]
    out[c.key] = {
      'data-col': c.key,
      'class': { 'is-pinned': c.pinned, 'is-pin-edge': c.pinEdge, 'is-last': c.last },
      'style': left === undefined ? undefined : { left: `${left}px` },
    }
  }
  return out
})
const density = ref<'comfortable' | 'compact'>('compact')
const rowPad = computed(() => density.value === 'compact' ? 'py-1' : 'py-3')

// ─── Filters & sort ───
const search = ref('')
const route = useRoute()
const stage = ref('all')
const leadSource = ref('all')
const state = ref('all')
const assignee = ref('all')
// More filters (all live in the single "Filters" button in the header)
const brand = ref('all')
const group = ref('all')
const city = ref('all')
const territory = ref('all')
const routeF = ref('all')
const nextActionF = ref<'all' | 'overdue' | 'today' | 'upcoming' | 'none'>('all')
const lastTouchF = ref<'all' | '7' | '30' | 'older30' | 'never'>('all')
const auditF = ref<'all' | 'audited' | 'not' | 'gt10' | 'gt20'>('all')
const contactsF = ref<'all' | 'yes' | 'no'>('all')
const addedF = ref<'all' | '7' | '30' | '90'>('all')
const filtersOpen = ref(false)
const quick = ref<'all' | 'won' | 'stalled' | 'followUps' | 'neverContacted' | 'noNextStep' | 'stale' | 'unassigned' | 'noContacts' | 'notAudited' | 'readyToEmail' | 'needsResearch'>('all')
// Advanced conditions (search & filtering) — evaluated against facts computed from each dealership's history.
const conditions = ref<Condition[]>([])

// ─── The filters live in the page address and are remembered for the signed-in person ───
// Every filter that is on shows in the address as it changes (/crm/new/dealership?stage=Replied&state=CT):
// reload, bookmark or send the link and the same list opens. Opening the list with no filters in the
// address — from the menu, tomorrow, on another computer — brings back the ones this person last had.
// A link that names filters (the Pipeline report's ?stage=…, ?view=stalled) always wins. See useListView.
const VIEW_RULES = { stages: CRM_STAGE_FILTERS }
function readView(): DealershipView {
  return {
    q: search.value, view: quick.value, stage: stage.value, source: leadSource.value, owner: assignee.value, state: state.value, city: city.value,
    territory: territory.value, route: routeF.value, brand: brand.value, group: group.value, next: nextActionF.value, touch: lastTouchF.value,
    audit: auditF.value, contacts: contactsF.value, added: addedF.value, conditions: conditions.value,
  }
}
function applyView(v: DealershipView) {
  search.value = v.q; quick.value = v.view as typeof quick.value; stage.value = v.stage; leadSource.value = v.source; assignee.value = v.owner
  state.value = v.state; city.value = v.city; territory.value = v.territory; routeF.value = v.route; brand.value = v.brand; group.value = v.group
  nextActionF.value = v.next as typeof nextActionF.value; lastTouchF.value = v.touch as typeof lastTouchF.value; auditF.value = v.audit as typeof auditF.value
  contactsF.value = v.contacts as typeof contactsF.value; addedF.value = v.added as typeof addedF.value
  conditions.value = v.conditions.map(c => ({ ...c }))
}
const listView = useListView<DealershipView>('crm-dealerships-new', {
  read: readView,
  apply: applyView,
  normalize: raw => normalizeDealershipView(raw, VIEW_RULES),
  toQuery: dealershipViewToQuery,
  fromQuery: query => dealershipViewFromQuery(query, VIEW_RULES),
  params: VIEW_PARAMS,
  // The search text is in the address (a reload keeps it) but a new visit starts with an empty search box.
  forget: v => ({ ...v, q: '' }),
})
await listView.start()
/** The search as it filters the list (a moment after typing stops). Made after the filters are in place, so the first paint is already filtered. */
const q = refDebounced(search, 200)
onMounted(() => {
  // History conditions used to be kept in this browser only: carry them over once.
  try {
    const old = localStorage.getItem('crm-dealership-conditions')
    if (!old) return
    localStorage.removeItem('crm-dealership-conditions')
    const list = normalizeDealershipView({ conditions: JSON.parse(old) }).conditions
    if (list.length && listView.source.value === 'plain' && !conditions.value.length) conditions.value = list
  }
  catch {}
})
const factsById = ref(new Map<string, DealershipFacts>())
const factsLoading = ref(false)
async function loadFacts() {
  factsLoading.value = true
  try { const r = await $fetch<{ facts: DealershipFacts[] }>('/api/crm/facts'); factsById.value = new Map(r.facts.map(f => [f.id, f])) } catch {} finally { factsLoading.value = false }
}
onMounted(loadFacts)
const sortKey = ref<ColKey>('updated')
const sortDir = ref<'asc' | 'desc'>('desc')
// The sort is remembered with the column layout (per person): it is still there after visiting
// another page, after a reload and on another computer. Until someone sorts, it is "Updated, newest first".
watch(grid.sort, (s) => { if (s) { sortKey.value = s.key; sortDir.value = s.dir } }, { immediate: true })
watch([sortKey, sortDir], ([key, dir]) => grid.setSort(key, dir))

const states = computed(() => [...new Set(dealerships.value.map(d => d.state).filter(Boolean))].sort())
const uniq = (xs: (string | undefined | null)[]) => [...new Set(xs.filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b))
const brandOptions = computed(() => uniq(dealerships.value.flatMap(d => d.brands || [])))
const groupOptions = computed(() => uniq(dealerships.value.map(d => d.dealerGroup)))
const cityOptions = computed(() => uniq(dealerships.value.filter(d => state.value === 'all' || d.state === state.value).map(d => d.city)))
const territoryOptions = computed(() => uniq(dealerships.value.map(d => d.territory)))
const routeOptions = computed(() => uniq(dealerships.value.map(d => d.route || '')).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })))
const daysSince = (iso?: string | null) => iso ? (Date.now() - new Date(iso).getTime()) / 86_400_000 : null
function matchesMore(d: CrmDealership) {
  if (brand.value !== 'all' && !(d.brands || []).includes(brand.value)) return false
  if (group.value !== 'all' && (group.value === '__none' ? !!d.dealerGroup : d.dealerGroup !== group.value)) return false
  if (city.value !== 'all' && d.city !== city.value) return false
  if (territory.value !== 'all' && d.territory !== territory.value) return false
  if (routeF.value !== 'all' && (d.route || '') !== (routeF.value === '__none' ? '' : routeF.value)) return false
  if (nextActionF.value !== 'all') {
    const na = d.interactionSummary?.nextAction
    const st = dueState(na?.date)
    if (nextActionF.value === 'none' && na?.date) return false
    if (nextActionF.value === 'overdue' && st !== 'overdue') return false
    if (nextActionF.value === 'today' && st !== 'today') return false
    if (nextActionF.value === 'upcoming' && (!na?.date || st === 'overdue' || st === 'today')) return false
  }
  if (lastTouchF.value !== 'all') {
    const age = daysSince(d.interactionSummary?.last?.occurredAt)
    if (lastTouchF.value === 'never' && age !== null) return false
    if (lastTouchF.value === '7' && (age === null || age > 7)) return false
    if (lastTouchF.value === '30' && (age === null || age > 30)) return false
    if (lastTouchF.value === 'older30' && (age === null || age <= 30)) return false
  }
  if (auditF.value !== 'all') {
    const a = d.auditSummary?.latest
    if (auditF.value === 'audited' && !a) return false
    if (auditF.value === 'not' && a) return false
    if (auditF.value === 'gt10' && !(a && (a.missingPhotoPct ?? 0) > 10)) return false
    if (auditF.value === 'gt20' && !(a && (a.missingPhotoPct ?? 0) > 20)) return false
  }
  if (contactsF.value === 'yes' && !d.contactSummary?.active) return false
  if (contactsF.value === 'no' && d.contactSummary?.active) return false
  if (addedF.value !== 'all') { const age = daysSince(d.createdAt); if (age === null || age > Number(addedF.value)) return false }
  return true
}
const OPT = {
  nextAction: [{ v: 'all', l: 'Any' }, { v: 'overdue', l: 'Overdue' }, { v: 'today', l: 'Due today' }, { v: 'upcoming', l: 'Upcoming' }, { v: 'none', l: 'None planned' }],
  lastTouch: [{ v: 'all', l: 'Any time' }, { v: '7', l: 'Last 7 days' }, { v: '30', l: 'Last 30 days' }, { v: 'older30', l: 'Over 30 days ago' }, { v: 'never', l: 'Never contacted' }],
  audit: [{ v: 'all', l: 'Any' }, { v: 'audited', l: 'Audited' }, { v: 'not', l: 'Not audited' }, { v: 'gt10', l: 'Over 10% missing photos' }, { v: 'gt20', l: 'Over 20% missing photos' }],
  contacts: [{ v: 'all', l: 'Any' }, { v: 'yes', l: 'Has contacts' }, { v: 'no', l: 'No contacts' }],
  added: [{ v: 'all', l: 'Any time' }, { v: '7', l: 'Last 7 days' }, { v: '30', l: 'Last 30 days' }, { v: '90', l: 'Last 90 days' }],
} as const
const lbl = (list: readonly { v: string, l: string }[], v: string) => list.find(x => x.v === v)?.l || v
/** One chip per active filter (shown under the toolbar), each removable. */
const activeChips = computed(() => {
  const c: { key: string, label: string, clear: () => void }[] = []
  if (stage.value !== 'all') c.push({ key: 'stage', label: `Step: ${stageWord.value}`, clear: () => { stage.value = 'all' } })
  if (leadSource.value !== 'all') c.push({ key: 'source', label: `Source: ${leadSource.value}`, clear: () => { leadSource.value = 'all' } })
  if (assignee.value !== 'all') c.push({ key: 'owner', label: `Owner: ${assignee.value === '__none' ? 'Unassigned' : assignees.value.find(u => u.id === assignee.value)?.name || '—'}`, clear: () => { assignee.value = 'all' } })
  if (state.value !== 'all') c.push({ key: 'state', label: `State: ${state.value}`, clear: () => { state.value = 'all'; city.value = 'all' } })
  if (city.value !== 'all') c.push({ key: 'city', label: `City: ${city.value}`, clear: () => { city.value = 'all' } })
  if (territory.value !== 'all') c.push({ key: 'territory', label: `Territory: ${territory.value}`, clear: () => { territory.value = 'all' } })
  if (routeF.value !== 'all') c.push({ key: 'route', label: `Route: ${routeF.value === '__none' ? 'No route' : routeF.value}`, clear: () => { routeF.value = 'all' } })
  if (brand.value !== 'all') c.push({ key: 'brand', label: `Brand: ${brand.value}`, clear: () => { brand.value = 'all' } })
  if (group.value !== 'all') c.push({ key: 'group', label: `Group: ${group.value === '__none' ? 'Independent' : group.value}`, clear: () => { group.value = 'all' } })
  if (nextActionF.value !== 'all') c.push({ key: 'na', label: `Next action: ${lbl(OPT.nextAction, nextActionF.value)}`, clear: () => { nextActionF.value = 'all' } })
  if (lastTouchF.value !== 'all') c.push({ key: 'lt', label: `Last touch: ${lbl(OPT.lastTouch, lastTouchF.value)}`, clear: () => { lastTouchF.value = 'all' } })
  if (auditF.value !== 'all') c.push({ key: 'audit', label: `Audit: ${lbl(OPT.audit, auditF.value)}`, clear: () => { auditF.value = 'all' } })
  if (contactsF.value !== 'all') c.push({ key: 'contacts', label: lbl(OPT.contacts, contactsF.value), clear: () => { contactsF.value = 'all' } })
  if (addedF.value !== 'all') c.push({ key: 'added', label: `Added: ${lbl(OPT.added, addedF.value)}`, clear: () => { addedF.value = 'all' } })
  return c
})
const assignees = computed(() => {
  const m = new Map<string, string>()
  for (const d of dealerships.value) if (d.assignedUserId) m.set(d.assignedUserId, d.assignedUserName || 'Unknown')
  return [...m.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
})

/** Milliseconds the dealership has been in its current stage. */
function stageAgeMs(d: CrmDealership) {
  const at = d.stageChangedAt || d.createdAt
  return at ? Date.now() - new Date(at).getTime() : 0
}
function isStalled(d: CrmDealership) {
  return !CLOSED_STAGES.includes(d.stage) && d.stage !== 'Nurture / Follow Up Later' && stageAgeMs(d) > STALLED_STAGE_DAYS * 86_400_000
}
/** Active (past the research/contact queues), not won/parked, and no dated next action. */
function hasNoNextStep(d: CrmDealership) {
  return !d.dealerId && OPEN_STAGES.includes(d.stage) && !QUEUE_STAGES.includes(d.stage) && !d.interactionSummary?.nextAction?.date
}
/** Has an open next action dated today or earlier. */
function isFollowUpDue(d: CrmDealership) {
  const s = dueState(d.interactionSummary?.nextAction?.date)
  return s === 'overdue' || s === 'today'
}
function needsVerification(d: CrmDealership) {
  const s = d.contactSummary
  if (!s || s.active === 0) return false
  return verificationState(s.oldestVerification) === 'stale' || !s.oldestVerification
}
type Quick = typeof quick.value
const inQuick = (d: CrmDealership, k: Quick): boolean => {
  switch (k) {
    case 'won': return d.stage === WON_STAGE
    case 'readyToEmail': return ['Researched', 'Ready to Contact'].includes(d.stage) && !d.archivedAt && !!d.contactSummary?.primary?.email
    case 'needsResearch': return d.stage === 'Research Needed' && !d.archivedAt
    case 'stalled': return isStalled(d)
    case 'followUps': return isFollowUpDue(d)
    case 'noNextStep': return hasNoNextStep(d)
    case 'neverContacted': return !d.interactionSummary?.count
    case 'stale': return needsVerification(d)
    case 'unassigned': return !d.assignedUserId
    case 'noContacts': return !d.contactSummary?.active
    case 'notAudited': return !d.auditSummary?.latest
    default: return true
  }
}
/** How many dealers each list holds, with the filters that are on. */
const quickCounts = computed(() => Object.fromEntries(QUICK.map(x => [x.key, matching.value.filter(d => inQuick(d, x.key)).length])) as Record<Quick, number>)
const QUICK: { key: Quick, label: string, more?: boolean }[] = [
  { key: 'all', label: 'All dealers' },
  { key: 'followUps', label: 'Due today' },
  { key: 'readyToEmail', label: 'Ready to email' },
  { key: 'needsResearch', label: 'Needs research' },
  { key: 'noNextStep', label: 'No next step' },
  { key: 'neverContacted', label: 'Never contacted', more: true },
  { key: 'noContacts', label: 'No contact person', more: true },
  { key: 'won', label: 'Won', more: true },
  { key: 'stalled', label: `At the same step for ${STALLED_STAGE_DAYS} days`, more: true },
  { key: 'stale', label: 'Contact details to check', more: true },
  { key: 'unassigned', label: 'Looked after by nobody', more: true },
  { key: 'notAudited', label: 'No photo check yet', more: true },
]

/** What a list holds, where its name alone does not say it. */
const QUICK_HINT: Partial<Record<Quick, string>> = {
  followUps: 'Dealers with a step planned for today, or late.',
  readyToEmail: 'Looked up, with an email address, and waiting for the first contact.',
  needsResearch: 'Find out who to ask for and check their photos first.',
  noNextStep: 'You are in touch with them, but nothing is planned.',
  notAudited: 'To check many at once, press Crawl dealers.',
}

const sortValue = (d: CrmDealership, k: ColKey): string | number => ({
  dealershipId: d.dealershipId, name: d.name, dealerGroup: d.dealerGroup, brands: (d.brands || []).join(', '), stage: DEALERSHIP_STAGES.indexOf(d.stage as any), inStage: stageAgeMs(d), lastTouch: d.interactionSummary?.last?.occurredAt || '', nextAction: d.interactionSummary?.nextAction?.date || (d.interactionSummary?.nextAction ? '9999-12-30' : '9999-12-31'),
  leadSource: d.leadSource, city: d.city, state: d.state, zip: d.zip, phone: d.phone, website: d.website, territory: d.territory, route: d.route || '', scanPages: scanPageCount(d),
  primaryContact: d.contactSummary?.primary?.fullName || '', primaryTitle: d.contactSummary?.primary?.jobTitle || '', primaryEmail: d.contactSummary?.primary?.email || '', primaryPhone: d.contactSummary?.primary?.phone || d.contactSummary?.primary?.mobile || '',
  contacts: d.contactSummary?.active || 0, owner: d.assignedUserName, added: d.createdAt, updated: d.updatedAt, notes: d.notes || '',
  lastAudit: d.auditSummary?.latest?.auditedAt || '', missingPhotos: d.auditSummary?.latest?.missingPhotoPct ?? -1, inventory: d.auditSummary?.latest?.totalVehicles ?? -1,
})[k] ?? ''

/** Every filter except the list chips. */
const matching = computed(() => {
  const needle = q.value.trim().toLowerCase()
  return dealerships.value.filter((d) => {
    if (!crmStageMatches(stage.value, d.stage)) return false
    if (leadSource.value !== 'all' && d.leadSource !== leadSource.value) return false
    if (state.value !== 'all' && d.state !== state.value) return false
    if (assignee.value !== 'all' && (assignee.value === '__none' ? !!d.assignedUserId : d.assignedUserId !== assignee.value)) return false
    if (conditions.value.length && !matchAll(conditions.value, d, factsById.value.get(d.id))) return false
    if (!matchesMore(d)) return false
    if (!needle) return true
    return [d.dealershipId, d.name, d.dealerGroup, d.city, d.state, d.zip, d.territory, d.route, d.assignedUserName, d.phone, d.website,
      ...(d.brands || []), d.contactSummary?.primary?.fullName, d.contactSummary?.primary?.email].filter(Boolean).join(' ').toLowerCase().includes(needle)
  })
})
const filtered = computed(() => {
  const list = quick.value === 'all' ? matching.value : matching.value.filter(d => inQuick(d, quick.value))
  const dir = sortDir.value === 'asc' ? 1 : -1
  return [...list].sort((a, b) => {
    const av = sortValue(a, sortKey.value), bv = sortValue(b, sortKey.value)
    if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir
    return String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' }) * dir
  })
})
function toggleSort(k: ColKey) {
  if (sortKey.value === k) sortDir.value = sortDir.value === 'asc' ? 'desc' : 'asc'
  else { sortKey.value = k; sortDir.value = ['updated', 'added', 'contacts', 'inStage', 'lastTouch'].includes(k) ? 'desc' : 'asc' }
}
/** Header click toggles; the column menu asks for a direction. */
function sortBy(k: ColKey, dir?: 'asc' | 'desc') {
  if (!dir) return toggleSort(k)
  sortKey.value = k
  sortDir.value = dir
}
/** Filters inside the header "Filters" button (quick views are separate tabs). */
const filterCount = computed(() => activeChips.value.length + conditions.value.length)
const activeFilterCount = computed(() => filterCount.value + (quick.value !== 'all' ? 1 : 0))
function resetPanelFilters() {
  stage.value = leadSource.value = state.value = assignee.value = brand.value = group.value = city.value = territory.value = routeF.value = 'all'
  nextActionF.value = 'all'; lastTouchF.value = 'all'; auditF.value = 'all'; contactsF.value = 'all'; addedF.value = 'all'
  conditions.value = []
}
function clearFilters() { resetPanelFilters(); quick.value = 'all'; search.value = '' }

// ─── Pagination ───
// Load more on scroll — rows are added in batches as the bottom of the list comes into view.
const BATCH = 50
const shownCount = ref(BATCH)
watch([q, stage, leadSource, state, assignee, quick, conditions, brand, group, city, territory, nextActionF, lastTouchF, auditF, contactsF, addedF, sortKey, sortDir], () => {
  shownCount.value = BATCH
  scroller.value?.scrollTo({ top: 0 })
}, { deep: true })
const rows = computed(() => filtered.value.slice(0, shownCount.value))
const hasMore = computed(() => shownCount.value < filtered.value.length)
function loadMore() { if (hasMore.value) shownCount.value += BATCH }
useInfiniteScroll(scroller, loadMore, { distance: 400, canLoadMore: () => hasMore.value })
const rangeLabel = computed(() => `${rows.value.length} of ${filtered.value.length}`)

// ─── Selection & bulk actions ───
const selected = ref<Set<string>>(new Set())
const allOnPageSelected = computed(() => rows.value.length > 0 && rows.value.every(d => selected.value.has(d.id)))
const someOnPageSelected = computed(() => rows.value.some(d => selected.value.has(d.id)))
function toggleRow(id: string) { const s = new Set(selected.value); s.has(id) ? s.delete(id) : s.add(id); selected.value = s }
function togglePage() { const s = new Set(selected.value); allOnPageSelected.value ? rows.value.forEach(d => s.delete(d.id)) : rows.value.forEach(d => s.add(d.id)); selected.value = s }
function clearSelection() { selected.value = new Set() }
const bulkBusy = ref(false)
interface UserOpt { id: string, name: string }
const users = ref<UserOpt[]>([])
async function loadUsers() {
  if (users.value.length) return
  try { const res = await $fetch<any[]>('/api/users'); users.value = (res || []).filter(u => u.status !== 'Inactive').map(u => ({ id: u.id, name: u.name || u.email })) } catch {}
}
async function bulk(label: string, patch: (d: CrmDealership) => Record<string, any>) {
  const ids = [...selected.value]
  if (!ids.length) return
  bulkBusy.value = true
  let ok = 0
  for (const id of ids) {
    const d = dealerships.value.find(x => x.id === id)
    if (!d) continue
    try { await updateDealership(id, patch(d)); ok++ } catch {}
  }
  bulkBusy.value = false
  toast[ok === ids.length ? 'success' : 'warning'](`${label} applied to ${ok} of ${ids.length} dealerships`)
  clearSelection()
}
function bulkStage(s: string) {
  if (s === 'Lost') { lostForm.value = { lostReason: '', lostNotes: '', lostCompetitor: '' }; lostError.value = ''; showBulkLost.value = true; return }
  bulk(s === WON_STAGE ? 'Won → promoted to Dealers' : `Stage → ${s}`, () => ({ stage: s, source: 'bulk' as const }))
}
// Marking deals Lost always asks why — one reason applies to the whole selection.
const showBulkLost = ref(false)
const lostForm = ref({ lostReason: '', lostNotes: '', lostCompetitor: '' })
const lostError = ref('')
function confirmBulkLost() {
  const l = lostForm.value
  if (!l.lostReason) { lostError.value = 'Pick the reason these deals were lost'; return }
  if (l.lostReason === 'Other' && !l.lostNotes.trim()) { lostError.value = 'Describe the reason in the notes'; return }
  showBulkLost.value = false
  bulk(`Lost · ${l.lostReason}`, () => ({ stage: 'Lost', source: 'bulk' as const, lostReason: l.lostReason, lostNotes: l.lostNotes.trim(), lostCompetitor: l.lostCompetitor.trim() }))
}
const bulkAssign = (u: UserOpt | null) => bulk(u ? `Assigned to ${u.name}` : 'Unassigned', () => ({ assignedUserId: u?.id || '', assignedUserName: u?.name || '' }))

// ─── Actions ───
const showForm = ref(false)
// "Search Web" — Google Places discovery (deep link: /crm/new/dealership?discover=1)
// (No URL syncing on open/close: query-only navigations trigger the clear-header middleware.)
const showDiscover = ref(route.query.discover === '1')
async function onDiscoverImported() {
  try { await Promise.all([fetchDealerships(), loadFacts()]) } catch {}
}
const refreshing = ref(false)
async function refresh() {
  refreshing.value = true
  try { await Promise.all([fetchDealerships(), loadFacts()]); loadDuplicates(); toast.success('Dealerships refreshed') } catch { toast.error('Refresh failed') } finally { refreshing.value = false }
}
// ─── Duplicates (the same dealership entered more than once) ───
const showDuplicates = ref(false)
const duplicates = ref<{ groups: number, records: number } | null>(null)
async function loadDuplicates() {
  try { duplicates.value = await $fetch<{ groups: number, records: number }>('/api/crm/data-quality/duplicates', { query: { summary: 1 } }) } catch {}
}
onMounted(loadDuplicates)
/** After a merge (or its undo): the list, the facts and the duplicate count are all different. */
async function onDuplicatesChanged() { await Promise.all([fetchDealerships(), loadFacts()]).catch(() => {}); loadDuplicates() }
function open(d: CrmDealership) { navigateTo(`/crm/new/dealership/${d.id}`) }

function exportCsv(onlySelected = false) {
  const data = onlySelected ? filtered.value.filter(d => selected.value.has(d.id)) : filtered.value
  if (!data.length) return toast.error('Nothing to export')
  const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const head = ['Dealership ID', 'Name', 'Dealer Group', 'Brands', 'Website', 'Address', 'City', 'State', 'ZIP', 'Phone', 'Territory', 'Route', 'Assigned To', 'Stage', 'Stage Since', 'Days In Stage', 'Last Touch', 'Last Touch Type', 'Interactions', 'Next Action', 'Next Action Date', 'Lead Source', 'Primary Contact', 'Primary Title', 'Primary Email', 'Primary Phone', 'Active Contacts', 'Former Contacts', 'Last Audit', 'Inventory', 'Missing Photos %', 'Audits', 'Added', 'Updated']
  const lines = data.map(d => [d.dealershipId, d.name, d.dealerGroup, (d.brands || []).join(' / '), d.website, d.address, d.city, d.state, d.zip, d.phone, d.territory, d.route, d.assignedUserName, d.stage, (d.stageChangedAt || d.createdAt)?.slice(0, 10), (stageAgeMs(d) / 86_400_000).toFixed(1), d.interactionSummary?.last?.occurredAt?.slice(0, 10), d.interactionSummary?.last?.typeLabel, d.interactionSummary?.count ?? 0, d.interactionSummary?.nextAction?.text, d.interactionSummary?.nextAction?.date, d.leadSource,
    d.contactSummary?.primary?.fullName, d.contactSummary?.primary?.jobTitle, d.contactSummary?.primary?.email, d.contactSummary?.primary?.mobile || d.contactSummary?.primary?.phone,
    d.contactSummary?.active ?? 0, d.contactSummary?.inactive ?? 0, d.auditSummary?.latest?.auditedAt?.slice(0, 10), d.auditSummary?.latest?.totalVehicles, d.auditSummary?.latest?.missingPhotoPct, d.auditSummary?.count ?? 0, d.createdAt?.slice(0, 10), d.updatedAt?.slice(0, 10)].map(esc).join(','))
  const blob = new Blob([[head.map(esc).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' })
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `dealerships_${new Date().toISOString().slice(0, 10)}.csv` })
  a.click(); URL.revokeObjectURL(a.href)
  toast.success(`Exported ${data.length} dealerships`)
}

// ─── Scan pages & batch scanning (Mission Control) ───
/** Pages the batch scanner will visit for a dealership — only picked / detected pages, never a bare website. */
function scanPageCount(d: CrmDealership) { return (d.scanPages || []).filter(p => checkScanPage(p.url).ok).length }
/** Scan pages that need a look: an address that can never be crawled (home page), or one whose last test / crawl found no inventory. */
function scanPageIssue(d: CrmDealership) {
  const list = d.scanPages || []
  const bad = list.find(p => !checkScanPage(p.url).ok)
  if (bad) return `${checkScanPage(bad.url).short} saved as a scan page — it is never crawled. Click to pick the inventory pages.`
  const off = list.find(p => p.health && ['redirected', 'empty', 'error'].includes(p.health.status))
  return off ? `${off.label || off.url}: ${off.health!.note || 'no vehicles found on the last crawl'}. Click to fix.` : ''
}
const showPages = ref(false)
const pagesFor = ref<CrmDealership | null>(null)
function editPages(d: CrmDealership) { pagesFor.value = d; showPages.value = true }

const showBatch = ref(false)
const batchIds = ref<string[]>([])
const batchResumeId = ref<string | null>(null)
const selectedScannable = computed(() => [...selected.value].filter(id => { const d = dealerships.value.find(x => x.id === id); return d && scanPageCount(d) > 0 }).length)
function startBatch() {
  const ids = [...selected.value]
  if (!ids.length) return
  batchResumeId.value = null
  batchIds.value = ids
  showBatch.value = true
}
function resumeBatch(id: string) { batchIds.value = []; batchResumeId.value = id; showBatch.value = true }
// ─── Delete selected (moves to Trash — restorable with every linked record) ───
const showDelete = ref(false)
const deleteConfirm = ref('')
const deleting = ref(false)
const toDelete = computed(() => dealerships.value.filter(d => selected.value.has(d.id)))
const toDeleteWon = computed(() => toDelete.value.filter(d => d.dealerId))
const deletableCount = computed(() => toDelete.value.length - toDeleteWon.value.length)
/** Big deletes ask for the word DELETE, small ones a single click. */
const needsTyping = computed(() => deletableCount.value >= 10)
function askDelete() { deleteConfirm.value = ''; showDelete.value = true }
async function confirmDelete() {
  if (needsTyping.value && deleteConfirm.value.trim().toUpperCase() !== 'DELETE') return
  deleting.value = true
  try {
    const r = await $fetch<{ deleted: { id: string, name: string }[], skipped: { name: string, reason: string }[], undoToken: string | null, backupId: string | null }>('/api/crm/dealerships/bulk-delete', { method: 'POST', body: { ids: toDelete.value.map(d => d.id) } })
    const gone = new Set(r.deleted.map(x => x.id))
    dealerships.value = dealerships.value.filter(d => !gone.has(d.id))
    clearSelection()
    showDelete.value = false
    const token = r.undoToken
    toast.success(`${r.deleted.length} dealership${r.deleted.length === 1 ? '' : 's'} moved to Trash`, {
      description: `${r.skipped.length ? `${r.skipped.length} skipped (won accounts). ` : ''}Contacts, activity, emails and audits went with them — restore any time for 30 days.${r.backupId ? ' A full backup was saved first.' : ''}`,
      duration: 20_000,
      action: token ? { label: 'Undo', onClick: () => restoreToken(token) } : undefined,
    })
    loadFacts().catch(() => {})
  }
  catch (e: any) { toast.error(e?.data?.statusMessage || 'Could not delete') }
  finally { deleting.value = false }
}
async function restoreToken(undoToken: string) {
  try {
    const r = await $fetch<{ restored: any[], failed: any[] }>('/api/crm/dealerships/trash/restore', { method: 'POST', body: { undoToken } })
    toast.success(`Restored ${r.restored.length} dealership${r.restored.length === 1 ? '' : 's'}`, { description: r.failed.length ? `${r.failed.length} could not be restored` : 'Everything is back, history included.' })
    await Promise.all([fetchDealerships(), loadFacts()])
    if (showTrash.value) loadTrash()
  }
  catch (e: any) { toast.error(e?.data?.statusMessage || 'Could not restore') }
}

// ─── Trash ───
interface TrashRow { id: string, undoToken: string | null, code: string, name: string, city: string, state: string, counts: Record<string, number>, deletedAt: string, deletedBy: { name: string } | null, restorable: boolean }
const showTrash = ref(false)
const trash = ref<TrashRow[]>([])
const trashLoading = ref(false)
const trashPick = ref<Set<string>>(new Set())
const trashQ = ref('')
const trashShown = computed(() => { const n = trashQ.value.trim().toLowerCase(); return n ? trash.value.filter(t => `${t.name} ${t.city} ${t.code}`.toLowerCase().includes(n)) : trash.value })
async function loadTrash() {
  trashLoading.value = true
  try { trash.value = (await $fetch<{ items: TrashRow[] }>('/api/crm/dealerships/trash')).items; trashPick.value = new Set() } catch {} finally { trashLoading.value = false }
}
function openTrash() { showTrash.value = true; loadTrash() }
function toggleTrash(id: string) { const s = new Set(trashPick.value); s.has(id) ? s.delete(id) : s.add(id); trashPick.value = s }
const restoring = ref(false)
async function restorePicked(ids?: string[]) {
  const list = ids || [...trashPick.value]
  if (!list.length) return
  restoring.value = true
  try {
    const r = await $fetch<{ restored: any[], failed: { name: string, reason: string }[] }>('/api/crm/dealerships/trash/restore', { method: 'POST', body: { ids: list } })
    toast.success(`Restored ${r.restored.length} dealership${r.restored.length === 1 ? '' : 's'}`, { description: r.failed.length ? r.failed.map(f => `${f.name}: ${f.reason}`).slice(0, 3).join(' · ') : 'Contacts, activity, emails and audits are back too.' })
    await Promise.all([fetchDealerships(), loadFacts(), loadTrash()])
  }
  catch (e: any) { toast.error(e?.data?.statusMessage || 'Could not restore') }
  finally { restoring.value = false }
}
const linkedCount = (c: Record<string, number>) => Object.values(c || {}).reduce((a, b) => a + b, 0)

async function onBatchDone() { try { await Promise.all([fetchDealerships(), loadFacts(), loadBatches()]) } catch {} }

// Recent batches (resume the unfinished ones from here — a closed Mission Control only pauses them).
const batches = ref<ScanBatch[]>([])
const batchesLoading = ref(false)
const openBatches = computed(() => batches.value.filter(b => !b.finished))
async function loadBatches() {
  batchesLoading.value = true
  try { batches.value = (await $fetch<{ batches: ScanBatch[] }>('/api/scanner/batches')).batches.slice(0, 12) } catch {} finally { batchesLoading.value = false }
}
onMounted(loadBatches)
watch(showBatch, (v) => { if (!v) loadBatches() })
// ─── Quick edit (spreadsheet mode) ───
const gridMode = ref(route.query.edit === '1')
const gridRef = ref<{ dirty: boolean } | null>(null)
/** What the read-only cells of quick edit need to show the same thing as the list. */
const cellHelpers = { stageAgeMs, isStalled, needsVerification, scanPageCount, scanPageIssue }
function toggleGrid() {
  if (gridMode.value && gridRef.value?.dirty && !confirm('You have unsaved changes in quick edit. Leave and lose them?')) return
  gridMode.value = !gridMode.value
  if (gridMode.value) { loadUsers(); clearSelection() }
}
async function onGridSaved() { try { await Promise.all([fetchDealerships(), loadFacts()]) } catch {} }
onKeyStroke('e', (e) => { if (!isTyping(e) && plain(e) && canEdit.value && !showForm.value && !showDiscover.value && !gridMode.value) { e.preventDefault(); toggleGrid() } })

const batchWhen = (iso: string) => formatDistanceToNow(new Date(iso), { addSuffix: true })


// Keyboard: "n" new, "d" search the web, "c" columns, Esc clears the selection ("/" is the search at the top of every CRM page)
const isTyping = (e: KeyboardEvent) => ['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName) || (e.target as HTMLElement)?.isContentEditable
onKeyStroke('n', (e) => { if (!isTyping(e) && plain(e) && canAdd.value && !showForm.value) { e.preventDefault(); showForm.value = true } })
onKeyStroke('d', (e) => { if (!isTyping(e) && plain(e) && canAdd.value && !showForm.value && !showDiscover.value) { e.preventDefault(); showDiscover.value = true } })
onKeyStroke('c', (e) => { if (!isTyping(e) && plain(e) && !simple.value && !showForm.value && !showDiscover.value) { e.preventDefault(); columnsOpen.value = !columnsOpen.value } })
onKeyStroke('Escape', () => { if (selected.value.size) clearSelection() })
/** A letter on its own, not typed into an open menu or window. */
function plain(e: KeyboardEvent) { return !e.metaKey && !e.ctrlKey && !e.altKey && !document.querySelector('[role="menu"], [role="dialog"][data-state="open"]') }

// ─── Simple list or every column ───
// Simple is where everyone starts; the full table keeps each person's own columns exactly as they arranged them.
const viewMode = useLocalStorage<'simple' | 'columns'>('crm-dealers-view', 'simple', { initOnMounted: true })
const simple = computed(() => viewMode.value === 'simple' && !gridMode.value)
/** Tick boxes in the simple list (the full table always has them). */
const selecting = ref(false)
watch(selecting, (v) => { if (!v) { clearSelection(); crawling.value = false } })

// ─── Crawl dealers: tick them, press one button ───
const CRAWL_MAX = 200 // what one crawl accepts (server/utils/scanner-batch.ts)
const crawling = ref(false)
function startCrawlPick() { selecting.value = true; crawling.value = true }
const allPicked = computed(() => filtered.value.length > 0 && filtered.value.every(d => selected.value.has(d.id)))
function pickAll() { selected.value = allPicked.value ? new Set() : new Set(filtered.value.map(d => d.id)) }
const crawlHint = computed(() => {
  const n = selected.value.size, without = n - selectedScannable.value
  if (!n) return 'You check the list on the next screen before anything starts.'
  if (n > CRAWL_MAX) return `One crawl takes up to ${CRAWL_MAX} dealers. Untick ${n - CRAWL_MAX}.`
  const noSite = [...selected.value].filter((id) => { const d = dealerships.value.find(x => x.id === id); return d && !d.website && !scanPageCount(d) }).length
  const find = without - noSite
  const said = [find && `${find} ${find === 1 ? 'has' : 'have'} no car page saved yet, and the next screen can find ${find === 1 ? 'it' : 'them'}.`, noSite && `${noSite} ${noSite === 1 ? 'has' : 'have'} no website saved and will be skipped.`].filter(Boolean)
  return said.length ? said.join(' ') : 'You check the list on the next screen before anything starts.'
})
const lastOpenBatch = computed(() => openBatches.value[0] || null)
/** In the simple list the page itself scrolls; the full table has its own scroller. */
function useScrollerOfView() { nextTick(() => { if (simple.value) scroller.value = document.querySelector<HTMLElement>('[data-crm-scroll]') }) }
onMounted(useScrollerOfView)
watch(simple, (v) => { shownCount.value = BATCH; if (v) useScrollerOfView() }, { flush: 'post' })

// Coming back from a dealer: the same place in the list.
const placeKept = useState<{ rows: number, top: number } | null>('crm-dealers-place', () => null)
onBeforeRouteLeave((to) => { placeKept.value = to.path.startsWith('/crm/new/dealership/') ? { rows: shownCount.value, top: scroller.value?.scrollTop || 0 } : null })
onMounted(async () => {
  const k = placeKept.value, h = window.history.state || {}
  placeKept.value = null
  if (!k || ![h.back, h.forward].some(x => String(x || '').startsWith('/crm/new/dealership/'))) return
  shownCount.value = Math.max(BATCH, k.rows)
  await nextTick(); await nextTick()
  requestAnimationFrame(() => scroller.value?.scrollTo({ top: k.top }))
})

// Tools opens these straight from its own page: with every dealer, not with the filters of the last visit.
onMounted(() => { if (route.query.crawl === '1' || route.query.edit === '1') clearFilters(); if (route.query.crawl === '1' && canEdit.value) startCrawlPick(); if (route.query.trash === '1' && canDelete.value) openTrash() })

// ─── The filters as a sentence ───
const stageWord = computed(() => { const st = CRM_STEPS.find(x => `step:${x.key}` === stage.value); return stage.value === 'all' ? 'any step' : st ? `the ${st.label} step` : stage.value })
const ownerWord = computed(() => assignee.value === 'all' ? 'all dealers' : assignee.value === '__none' ? 'dealers nobody looks after' : assignee.value === myId.value ? 'my dealers' : `${assignees.value.find(u => u.id === assignee.value)?.name || 'their'}’s dealers`)
const NEXT_WORDS: Record<string, string> = { all: 'anything next', overdue: 'a late step', today: 'a step due today', upcoming: 'a step coming up', none: 'nothing planned' }
/** Filters that the sentence does not show. */
const extraChips = computed(() => activeChips.value.filter(c => !['stage', 'owner', 'state', 'na'].includes(c.key)))
const opt = (v: string, l = v) => ({ v, l })
const FIELDS = computed(() => [
  { label: 'City', model: city, options: [opt('all', 'Any city'), ...cityOptions.value.map(c => opt(c))] },
  { label: 'Route', model: routeF, options: [opt('all', 'Any route'), opt('__none', 'No route'), ...routeOptions.value.map(c => opt(c))] },
  { label: 'Territory', model: territory, options: [opt('all', 'Any territory'), ...territoryOptions.value.map(c => opt(c))] },
  { label: 'Brand', model: brand, options: [opt('all', 'Any brand'), ...brandOptions.value.map(c => opt(c))] },
  { label: 'Dealer group', model: group, options: [opt('all', 'Any group'), opt('__none', 'Independent'), ...groupOptions.value.map(c => opt(c))] },
  { label: 'How we found them', model: leadSource, options: [opt('all', 'Any source'), ...LEAD_SOURCES.map(c => opt(c))] },
  { label: 'Last contact', model: lastTouchF, options: [...OPT.lastTouch] },
  { label: 'Photo check', model: auditF, options: [...OPT.audit] },
  { label: 'Contact person', model: contactsF, options: [...OPT.contacts] },
  { label: 'Added', model: addedF, options: [...OPT.added] },
] as { label: string, model: Ref<string>, options: { v: string, l: string }[] }[])

const SORTS: { label: string, key: ColKey, dir: 'asc' | 'desc' }[] = [
  { label: 'Changed last', key: 'updated', dir: 'desc' }, { label: 'What’s next, soonest first', key: 'nextAction', dir: 'asc' }, { label: 'Name, A to Z', key: 'name', dir: 'asc' },
  { label: 'City, A to Z', key: 'city', dir: 'asc' }, { label: 'Furthest along', key: 'stage', dir: 'desc' }, { label: 'Last contact', key: 'lastTouch', dir: 'desc' },
  { label: 'Most photos missing', key: 'missingPhotos', dir: 'desc' }, { label: 'Added last', key: 'added', dir: 'desc' },
]
const sortWord = computed(() => SORTS.find(x => x.key === sortKey.value && x.dir === sortDir.value)?.label || `${COLUMNS.find(c => c.key === sortKey.value)?.label || ''}${sortDir.value === 'asc' ? '' : ', reversed'}`)

const nextKind = (t?: string | null) => NEXT_ACTION_TYPES.find(n => n.key === t)?.label || 'Follow up'
/** "Call today, 11:15" */
function whatsNext(d: CrmDealership): { text: string, tone: string } {
  const n = d.interactionSummary?.nextAction
  if (d.stage === WON_STAGE || d.dealerId) return { text: 'Customer', tone: 'c-mid' }
  if (n?.date) { const late = crmLate(n.date); return late ? { text: `${nextKind(n.type)}, ${late}`, tone: 'c-warn' } : { text: `${nextKind(n.type)} ${crmDay(n.date)}${n.time ? `, ${crmClock(n.time)}` : ''}`, tone: '' } }
  if (n) return { text: `${nextKind(n.type)}, no date`, tone: 'c-warn' }
  if (d.revisitDate) return { text: `Look again ${crmDay(d.revisitDate)}`, tone: 'c-mid' }
  return { text: 'Nothing planned', tone: hasNoNextStep(d) ? 'c-warn' : 'c-mid' }
}
</script>

<template>
  <div class="c-page" :class="!simple && 'd-fixed'">
    <header class="c-head">
      <div>
        <h1 class="c-h1">Dealers</h1>
        <p class="c-mid">{{ filtered.length === 1 ? '1 dealer matches' : activeFilterCount || q ? `${filtered.length} dealers match` : `${filtered.length} dealers` }}</p>
      </div>
      <div class="c-head-actions">
        <button v-if="gridMode" type="button" class="c-btn is-line" @click="toggleGrid">Leave quick edit</button>
        <button v-if="simple && canEdit && !crawling" type="button" class="c-btn is-line" @click="startCrawlPick"><ScanSearch class="size-[18px]" /><span>Crawl<span class="c-hide-phone"> dealers</span></span></button>
        <ClientOnly><GridColumnManager v-if="!simple" v-model:open="columnsOpen" :grid="grid" /></ClientOnly>
        <DropdownMenu @update:open="(v: boolean) => v && loadBatches()">
          <DropdownMenuTrigger as-child><button type="button" class="c-btn is-line"><Ellipsis class="size-[18px]" /><span class="c-hide-phone">More</span><span class="sr-only">options for this list</span></button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="c-pop c-menu">
            <DropdownMenuItem v-if="!gridMode" @click="viewMode = simple ? 'columns' : 'simple'"><Columns3 class="size-[18px]" />{{ simple ? 'Show all columns' : 'Back to the simple list' }}</DropdownMenuItem>
            <DropdownMenuItem v-if="simple" @click="selecting = !selecting"><CheckSquare class="size-[18px]" />{{ selecting ? 'Stop selecting' : 'Select dealers' }}</DropdownMenuItem>
            <DropdownMenuItem v-if="canEdit" @click="toggleGrid"><Grid3x3 class="size-[18px]" />{{ gridMode ? 'Leave quick edit' : 'Quick edit, like a spreadsheet' }}</DropdownMenuItem>
            <DropdownMenuItem v-if="canEdit && duplicates?.records" @click="showDuplicates = true"><CopyX class="size-[18px]" />Duplicates<span class="ml-auto c-warn">{{ duplicates.records }}</span></DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger><Radar class="size-[18px]" />Earlier crawls<span v-if="openBatches.length" class="ml-2 c-warn">{{ openBatches.length }} open</span></DropdownMenuSubTrigger>
              <DropdownMenuSubContent class="c-pop c-menu max-h-[60vh] w-80 overflow-y-auto">
                <DropdownMenuItem v-if="!batches.length" disabled>{{ batchesLoading ? 'Loading' : 'None yet. Press Crawl dealers to start one.' }}</DropdownMenuItem>
                <DropdownMenuItem v-for="b in batches" :key="b.id" class="!items-start" @click="resumeBatch(b.id)">
                  <component :is="b.finished ? CheckCircle2 : CircleDashed" class="mt-0.5 size-[18px] shrink-0" />
                  <span class="min-w-0 flex-1"><span class="block truncate">{{ b.name }}</span><span class="c-mute block">{{ b.counts.done }} of {{ b.counts.total }} checked, {{ b.totals.emailed || 0 }} emailed, {{ batchWhen(b.createdAt) }}</span></span>
                  <span class="c-mute shrink-0">{{ b.finished ? 'Open' : 'Resume' }}</span>
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator />
            <DropdownMenuItem v-if="canAdd" @click="showDiscover = true"><Binoculars class="size-[18px]" />Find new dealers on the web</DropdownMenuItem>
            <DropdownMenuItem v-if="canAdd" @click="navigateTo('/crm/new/data-quality?tab=import')"><Upload class="size-[18px]" />Import a file</DropdownMenuItem>
            <DropdownMenuItem @click="exportCsv(false)"><Download class="size-[18px]" />Export this list</DropdownMenuItem>
            <DropdownMenuItem :disabled="refreshing" @click="refresh"><RefreshCw class="size-[18px]" />Refresh</DropdownMenuItem>
            <template v-if="canDelete"><DropdownMenuSeparator /><DropdownMenuItem @click="openTrash"><Trash2 class="size-[18px]" />Deleted dealers</DropdownMenuItem></template>
          </DropdownMenuContent>
        </DropdownMenu>
        <button v-if="canAdd" type="button" class="c-btn is-pri" @click="showForm = true"><Plus class="size-[18px]" /><span class="c-hide-phone">New dealer</span><span class="sr-only c-only-phone">New dealer</span></button>
      </div>
    </header>

    <div class="d-filters">
      <!-- Ready-made lists -->
      <div class="c-tabs d-tabs" role="group" aria-label="Lists">
        <button v-for="x in QUICK.filter(x => !x.more)" :key="x.key" type="button" class="c-tab" :aria-current="quick === x.key ? 'true' : undefined" :aria-pressed="quick === x.key" @click="quick = x.key">{{ x.label }}<i> {{ quickCounts[x.key] }}</i></button>
        <DropdownMenu>
          <DropdownMenuTrigger as-child><button type="button" class="c-tab" :aria-current="QUICK.find(x => x.key === quick)?.more ? 'true' : undefined"><template v-if="QUICK.find(x => x.key === quick)?.more">{{ QUICK.find(x => x.key === quick)!.label }}<i> {{ quickCounts[quick] }}</i></template><template v-else>More lists</template><ChevronDown class="ml-1 inline size-4" /></button></DropdownMenuTrigger>
          <DropdownMenuContent align="start" class="c-pop c-menu"><DropdownMenuItem v-for="x in QUICK.filter(x => x.more)" :key="x.key" @click="quick = x.key">{{ x.label }}<span class="c-mute ml-auto pl-4">{{ quickCounts[x.key] }}</span></DropdownMenuItem></DropdownMenuContent>
        </DropdownMenu>
      </div>
      <p v-if="QUICK_HINT[quick]" class="c-mid -mt-1">{{ QUICK_HINT[quick] }}</p>
      <!-- The filters, as a sentence -->
      <div class="d-say">
        <span>Show</span>
        <DropdownMenu>
          <DropdownMenuTrigger as-child><button type="button" :class="assignee !== 'all' && 'is-on'">{{ ownerWord }}<ChevronDown class="size-4" /></button></DropdownMenuTrigger>
          <DropdownMenuContent align="start" class="c-pop c-menu max-h-[60vh] overflow-y-auto">
            <DropdownMenuItem @click="assignee = 'all'">All dealers<Check v-if="assignee === 'all'" class="ml-auto size-4" /></DropdownMenuItem>
            <DropdownMenuItem v-if="myId" @click="assignee = myId">My dealers<Check v-if="assignee === myId" class="ml-auto size-4" /></DropdownMenuItem>
            <DropdownMenuItem v-for="u in assignees.filter(u => u.id !== myId)" :key="u.id" @click="assignee = u.id">{{ u.name }}’s dealers<Check v-if="assignee === u.id" class="ml-auto size-4" /></DropdownMenuItem>
            <DropdownMenuItem @click="assignee = '__none'">Dealers nobody looks after<Check v-if="assignee === '__none'" class="ml-auto size-4" /></DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <span>in</span>
        <DropdownMenu>
          <DropdownMenuTrigger as-child><button type="button" :class="state !== 'all' && 'is-on'">{{ state === 'all' ? 'every state' : crmStateName(state) }}<ChevronDown class="size-4" /></button></DropdownMenuTrigger>
          <DropdownMenuContent align="start" class="c-pop c-menu max-h-[60vh] overflow-y-auto">
            <DropdownMenuItem @click="state = 'all'; city = 'all'">Every state<Check v-if="state === 'all'" class="ml-auto size-4" /></DropdownMenuItem>
            <DropdownMenuItem v-for="st in states" :key="st" @click="state = st; city = 'all'">{{ crmStateName(st) }}<Check v-if="state === st" class="ml-auto size-4" /></DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <span>at</span>
        <DropdownMenu>
          <DropdownMenuTrigger as-child><button type="button" :class="stage !== 'all' && 'is-on'">{{ stageWord }}<ChevronDown class="size-4" /></button></DropdownMenuTrigger>
          <DropdownMenuContent align="start" class="c-pop c-menu max-h-[60vh] overflow-y-auto">
            <DropdownMenuItem @click="stage = 'all'">Any step<Check v-if="stage === 'all'" class="ml-auto size-4" /></DropdownMenuItem>
            <DropdownMenuItem v-for="st in CRM_STEPS" :key="st.key" @click="stage = `step:${st.key}`">{{ st.label }}<Check v-if="stage === `step:${st.key}`" class="ml-auto size-4" /></DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>One exact stage</DropdownMenuLabel>
            <DropdownMenuItem v-for="st in DEALERSHIP_STAGES" :key="st" @click="stage = st">{{ st }}<Check v-if="stage === st" class="ml-auto size-4" /></DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <span>with</span>
        <DropdownMenu>
          <DropdownMenuTrigger as-child><button type="button" :class="nextActionF !== 'all' && 'is-on'">{{ NEXT_WORDS[nextActionF] }}<ChevronDown class="size-4" /></button></DropdownMenuTrigger>
          <DropdownMenuContent align="start" class="c-pop c-menu">
            <DropdownMenuItem v-for="o in OPT.nextAction" :key="o.v" @click="nextActionF = o.v"><span class="first-letter:uppercase">{{ NEXT_WORDS[o.v] }}</span><Check v-if="nextActionF === o.v" class="ml-auto size-4" /></DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Popover v-model:open="filtersOpen">
          <PopoverTrigger as-child><button type="button" class="c-link d-add"><Plus class="size-4" />Add a filter</button></PopoverTrigger>
          <PopoverContent align="start" class="c-pop w-[min(640px,calc(100vw-32px))] !p-0">
            <div class="max-h-[min(70vh,var(--reka-popover-content-available-height,70vh))] space-y-4 overflow-y-auto p-5">
              <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label v-for="f in FIELDS" :key="f.label"><span class="c-label">{{ f.label }}</span>
                  <select class="c-input" :value="f.model.value" @change="f.model.value = ($event.target as HTMLSelectElement).value"><option v-for="o in f.options" :key="o.v" :value="o.v">{{ o.l }}</option></select></label>
              </div>
              <div><p class="c-label">What happened so far, for example “emailed twice, no reply”</p><CrmAdvancedFilters v-model="conditions" :loading="factsLoading" /></div>
              <div class="flex items-center justify-between gap-3"><button type="button" class="c-btn is-line" :disabled="!filterCount" @click="resetPanelFilters">Clear all filters</button><button type="button" class="c-btn is-pri" @click="filtersOpen = false">Show {{ filtered.length }} dealer{{ filtered.length === 1 ? '' : 's' }}</button></div>
            </div>
          </PopoverContent>
        </Popover>
        <span class="flex-1" />
        <DropdownMenu v-if="simple">
          <DropdownMenuTrigger as-child><button type="button" class="c-btn !min-h-10 !px-2" :aria-label="`Order: ${sortWord}`"><ArrowDownUp class="size-4" />{{ sortWord }}</button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="c-pop c-menu"><DropdownMenuLabel>Order</DropdownMenuLabel><DropdownMenuItem v-for="x in SORTS" :key="x.label" @click="sortBy(x.key, x.dir)">{{ x.label }}<Check v-if="sortKey === x.key && sortDir === x.dir" class="ml-auto size-4" /></DropdownMenuItem></DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div v-if="extraChips.length || conditions.length || q" class="c-chips">
        <button v-if="q" type="button" class="c-chip is-on" @click="search = ''">“{{ q }}”<X class="size-4" /><span class="sr-only">Remove</span></button>
        <button v-for="c in extraChips" :key="c.key" type="button" class="c-chip is-on" @click="c.clear()">{{ c.label }}<X class="size-4" /><span class="sr-only">Remove</span></button>
        <button v-if="conditions.length" type="button" class="c-chip is-on" @click="filtersOpen = true"><ListFilter class="size-4" />{{ conditions.length }} about what happened</button>
        <button type="button" class="c-btn !min-h-10 !px-3" @click="clearFilters">Clear all</button>
      </div>
    </div>

    <!-- Crawl several dealers -->
    <section v-if="crawling && simple" class="d-crawl" aria-label="Crawl dealers">
      <div class="min-w-0 flex-1" aria-live="polite">
        <h2 class="c-h3">{{ selected.size ? `${selected.size} ${selected.size === 1 ? 'dealer' : 'dealers'} ticked` : 'Tick the dealers to crawl' }}</h2>
        <p class="c-mid" :class="selected.size > CRAWL_MAX && 'c-warn'">{{ crawlHint }}</p>
      </div>
      <button type="button" class="c-btn is-line" @click="pickAll">{{ allPicked ? 'Untick all' : `Tick all ${filtered.length}` }}</button>
      <button type="button" class="c-btn is-pri" :disabled="!selected.size || selected.size > CRAWL_MAX" @click="startBatch"><ScanSearch class="size-[18px]" />{{ selected.size ? `Crawl ${selected.size} ${selected.size === 1 ? 'dealer' : 'dealers'}` : 'Crawl' }}</button>
      <button type="button" class="c-btn" @click="selecting = false">Cancel</button>
      <p v-if="lastOpenBatch" class="w-full">Not finished: {{ lastOpenBatch.name }}, {{ lastOpenBatch.counts.done }} of {{ lastOpenBatch.counts.total }} checked. <button type="button" class="c-link" @click="resumeBatch(lastOpenBatch.id)">Continue it</button></p>
    </section>

    <!-- Bulk action bar -->
    <Transition name="slide">
      <div v-if="selected.size && !gridMode && !crawling" class="d-bulk">
        <CheckSquare class="size-4 text-primary" />
        <span class="text-sm font-medium tabular-nums">{{ selected.size }} selected</span>
        <Separator orientation="vertical" class="h-4 mx-1" />
        <DropdownMenu v-if="canEdit">
          <DropdownMenuTrigger as-child><Button variant="outline" size="sm" class="h-7 gap-1.5 text-xs bg-background" :disabled="bulkBusy"><Tag class="size-3.5" /> Set stage</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="start" class="max-h-[60vh] overflow-y-auto">
            <DropdownMenuItem v-for="s in DEALERSHIP_STAGES" :key="s" @click="bulkStage(s)"><span class="size-2 rounded-full" :class="STAGE_STYLE[s]?.dot" />{{ s }}<span v-if="s === WON_STAGE" class="text-[10px] text-muted-foreground ml-1">· promotes to Dealers</span></DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu v-if="canEdit" @update:open="$event && loadUsers()">
          <DropdownMenuTrigger as-child><Button variant="outline" size="sm" class="h-7 gap-1.5 text-xs bg-background" :disabled="bulkBusy"><UserCheck class="size-3.5" /> Assign owner</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="start" class="max-h-72 overflow-y-auto">
            <DropdownMenuItem @click="bulkAssign(null)"><UserCircle2 class="size-4" /> Unassigned</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem v-for="u in users" :key="u.id" @click="bulkAssign(u)">{{ u.name }}</DropdownMenuItem>
            <DropdownMenuItem v-if="!users.length" disabled><Loader2 class="size-4 animate-spin" /> Loading…</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="outline" size="sm" class="h-7 gap-1.5 text-xs bg-background" @click="exportCsv(true)"><Download class="size-3.5" /> Export selected</Button>
        <Button v-if="canDelete" variant="outline" size="sm" class="h-7 gap-1.5 text-xs bg-background border-rose-500/40 text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-400" :disabled="bulkBusy" @click="askDelete"><Trash2 class="size-3.5" /> Delete {{ selected.size }}</Button>
        <Button
          v-if="canEdit" size="sm" class="h-7 gap-1.5 text-xs bg-rose-600 text-white shadow-sm hover:bg-rose-700 dark:bg-rose-600 dark:hover:bg-rose-500"
          :disabled="bulkBusy" :title="selectedScannable < selected.size ? `${selected.size - selectedScannable} of the selected have no scan pages yet — Mission Control can detect them before starting` : 'Crawl the selected dealerships in one go, then email them — Mission Control'"
          @click="startBatch"
        >
          <ScanSearch class="size-3.5" /> Crawl &amp; email
          <span v-if="selectedScannable < selected.size" class="rounded bg-white/20 px-1 text-[10px] tabular-nums">{{ selectedScannable }}/{{ selected.size }}</span>
        </Button>
        <Loader2 v-if="bulkBusy" class="size-4 animate-spin text-primary" />
        <Button variant="ghost" size="sm" class="h-7 ml-auto text-xs" @click="clearSelection">Clear <kbd class="ml-1.5 font-mono text-[10px] opacity-60">Esc</kbd></Button>
      </div>
    </Transition>


    <!-- Simple list -->
    <div v-if="simple">
      <div v-if="(isLoading || pending) && !dealerships.length" class="c-card d-note"><p class="c-mid flex items-center gap-2"><Loader2 class="size-5 animate-spin" />Getting the dealers</p></div>
      <div v-else-if="loadError && !dealerships.length" class="c-card d-note" role="alert"><h2 class="c-h2">The dealers could not be loaded</h2><p class="c-mid">{{ loadError }} Nothing is lost.</p><button type="button" class="c-btn is-pri" :disabled="isLoading" @click="retryLoad">Try again</button></div>
      <div v-else-if="!filtered.length" class="c-card d-note">
        <h2 class="c-h2">{{ dealerships.length ? 'No dealers match' : 'No dealers yet' }}</h2>
        <p class="c-mid">{{ dealerships.length ? 'Change a word in the sentence above, or start again.' : 'Add the first one. Its people and its story stay together from then on.' }}</p>
        <button v-if="dealerships.length" type="button" class="c-btn is-line" @click="clearFilters">Show all dealers</button>
        <button v-else-if="canAdd" type="button" class="c-btn is-pri" @click="showForm = true"><Plus class="size-[18px]" />New dealer</button>
      </div>
      <template v-else>
        <div class="d-card" :class="selecting && 'is-selecting'">
          <div class="d-row d-heads c-hide-phone" aria-hidden="true"><span v-if="selecting" /><span>Dealer</span><span>Who to ask for</span><span>How far along</span><span>What’s next</span><span /></div>
          <div v-if="selecting && !crawling" class="d-all"><label class="inline-flex cursor-pointer items-center gap-3"><input type="checkbox" class="d-tick" :checked="allOnPageSelected" @change="togglePage">Select all {{ rows.length }} shown</label><button type="button" class="c-link" @click="selecting = false">Stop selecting</button></div>
          <ul>
            <li v-for="d in rows" :key="d.id" class="d-row" :class="selected.has(d.id) && 'is-picked'">
              <input v-if="selecting" type="checkbox" class="d-tick" :checked="selected.has(d.id)" :aria-label="`Select ${d.name}`" @change="toggleRow(d.id)">
              <div class="d-name"><NuxtLink :to="`/crm/new/dealership/${d.id}`" class="d-link">{{ d.name }}</NuxtLink><p>{{ [d.city, d.state].filter(Boolean).join(', ') || 'No address yet' }}</p></div>
              <div class="d-who">
                <template v-if="d.contactSummary?.primary">{{ d.contactSummary.primary.fullName }}<p>{{ d.contactSummary.primary.jobTitle || d.contactSummary.primary.role }}</p></template>
                <NuxtLink v-else-if="canEdit && !d.dealerId" :to="`/crm/new/dealership/${d.id}?add=contact`" class="c-link d-above"><UserPlus class="size-[18px]" />Add a contact</NuxtLink>
                <span v-else class="c-mid">Nobody yet</span>
              </div>
              <div class="d-far"><CrmStepStrip :stage="d.stage" /></div>
              <div class="d-next" :class="whatsNext(d).tone" :title="d.interactionSummary?.nextAction?.text">{{ whatsNext(d).text }}</div>
              <span class="c-link d-open" aria-hidden="true">Open<ChevronRight class="size-4" /></span>
            </li>
          </ul>
        </div>
        <p class="c-mute flex items-center justify-center gap-3 pt-4"><template v-if="hasMore">Showing {{ rangeLabel }}<button type="button" class="c-link" @click="loadMore">Show more</button></template><template v-else-if="filtered.length > BATCH">That is all {{ filtered.length }}</template></p>
      </template>
    </div>

    <!-- Every column: the table as each person arranged it, and quick edit -->
    <div v-else class="flex-1 min-h-0 flex flex-col">
    <div class="crm-grid-box flex-1 min-h-0 flex flex-col overflow-hidden rounded-lg border-2 border-primary bg-background">
    <div v-if="gridMode" class="relative flex-1 min-h-0">
      <ClientOnly>
        <CrmDealershipGrid
          ref="gridRef" :rows="filtered" :users="users" :can-edit="canEdit" :can-add="canAdd"
          :layout="grid" :sort-key="sortKey" :sort-dir="sortDir" :helpers="cellHelpers" :bind-table="bindQuickEditTable" :bind-scroller="bindQuickEditScroller"
          @close="toggleGrid" @saved="onGridSaved" @sort="(k: string, dir?: 'asc' | 'desc') => sortBy(k as ColKey, dir)" @manage="columnsOpen = true"
        />
      </ClientOnly>
    </div>
    <div v-else ref="scroller" class="flex-1 min-h-0 overflow-auto">
      <!-- Loading -->
      <div v-if="(isLoading || pending) && dealerships.length === 0" class="divide-y">
        <div v-for="i in 10" :key="i" class="flex items-center gap-4 px-6 py-3.5">
          <Skeleton class="size-4 rounded" /><Skeleton class="size-9 rounded-lg" />
          <div class="flex-1 space-y-2"><Skeleton class="h-3.5 w-56" /><Skeleton class="h-3 w-36" /></div>
          <Skeleton class="h-5 w-20 rounded-full" /><Skeleton class="h-3 w-28" /><Skeleton class="h-3 w-24" />
        </div>
      </div>

      <!-- Could not load (never shown as "empty") -->
      <div v-else-if="loadError && dealerships.length === 0" class="h-full flex flex-col items-center justify-center py-24 text-center px-6" role="alert">
        <div class="size-16 rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center"><AlertTriangle class="size-7" /></div>
        <h3 class="mt-4 text-lg font-semibold">The dealerships could not be loaded</h3>
        <p class="mt-1 text-sm text-muted-foreground max-w-sm">{{ loadError }} Your dealerships are safe — this is only the list not arriving.</p>
        <div class="mt-4 flex gap-2">
          <Button size="sm" class="gap-2" :disabled="isLoading" @click="retryLoad"><RefreshCw class="size-4" :class="isLoading && 'animate-spin'" /> Try again</Button>
          <Button variant="outline" size="sm" @click="reloadPage">Reload the page</Button>
        </div>
      </div>

      <!-- Empty -->
      <div v-else-if="filtered.length === 0" class="h-full flex flex-col items-center justify-center gap-3 py-16 text-center px-6">
        <h3 class="c-h2">{{ dealerships.length ? 'No dealers match' : 'No dealers yet' }}</h3>
        <button v-if="dealerships.length" type="button" class="c-btn is-line" @click="clearFilters">Show all dealers</button>
        <button v-else-if="canAdd" type="button" class="c-btn is-pri" @click="showForm = true"><Plus class="size-[18px]" />New dealer</button>
      </div>

      <table v-else ref="gridTable" class="data-grid crm-grid text-[13px] leading-5 border-separate border-spacing-0" :style="grid.tableStyle">
        <GridColgroup :grid="grid" />
        <thead>
          <tr class="text-[11px] uppercase tracking-wider">
            <th class="is-pinned text-left" style="left: 0">
              <Checkbox :model-value="allOnPageSelected ? true : (someOnPageSelected ? 'indeterminate' : false)" aria-label="Select loaded rows" class="border-white/60 data-[state=checked]:border-white" @update:model-value="togglePage" />
            </th>
            <GridHeaderCell
              v-for="c in shownColumns" :key="c.key" :col="c" :grid="grid" :sorted="sortKey === c.key ? sortDir : null"
              @sort="sortBy(c.key, $event)" @manage="columnsOpen = true"
            />
            <th class="grid-filler" aria-hidden="true" />
          </tr>
        </thead>
        <tbody @mouseover="grid.hintOverflow">
          <tr
            v-for="d in rows" :key="d.id" tabindex="0"
            class="group cursor-pointer transition-colors outline-none hover:bg-accent/40 focus-visible:bg-accent/40"
            :class="selected.has(d.id) && 'is-selected bg-primary/5 hover:bg-primary/10'"
            @click="open(d)" @keydown.enter="open(d)"
          >
            <td class="is-pinned border-b border-border/60" :class="rowPad" style="left: 0" @click.stop>
              <Checkbox :model-value="selected.has(d.id)" :aria-label="`Select ${d.name}`" @update:model-value="toggleRow(d.id)" />
            </td>
            <template v-for="c in shownColumns" :key="c.key">
              <td v-if="c.key === 'name'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap" :class="rowPad">
                <span class="font-semibold text-foreground group-hover:text-primary transition-colors">{{ d.name }}</span>
              </td>
              <td v-else-if="c.key === 'dealershipId'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap font-mono text-[11px] text-muted-foreground" :class="rowPad">{{ d.dealershipId }}</td>
              <td v-else-if="c.key === 'notes'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap" :class="rowPad"><template v-if="d.notes">{{ d.notes }}</template><span v-else class="text-muted-foreground/50">—</span></td>
              <td v-else-if="c.key === 'dealerGroup'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap" :class="rowPad"><span v-if="d.dealerGroup">{{ d.dealerGroup }}</span><span v-else class="text-muted-foreground/50">—</span></td>
              <td v-else-if="c.key === 'brands'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap" :class="rowPad">
                <div v-if="d.brands?.length" class="flex items-center gap-1"><Badge v-for="b in d.brands" :key="b" variant="secondary" class="h-[18px] text-[10px] px-1.5 py-0 font-medium">{{ b }}</Badge></div>
                <span v-else class="text-muted-foreground/50">—</span>
              </td>
              <td v-else-if="c.key === 'stage'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap" :class="rowPad">
                <div class="flex min-w-0 items-center gap-1.5">
                  <Badge variant="outline" class="h-5 min-w-0 shrink gap-1.5 py-0 text-[11px] font-medium" :class="STAGE_STYLE[d.stage]?.badge"><span class="size-1.5 shrink-0 rounded-full" :class="STAGE_STYLE[d.stage]?.dot" /><span class="truncate">{{ d.stage }}</span></Badge>
                  <NuxtLink v-if="d.dealerId" :to="`/dealers/${d.dealerId}/details`" class="inline-flex shrink-0 items-center gap-1 text-[10px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline underline-offset-2" title="Open in Dealers" @click.stop><Briefcase class="size-3" /> Dealer</NuxtLink>
                </div>
              </td>
              <td v-else-if="c.key === 'inStage'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap text-right tabular-nums text-xs" :class="[rowPad, isStalled(d) ? 'text-orange-600 dark:text-orange-400 font-medium' : 'text-muted-foreground']" :title="`In ${d.stage} since ${format(new Date(d.stageChangedAt || d.createdAt), 'PPpp')}${d.stageChangedBy?.name ? ` · moved by ${d.stageChangedBy.name}` : ''}`">{{ formatDuration(stageAgeMs(d)) }}</td>
              <td v-else-if="c.key === 'lastTouch'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap text-xs" :class="rowPad">
                <span v-if="d.interactionSummary?.last" class="flex min-w-0 items-center gap-1.5" :title="`${d.interactionSummary.last.typeLabel} · ${format(new Date(d.interactionSummary.last.occurredAt), 'PPp')} · ${d.interactionSummary.last.userName}${d.interactionSummary.last.outcome ? ` — ${d.interactionSummary.last.outcome}` : ''}`">
                  <component :is="INTERACTION_ICONS[INTERACTION_TYPE_MAP[d.interactionSummary.last.type]?.icon || 'StickyNote']" class="size-3.5 shrink-0 text-muted-foreground" />
                  <span class="shrink-0">{{ d.interactionSummary.last.typeLabel }}</span>
                  <span class="truncate text-muted-foreground">· {{ formatDistanceToNow(new Date(d.interactionSummary.last.occurredAt), { addSuffix: true }) }}</span>
                </span>
                <span v-else class="text-muted-foreground/60 italic">Never contacted</span>
              </td>
              <td v-else-if="c.key === 'nextAction'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 text-xs" :class="rowPad">
                <div v-if="d.interactionSummary?.nextAction" class="flex items-center gap-1.5 min-w-0" :title="d.interactionSummary.nextAction.text">
                  <span class="shrink-0 tabular-nums font-medium" :class="{ overdue: 'text-rose-600 dark:text-rose-400', today: 'text-amber-600 dark:text-amber-400', soon: 'text-sky-600 dark:text-sky-400', later: 'text-muted-foreground', none: 'text-muted-foreground' }[dueState(d.interactionSummary.nextAction.date)]">{{ d.interactionSummary.nextAction.date ? (dueState(d.interactionSummary.nextAction.date) === 'today' ? 'Today' : format(new Date(`${d.interactionSummary.nextAction.date}T00:00:00`), 'MMM d')) : 'No date' }}</span>
                  <span class="truncate text-muted-foreground">{{ d.interactionSummary.nextAction.text }}</span>
                </div>
                <span v-else class="text-muted-foreground/50">—</span>
              </td>
              <td v-else-if="c.key === 'leadSource'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap" :class="rowPad">
                <span class="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"><span class="size-1.5 shrink-0 rounded-full" :class="LEAD_SOURCE_STYLE[d.leadSource]?.dot" /><span class="truncate">{{ d.leadSource }}</span></span>
              </td>
              <td v-else-if="c.key === 'city'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap" :class="rowPad">{{ d.city || '—' }}</td>
              <td v-else-if="c.key === 'state'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap font-mono text-xs" :class="rowPad">{{ d.state || '—' }}</td>
              <td v-else-if="c.key === 'zip'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap tabular-nums" :class="rowPad">{{ d.zip || '—' }}</td>
              <td v-else-if="c.key === 'phone'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap tabular-nums" :class="rowPad">
                <a v-if="d.phone" :href="`tel:${d.phone}`" class="hover:text-primary hover:underline underline-offset-2" @click.stop>{{ d.phone }}</a>
                <span v-else class="text-muted-foreground/50">—</span>
              </td>
              <td v-else-if="c.key === 'website'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap" :class="rowPad">
                <a v-if="d.website" :href="d.website" target="_blank" rel="noopener" class="inline-flex max-w-full min-w-0 items-center gap-1 align-bottom text-primary hover:underline underline-offset-2" @click.stop><span class="truncate">{{ d.website.replace(/^https?:\/\//, '') }}</span><ExternalLink class="size-3 shrink-0 opacity-50" /></a>
                <span v-else class="text-muted-foreground/50">—</span>
              </td>
              <td v-else-if="c.key === 'scanPages'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap text-right tabular-nums" :class="rowPad" @click.stop>
                <button
                  type="button" class="inline-flex max-w-full min-w-0 items-center gap-1 rounded-md border px-1.5 py-0.5 align-bottom text-[11px] font-medium transition-colors"
                  :class="scanPageIssue(d) ? 'border-rose-500/40 bg-rose-500/5 text-rose-700 hover:bg-rose-500/10 dark:text-rose-300' : d.scanPages?.length ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300' : d.website ? 'border-amber-500/40 bg-amber-500/5 text-amber-700 hover:bg-amber-500/10 dark:text-amber-300' : 'border-dashed border-border/70 text-muted-foreground/60 hover:text-foreground'"
                  :title="scanPageIssue(d) || (d.scanPages?.length ? (d.scanPages.map(p => p.label || p.url).join('\n')) : d.website ? 'No scan pages yet — this dealership is skipped by scans. Click to detect or pick its inventory pages.' : 'No website — add one on the dealership first')"
                  :disabled="!canEdit && !d.scanPages?.length"
                  @click="editPages(d)"
                >
                  <Layers class="size-3 shrink-0" />
                  <span class="truncate">
                    <template v-if="scanPageIssue(d)">{{ scanPageCount(d) ? `${scanPageCount(d)} page${scanPageCount(d) === 1 ? '' : 's'} · check` : 'Fix pages' }}</template>
                    <template v-else-if="d.scanPages?.length">{{ d.scanPages.length }} page{{ d.scanPages.length === 1 ? '' : 's' }}</template>
                    <template v-else-if="d.website">Pick pages</template>
                    <template v-else>—</template>
                  </span>
                </button>
              </td>
              <td v-else-if="c.key === 'territory'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap" :class="rowPad">{{ d.territory || '—' }}</td>
              <td v-else-if="c.key === 'route'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap" :class="rowPad" @click.stop>
                <button v-if="d.route" type="button" class="inline-flex max-w-full min-w-0 items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/5 px-1.5 py-0.5 align-bottom text-[11px] font-medium text-sky-700 hover:bg-sky-500/10 dark:text-sky-300" :title="`Show only ${d.route}`" @click="routeF = routeF === d.route ? 'all' : d.route!"><Route class="size-3 shrink-0" /><span class="truncate">{{ d.route }}</span></button>
                <span v-else class="text-muted-foreground/50">—</span>
              </td>
              <td v-else-if="c.key === 'primaryContact'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap" :class="rowPad">
                <div v-if="d.contactSummary?.primary" class="flex min-w-0 items-center gap-2">
                  <span class="truncate font-medium">{{ d.contactSummary.primary.fullName }}</span>
                  <Badge v-if="needsVerification(d)" variant="outline" class="shrink-0 text-[10px] gap-1 bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20" title="Contact details unverified for 90+ days"><ShieldAlert class="size-3" /> Verify</Badge>
                </div>
                <span v-else class="text-xs italic text-muted-foreground/70">No contacts yet</span>
              </td>
              <td v-else-if="c.key === 'primaryTitle'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap text-muted-foreground" :class="rowPad">{{ d.contactSummary?.primary ? (d.contactSummary.primary.jobTitle || d.contactSummary.primary.role) : '—' }}</td>
              <td v-else-if="c.key === 'primaryEmail'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap" :class="rowPad">
                <a v-if="d.contactSummary?.primary?.email" :href="`mailto:${d.contactSummary.primary.email}`" class="hover:text-primary hover:underline underline-offset-2" @click.stop>{{ d.contactSummary.primary.email }}</a>
                <span v-else class="text-muted-foreground/50">—</span>
              </td>
              <td v-else-if="c.key === 'primaryPhone'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap tabular-nums" :class="rowPad">
                <a v-if="d.contactSummary?.primary?.phone || d.contactSummary?.primary?.mobile" :href="`tel:${d.contactSummary.primary.phone || d.contactSummary.primary.mobile}`" class="hover:text-primary hover:underline underline-offset-2" @click.stop>{{ d.contactSummary.primary.phone || d.contactSummary.primary.mobile }}</a>
                <span v-else class="text-muted-foreground/50">—</span>
              </td>
              <td v-else-if="c.key === 'contacts'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap text-right tabular-nums" :class="rowPad">
                <span class="font-medium">{{ d.contactSummary?.active ?? 0 }}</span>
                <span v-if="d.contactSummary?.inactive" class="text-[11px] text-muted-foreground ml-1" :title="`${d.contactSummary.inactive} former`">+{{ d.contactSummary.inactive }}</span>
              </td>
              <td v-else-if="c.key === 'owner'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap" :class="rowPad">
                <span v-if="d.assignedUserName">{{ d.assignedUserName }}</span>
                <span v-else class="inline-flex max-w-full min-w-0 items-center gap-1.5 align-bottom text-xs text-rose-600 dark:text-rose-400"><UserCircle2 class="size-3.5 shrink-0" /> <span class="truncate">Unassigned</span></span>
              </td>
              <td v-else-if="c.key === 'missingPhotos'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap text-right tabular-nums" :class="rowPad">
                <template v-if="d.auditSummary?.latest && d.auditSummary.latest.missingPhotoPct !== null">
                  <span class="font-semibold" :class="d.auditSummary.latest.missingPhotoPct >= 25 ? 'text-rose-600 dark:text-rose-400' : d.auditSummary.latest.missingPhotoPct >= 10 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'">{{ d.auditSummary.latest.missingPhotoPct }}%</span>
                  <span v-if="d.auditSummary.previous && d.auditSummary.previous.missingPhotoPct !== null" class="ml-1 text-[10px]" :class="d.auditSummary.latest.missingPhotoPct > d.auditSummary.previous.missingPhotoPct ? 'text-rose-500' : d.auditSummary.latest.missingPhotoPct < d.auditSummary.previous.missingPhotoPct ? 'text-emerald-500' : 'text-muted-foreground'" :title="`Previous ${d.auditSummary.previous.missingPhotoPct}%`">{{ d.auditSummary.latest.missingPhotoPct > d.auditSummary.previous.missingPhotoPct ? '▲' : d.auditSummary.latest.missingPhotoPct < d.auditSummary.previous.missingPhotoPct ? '▼' : '•' }}</span>
                </template>
                <span v-else class="text-muted-foreground/50">—</span>
              </td>
              <td v-else-if="c.key === 'inventory'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap text-right tabular-nums" :class="rowPad">
                <span v-if="d.auditSummary?.latest">{{ d.auditSummary.latest.totalVehicles }}</span><span v-else class="text-muted-foreground/50">—</span>
              </td>
              <td v-else-if="c.key === 'lastAudit'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap text-xs" :class="rowPad">
                <template v-if="d.auditSummary?.latest">
                  <span class="text-muted-foreground tabular-nums" :title="format(new Date(d.auditSummary.latest.auditedAt), 'PPP')">{{ formatDistanceToNow(new Date(d.auditSummary.latest.auditedAt), { addSuffix: true }) }}</span>
                  <span class="ml-1 text-[10px] text-muted-foreground/70">· {{ d.auditSummary.count }}×</span>
                </template>
                <span v-else class="italic text-muted-foreground/60">Not audited</span>
              </td>
              <td v-else-if="c.key === 'added'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap text-xs text-muted-foreground tabular-nums" :class="rowPad" :title="format(new Date(d.createdAt), 'PPpp')">{{ format(new Date(d.createdAt), 'MMM d, yyyy') }}</td>
              <td v-else-if="c.key === 'updated'" v-bind="cellBind[c.key]" class="px-3 border-b border-border/60 whitespace-nowrap text-xs text-muted-foreground tabular-nums" :class="rowPad" :title="format(new Date(d.updatedAt), 'PPpp')">{{ formatDistanceToNow(new Date(d.updatedAt), { addSuffix: true }) }}</td>
            </template>
            <td class="grid-filler" aria-hidden="true" />
          </tr>
        </tbody>
      </table>
      <div v-if="filtered.length" class="flex items-center justify-center gap-2 py-2 text-xs text-muted-foreground">
        <template v-if="hasMore">
          <Loader2 class="size-3.5 animate-spin" /> Loading more…
          <Button variant="ghost" size="sm" class="h-7 text-xs" @click="loadMore">Load more</Button>
        </template>
        <span v-else-if="filtered.length > BATCH">All {{ filtered.length }} dealerships loaded</span>
      </div>
    </div>

    <!-- Footer (part of the table box) -->
    <div v-if="filtered.length && !gridMode" class="shrink-0 border-t-2 border-primary bg-muted/40 px-2 py-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
      <span class="tabular-nums">Showing <span class="font-medium text-foreground">{{ rangeLabel }}</span></span>
      <span v-if="hasMore" class="text-muted-foreground/80">· scroll to load more</span>
      <span v-if="selected.size" class="tabular-nums">· {{ selected.size }} selected</span>
    </div>
    </div>
    </div>

    <CrmDealershipForm v-model:open="showForm" @saved="open($event)" />

    <ClientOnly>
      <CrmDiscoverDialog v-model:open="showDiscover" @imported="onDiscoverImported" />
      <CrmDuplicatesDialog v-model:open="showDuplicates" @changed="onDuplicatesChanged" />
      <CrmScanPagesEditor v-model:open="showPages" :dealership="pagesFor" />
      <CrmBatchScanner v-model:open="showBatch" :dealership-ids="batchIds" :batch-id="batchResumeId" @done="onBatchDone" />
    </ClientOnly>

    <!-- Delete selected -->
    <Dialog v-model:open="showDelete">
      <DialogContent class="sm:max-w-lg">
        <DialogHeader>
          <div class="flex items-start gap-3">
            <div class="size-10 shrink-0 rounded-xl bg-rose-500/10 flex items-center justify-center"><Trash2 class="size-5 text-rose-600" /></div>
            <div class="min-w-0">
              <DialogTitle>Delete {{ deletableCount }} dealership{{ deletableCount === 1 ? '' : 's' }}?</DialogTitle>
              <DialogDescription class="text-xs mt-1">They move to <b class="text-foreground">Trash</b> with everything linked to them — contacts, activity, emails, audits, stage history. Restore any time in the next 30 days; after that they are gone.</DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <ul class="max-h-48 overflow-y-auto rounded-lg border divide-y text-sm">
          <li v-for="d in toDelete.slice(0, 50)" :key="d.id" class="flex items-center gap-2 px-3 py-1.5" :class="d.dealerId && 'opacity-60'">
            <span class="font-mono text-[10px] text-muted-foreground w-16 shrink-0">{{ d.dealershipId }}</span>
            <span class="truncate flex-1">{{ d.name }}</span>
            <span class="text-[11px] text-muted-foreground shrink-0">{{ d.city }}</span>
            <span v-if="d.dealerId" class="shrink-0 rounded bg-emerald-500/10 px-1.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">Won — kept</span>
          </li>
          <li v-if="toDelete.length > 50" class="px-3 py-1.5 text-xs text-muted-foreground">…and {{ toDelete.length - 50 }} more</li>
        </ul>
        <p v-if="toDeleteWon.length" class="flex items-start gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200"><AlertTriangle class="size-4 shrink-0 mt-px" /> {{ toDeleteWon.length }} won account{{ toDeleteWon.length === 1 ? ' lives' : 's live' }} in Dealers and will be skipped.</p>
        <p v-if="deletableCount >= 10" class="flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck class="size-4 text-emerald-600" /> A full CRM backup is saved automatically before a delete this size.</p>
        <label v-if="needsTyping" class="block space-y-1">
          <span class="text-xs">Type <b class="font-mono">DELETE</b> to confirm</span>
          <Input v-model="deleteConfirm" class="h-9 font-mono" placeholder="DELETE" autocomplete="off" @keydown.enter="confirmDelete" />
        </label>
        <DialogFooter class="gap-2">
          <Button variant="ghost" :disabled="deleting" @click="showDelete = false">Cancel</Button>
          <Button variant="destructive" class="gap-1.5 min-w-32" :disabled="deleting || !deletableCount || (needsTyping && deleteConfirm.trim().toUpperCase() !== 'DELETE')" @click="confirmDelete"><Loader2 v-if="deleting" class="size-4 animate-spin" /><Trash2 v-else class="size-4" /> Move {{ deletableCount }} to Trash</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- Trash -->
    <Dialog v-model:open="showTrash">
      <DialogContent class="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2"><Trash2 class="size-4 text-muted-foreground" /> Trash</DialogTitle>
          <DialogDescription class="text-xs">Dealerships deleted in the last 30 days. Restoring brings back the dealership with its contacts, activity, emails and audits — exactly as they were.</DialogDescription>
        </DialogHeader>
        <div class="flex items-center gap-2">
          <div class="relative flex-1"><SearchIcon class="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" /><Input v-model="trashQ" class="h-8 pl-8 text-sm" placeholder="Search deleted dealerships…" /></div>
          <Button size="sm" class="h-8 gap-1.5" :disabled="restoring || !trashPick.size" @click="restorePicked()"><Loader2 v-if="restoring" class="size-4 animate-spin" /><ArchiveRestore v-else class="size-4" /> Restore {{ trashPick.size || '' }}</Button>
        </div>
        <div class="max-h-[55vh] overflow-y-auto rounded-lg border divide-y">
          <div v-if="trashLoading && !trash.length" class="p-6 text-center text-sm text-muted-foreground"><Loader2 class="size-4 animate-spin inline" /> Loading…</div>
          <div v-else-if="!trashShown.length" class="p-8 text-center text-sm text-muted-foreground">Trash is empty.</div>
          <label v-for="t in trashShown" :key="t.id" class="flex items-center gap-3 px-3 py-2 text-sm hover:bg-accent/40 cursor-pointer">
            <Checkbox :model-value="trashPick.has(t.id)" :disabled="!t.restorable" @update:model-value="toggleTrash(t.id)" />
            <div class="min-w-0 flex-1">
              <p class="truncate font-medium">{{ t.name }} <span class="font-mono text-[10px] text-muted-foreground">{{ t.code }}</span></p>
              <p class="text-[11px] text-muted-foreground">{{ [t.city, t.state].filter(Boolean).join(', ') }} · deleted {{ formatDistanceToNow(new Date(t.deletedAt), { addSuffix: true }) }}{{ t.deletedBy?.name ? ` by ${t.deletedBy.name}` : '' }}{{ linkedCount(t.counts) ? ` · ${linkedCount(t.counts)} linked records` : '' }}</p>
            </div>
            <Button v-if="t.restorable" variant="ghost" size="sm" class="h-7 text-xs gap-1" :disabled="restoring" @click.prevent="restorePicked([t.id])"><ArchiveRestore class="size-3.5" /> Restore</Button>
            <span v-else class="text-[10px] text-muted-foreground" title="Deleted one at a time before Trash existed — only the dealership and contacts were kept">Partial</span>
          </label>
        </div>
      </DialogContent>
    </Dialog>

    <Dialog v-model:open="showBulkLost">
      <DialogContent class="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Mark {{ selected.size }} dealership{{ selected.size === 1 ? '' : 's' }} as Lost</DialogTitle>
          <DialogDescription>The same reason is recorded for each one. Use the dealership page if they were lost for different reasons.</DialogDescription>
        </DialogHeader>
        <CrmLostReasonFields v-model="lostForm" :error="lostError" />
        <DialogFooter>
          <Button variant="ghost" @click="showBulkLost = false">Cancel</Button>
          <Button variant="destructive" :disabled="bulkBusy" @click="confirmBulkLost">Mark as Lost</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>

<style scoped>
.d-fixed { position: absolute; inset: 0; min-height: 0; overflow: hidden; padding-bottom: 16px; }
.d-filters { flex: none; display: flex; flex-direction: column; gap: 16px; margin-bottom: 16px; }
.d-say { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 18px; line-height: 28px; font-weight: 500; color: var(--c-mid); }
.d-say > button:not(.c-link, .c-btn) { display: inline-flex; align-items: center; gap: 6px; min-height: 40px; padding: 2px 10px; border-radius: 8px; background: var(--c-tint); color: var(--c-blueink); text-align: left; transition: box-shadow .15s; }
.d-say > button:not(.c-link, .c-btn):hover, .d-say > .is-on { box-shadow: inset 0 0 0 1px var(--c-blue); }
.d-say svg { flex: none; }
.d-add { font-size: 16px; min-height: 40px; margin-left: 4px; }
.d-tabs { margin-bottom: 0 !important; }
.d-bulk { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 14px; border: 1px solid var(--c-blue); border-radius: 12px; background: var(--c-tint); position: sticky; top: 0; z-index: 10; flex: none; margin-bottom: 16px; }
.d-crawl { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 14px 16px; border: 1px solid var(--c-blue); border-radius: 14px; background: var(--c-tint); position: sticky; top: 8px; z-index: 10; margin-bottom: 16px; }
.d-crawl > div { flex-basis: 260px; }
@media (max-width: 899.98px) { .d-crawl { padding: 12px; gap: 8px; } .d-crawl .c-btn { padding-inline: 11px; } }
.d-bulk :deep(button) { min-height: 38px; font-size: 14px; padding-inline: 12px; }
.d-note { min-height: 260px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 24px; text-align: center; }
.d-card { background: var(--c-card); border: 1px solid var(--c-line); border-radius: 16px; overflow: hidden; }
.d-row { position: relative; display: grid; grid-template-columns: minmax(0, 27fr) minmax(0, 25fr) minmax(0, 19fr) minmax(0, 22fr) 72px; gap: 20px; align-items: center; padding: 14px 20px; }
.is-selecting .d-row { grid-template-columns: 22px minmax(0, 27fr) minmax(0, 25fr) minmax(0, 19fr) minmax(0, 22fr) 72px; }
.d-row + .d-row, .d-heads + ul, .d-all + ul { border-top: 1px solid var(--c-line); }
.d-heads { padding-block: 12px; font-size: 14px; line-height: 20px; font-weight: 500; color: var(--c-mid); }
li.d-row { transition: background-color .15s; } li.d-row:hover { background: var(--c-bg); } li.is-picked { background: var(--c-tint); }
.d-row > * { min-width: 0; overflow-wrap: anywhere; }
.d-row p { color: var(--c-mid); font-size: 15px; line-height: 20px; }
.d-link { font-weight: 600; } .d-link::after { content: ""; position: absolute; inset: 0; } .d-link:focus-visible { outline: none; } .d-link:focus-visible::after { outline: 3px solid color-mix(in srgb, var(--c-blue) 55%, transparent); outline-offset: -3px; border-radius: 12px; }
.d-above, .d-tick { position: relative; z-index: 1; } .d-tick { width: 20px; height: 20px; accent-color: var(--c-blue); flex: none; }
.d-all { display: flex; justify-content: space-between; gap: 12px; padding: 10px 20px; border-top: 1px solid var(--c-line); }
@media (width < 900px) {
  .d-say { font-size: 17px; line-height: 26px; gap: 6px; } .d-add { margin: 0; }
  .d-card { background: none; border: 0; border-radius: 0; overflow: visible; } .d-card ul { display: grid; gap: 10px; border: 0; } .d-all { border: 0; padding-inline: 4px; }
  li.d-row, .is-selecting li.d-row { grid-template-columns: minmax(0, 1fr) 96px; gap: 2px 12px; padding: 16px; background: var(--c-card); border: 1px solid var(--c-line); border-radius: 16px; }
  .is-selecting li.d-row { grid-template-columns: 22px minmax(0, 1fr) 96px; } .is-selecting .d-who, .is-selecting .d-next { grid-column: 2 / -1; }
  li.is-picked.d-row { background: var(--c-tint); border-color: var(--c-blue); }
  .d-who { font-size: 15px; line-height: 20px; color: var(--c-mid); } .d-who p { display: inline; } .d-who p::before { content: ", "; }
  .d-far { grid-row: 1; grid-column: -2; align-self: start; padding-top: 9px; } .d-far :deep(.c-seg-label) { display: none; } .d-far :deep(.c-ended) { font-size: 13px; }
  .d-who, .d-next { grid-column: 1 / -1; } .d-open { display: none; }
}
.slide-enter-active, .slide-leave-active { transition: opacity .18s ease, transform .18s ease; }
.slide-enter-from, .slide-leave-to { opacity: 0; transform: translateY(-4px); }

/* The table itself is styled by the app-wide table design (tailwind.css) and the data-grid rules in GridHeaderCell. */
</style>
