<script setup lang="ts">
import { ArrowLeft, Binoculars, Check, ChevronRight, DatabaseBackup, Download, Grid3x3, History, Loader2, RefreshCw, ScanSearch, Trash2, Upload } from 'lucide-vue-next'
import { toast } from 'vue-sonner'
import { format, formatDistanceToNow } from 'date-fns'
import { IMPORT_FIELDS, guessMapping, joinMapped, parseCsv } from '~/composables/useCrmCsv'
import { US_STATES } from '~/constants/crm'

definePageMeta({ layout: 'crm', crmScreen: true })

/** Data quality: duplicates, missing / non-standard data, CSV import & export, backups, who-changed-what. */
const { setHeader } = usePageHeader()
setHeader({ title: 'Tools', icon: 'i-lucide-wrench' })
const { user: me } = useAuth()
const { isActionAllowed } = usePermissions()
const canEdit = computed(() => isActionAllowed('crm_dealership', 'Edit'))

const canAdd = computed(() => isActionAllowed('crm_dealership', 'Add'))
const canDelete = computed(() => isActionAllowed('crm_dealership', 'Delete'))

// Every tool has its own address, so the browser's Back button works. `health` is the earlier name of the front page.
const route = useRoute()
const router = useRouter()
const PAGES = ['fix', 'import', 'export', 'backups', 'history'] as const
const tab = computed(() => (PAGES as readonly string[]).includes(String(route.query.tab)) ? String(route.query.tab) as typeof PAGES[number] : 'home')
const go = (t: string, fix?: string) => router.push({ query: { tab: t, ...(fix ? { fix } : {}) } })

// ─── Health ───
const report = ref<any>(null)
const loading = ref(false)
const failed = ref(false)
async function load(quiet = true) {
  loading.value = true; failed.value = false
  try { report.value = await $fetch('/api/crm/data-quality'); if (!quiet) toast.success('Checked again') } catch { failed.value = true; toast.error('The check did not finish') } finally { loading.value = false }
}
onMounted(() => load())
const keep = ref<Record<number, string>>({})
const merging = ref(false)
async function mergeGroup(gi: number, group: any[]) {
  const keepId = keep.value[gi] || (group.find(d => d.won) || group[0]).id
  const others = group.filter(d => d.id !== keepId)
  if (others.some(o => o.won)) { toast.error('A won dealer can only be the one you keep'); return }
  merging.value = true
  try {
    for (const o of others) await $fetch('/api/crm/data-quality/merge', { method: 'POST', body: { kind: 'dealership', keepId, mergeId: o.id } })
    toast.success(`Joined into ${group.find(d => d.id === keepId)?.name}`)
    keep.value = {}
    await load()
  } catch (e: any) { toast.error(e?.data?.statusMessage || 'They were not joined. Try again.') } finally { merging.value = false }
}
const keepContact = ref<Record<number, string>>({})
async function mergeContactGroup(gi: number, g: any) {
  const keepId = keepContact.value[gi] || g.contacts[0].id
  const k = g.contacts.find((c: any) => c.id === keepId)
  const others = g.contacts.filter((c: any) => c.id !== keepId && c.dealershipId === k.dealershipId)
  if (!others.length) { toast.error('These people are at different dealers. Join the dealers first.'); return }
  merging.value = true
  try {
    for (const o of others) await $fetch('/api/crm/data-quality/merge', { method: 'POST', body: { kind: 'contact', keepId, mergeId: o.id } })
    toast.success(`Joined into ${k.name}`)
    keepContact.value = {}
    await load()
  } catch (e: any) { toast.error(e?.data?.statusMessage || 'They were not joined. Try again.') } finally { merging.value = false }
}

// ─── Import ───
const fileName = ref('')
const headers = ref<string[]>([])
const body = ref<string[][]>([])
const mapping = ref<string[]>([])
const ownerId = ref('')
const users = ref<{ id: string, name: string }[]>([])
onMounted(async () => { try { const res = await $fetch<any[]>('/api/users'); users.value = (res || []).filter(u => u.status !== 'Inactive').map(u => ({ id: u.id, name: u.name || u.email })).sort((a, b) => a.name.localeCompare(b.name)); ownerId.value = (me.value as any)?.id || '' } catch {} })
const check = ref<any>(null)
const importing = ref(false)
/** Rows that match an existing dealership update it (fills / fixes fields) instead of being skipped. */
const updateExisting = ref(true)
/** "DBA GATES NISSAN INC" → "Gates Nissan" on import (and on updated records). */
const cleanNames = ref(true)
const resultFilter = ref<'changes' | 'all'>('changes')
const STATUS: Record<string, [string, string]> = { 'created': ['Added', 'is-good'], 'ready': ['New', 'is-good'], 'updated': ['Changed', 'is-blue'], 'will-update': ['Will change', 'is-blue'], 'unchanged': ['Already right', ''], 'duplicate': ['Skipped', 'is-warn'], 'invalid': ['Problem', 'is-bad'] }
const shownResults = computed(() => (check.value?.results || []).filter((x: any) => resultFilter.value === 'all' || !['ready', 'created', 'unchanged'].includes(x.status)))
const multiMatches = computed(() => (check.value?.results || []).filter((x: any) => /^\d+ records \(/.test(x.message || '')).length)
const actionCount = computed(() => (check.value?.ready || 0) + (check.value?.willUpdate || 0))
async function onFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (!f) return
  const rows = parseCsv(await f.text())
  if (rows.length < 2) { toast.error('The file needs a header row and at least one data row'); return }
  fileName.value = f.name
  headers.value = rows[0]!.map(h => h.trim())
  body.value = rows.slice(1)
  mapping.value = guessMapping(headers.value, body.value)
  defaultState.value = ''
  check.value = null
}
/** State used for every row that has no state of its own (files without a State column). */
const defaultState = ref('')
const hasStateColumn = computed(() => mapping.value.includes('state'))
const mappedRows = computed(() => body.value.map((r) => {
  const o: Record<string, string> = {}
  const cells: Record<string, string[]> = {}
  mapping.value.forEach((k, i) => { if (k) (cells[k] ||= []).push(r[i] || '') })
  for (const [k, list] of Object.entries(cells)) o[k] = joinMapped(k, list)
  if (!o.state && defaultState.value) o.state = defaultState.value
  return o
}))
const missingRequired = computed(() => IMPORT_FIELDS.filter(f => f.required && !mapping.value.includes(f.key) && !(f.key === 'state' && defaultState.value)).map(f => f.label))
watch([mapping, defaultState, updateExisting, cleanNames], () => { check.value = null }, { deep: true })
async function runImport(dryRun: boolean) {
  importing.value = true
  try {
    const owner = users.value.find(u => u.id === ownerId.value)
    const res: any = await $fetch('/api/crm/import/dealerships', { method: 'POST', body: { rows: mappedRows.value, dryRun, update: updateExisting.value, cleanNames: cleanNames.value, ownerId: owner?.id || '', ownerName: owner?.name || '' } })
    check.value = res
    if (!dryRun) {
      toast.success(`${res.created} added, ${res.updated} changed`, { description: `${res.unchanged} were already right, ${res.duplicates} skipped, ${res.invalid} with a problem.` })
      load()
      try { await useCrmDealerships().fetchDealerships() } catch {}
    }
  } catch (e: any) { toast.error(e?.data?.statusMessage || 'The file was not added. Try again.') } finally { importing.value = false }
}

// ─── Backups ───
const backups = ref<any[]>([])
const keepDays = ref(30)
const backingUp = ref(false)
async function loadBackups() { try { const r: any = await $fetch('/api/crm/backups'); backups.value = r.backups; keepDays.value = r.keepDays } catch {} }
async function backupNow() {
  backingUp.value = true
  try { await $fetch('/api/crm/backups', { method: 'POST' }); toast.success('Backup saved'); await loadBackups() } catch (e: any) { toast.error(e?.data?.statusMessage || 'Backup failed') } finally { backingUp.value = false }
}
const kb = (b: number) => b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`
const totalRecords = (c: Record<string, number>) => Object.values(c || {}).reduce((a, b) => a + b, 0)

// ─── History ───
const history = ref<any[]>([])
const historyUser = ref('all')
const historyLoading = ref(false)
async function loadHistory(more = false) {
  historyLoading.value = true
  try {
    const r: any = await $fetch('/api/crm/data-quality/history', { query: { userId: historyUser.value === 'all' ? undefined : historyUser.value, before: more ? history.value[history.value.length - 1]?.at : undefined, limit: 100 } })
    history.value = more ? [...history.value, ...r.entries] : r.entries
  } catch {} finally { historyLoading.value = false }
}
watch(tab, (t) => { if (t === 'backups') loadBackups(); if (t === 'history' && !history.value.length) loadHistory() }, { immediate: true })
watch(historyUser, () => loadHistory())
const FIELD: Record<string, string> = { assignedUserName: 'Salesperson', dealerGroup: 'Dealer group', leadSource: 'Where you found them', stage: 'Stage', notes: 'Notes', phone: 'Phone', website: 'Website', name: 'Name', city: 'City', state: 'State', email: 'Email', role: 'Job', revisitDate: 'Look again on' }
const asText = (v: any) => v == null || v === '' ? 'empty' : Array.isArray(v) ? v.map(x => typeof x === 'object' ? x?.label || x?.url || JSON.stringify(x) : x).join(', ') || 'empty' : typeof v === 'object' ? JSON.stringify(v) : String(v)
const changes = (c: any) => c ? Object.entries(c).filter(([k]) => !/Id$/.test(k)).map(([k, v]: any) => ({ k: FIELD[k] || k.replace(/([A-Z])/g, ' $1').toLowerCase(), from: asText(v?.from), to: asText(v?.to) })) : []
const openChange = ref<string | null>(null)

// ─── What needs fixing ───
const CHECK: Record<string, [one: string, many: string, why: string]> = {
  noContacts: ['dealer has no contact person', 'dealers have no contact person', 'You need someone to email or call.'],
  noOwner: ['dealer has nobody looking after it', 'dealers have nobody looking after them', 'Choose a salesperson, so it is not forgotten.'],
  noState: ['dealer has no state', 'dealers have no state', 'Reports by area leave it out.'],
  badState: ['dealer has a state the app does not know', 'dealers have a state the app does not know', 'Open it and press Save. The app corrects it.'],
  noCity: ['dealer has no city', 'dealers have no city', 'You need it to plan visits.'],
  noWebsite: ['dealer has no website', 'dealers have no website', 'The photo check needs one.'],
  noPhone: ['dealer has no phone number', 'dealers have no phone number', 'You cannot call them.'],
  noPrimary: ['dealer has no main contact', 'dealers have no main contact', 'Choose who you talk to first.'],
  contactNoReach: ['person has no email and no phone', 'people have no email and no phone', 'You cannot reach them.'],
  contactBadEmail: ['person has an email that cannot be right', 'people have an email that cannot be right', 'Look for a typing mistake.'],
  contactBounced: ['person’s email came back', 'people’s emails came back', 'Find a new address before you email again.'],
  contactRoleOther: ['person has no job title', 'people have no job title', 'It helps to know who decides.'],
  unknownBrand: ['brand is not in the standard list', 'brands are not in the standard list', 'Usually a typing mistake.'],
  lostNoReason: ['lost deal has no reason', 'lost deals have no reason', 'The reason teaches you something.'],
  wonNoDetails: ['won dealer has no deal details', 'won dealers have no deal details', 'Fill in what they buy and the price.'],
}
const ORDER = { high: 0, medium: 1, low: 2 } as Record<string, number>
const issues = computed(() => {
  const r = report.value; if (!r) return []
  const dup = r.duplicates.dealershipGroups.length, dupC = r.duplicates.contactGroups.length
  const words = (k: string, n: number, c?: any) => CHECK[k] ? (n === 1 ? CHECK[k]![0] : CHECK[k]![1]) : c?.label || k
  return [
    ...(dup ? [{ k: 'dup', n: dup, title: dup === 1 ? 'dealer may be in the list twice' : 'dealers may be in the list twice', why: 'See both side by side before you join them.', act: 'Compare' }] : []),
    ...(dupC ? [{ k: 'dupc', n: dupC, title: dupC === 1 ? 'person may be in the list twice' : 'people may be in the list twice', why: 'See both before you join them.', act: 'Compare' }] : []),
    ...[...r.checks].filter((c: any) => c.count).sort((a: any, b: any) => (ORDER[a.severity] ?? 3) - (ORDER[b.severity] ?? 3) || b.count - a.count).map((c: any) => ({ k: c.key, n: c.count, title: words(c.key, c.count, c), why: CHECK[c.key]?.[2] || c.hint || '', act: 'Start' })),
  ]
})
const allIssues = ref(false)
const fixKey = computed(() => String(route.query.fix || ''))
const fixing = computed(() => report.value?.checks.find((c: any) => c.key === fixKey.value) || null)
const fixTo = (it: any) => it.dealershipId ? `/crm/new/dealership/${it.dealershipId}?tab=contacts` : ['noContacts', 'noPrimary'].includes(fixKey.value) ? `/crm/new/dealership/${it.id}?tab=contacts` : fixKey.value === 'wonNoDetails' ? `/crm/new/dealership/${it.id}?tab=pipeline` : `/crm/new/dealership/${it.id}`
const fixed = computed(() => (report.value?.checks || []).filter((c: any) => !c.count).length)
const askMerge = ref<{ kind: 'd' | 'c', i: number, g: any, name: string, others: string } | null>(null)
function ask(kind: 'd' | 'c', i: number, g: any) {
  const list = kind === 'd' ? g : g.contacts; const id = kind === 'd' ? keptD(i, g) : keptC(i, g)
  askMerge.value = { kind, i, g, name: list.find((x: any) => x.id === id)?.name || '', others: ((n: string[]) => n.length > 3 ? `${n.slice(0, 2).join(', ')} and ${n.length - 2} others` : n.join(' and '))(list.filter((x: any) => x.id !== id).map((x: any) => x.name)) }
}
const keptD = (i: number, g: any[]) => keep.value[i] || (g.find((x: any) => x.won) || g[0]).id
const keptC = (i: number, g: any) => keepContact.value[i] || g.contacts[0].id
async function doMerge() { const a = askMerge.value; if (!a) return; askMerge.value = null; if (a.kind === 'd') await mergeGroup(a.i, a.g); else await mergeContactGroup(a.i, a.g) }

const TOOLS = computed(() => [
  { l: 'Find new dealers', d: 'Search the web near a town', icon: Binoculars, to: '/crm/new/dealership?discover=1', show: canAdd.value },
  { l: 'Crawl dealers', d: 'Check the photos of many dealers at once', icon: ScanSearch, to: '/crm/new/dealership?crawl=1', show: canEdit.value },
  { l: 'Bring in a list', d: 'Add or correct dealers from a file', icon: Upload, to: '/crm/new/data-quality?tab=import', show: canEdit.value },
  { l: 'Save a copy', d: 'Download dealers, people or history', icon: Download, to: '/crm/new/data-quality?tab=export', show: true },
  { l: 'Edit like a sheet', d: 'Change many rows fast', icon: Grid3x3, to: '/crm/new/dealership?edit=1', show: canEdit.value },
  { l: 'Backups', d: 'Everything, saved once a day', icon: DatabaseBackup, to: '/crm/new/data-quality?tab=backups', show: true },
  { l: 'Who changed what', d: 'Every change, by person', icon: History, to: '/crm/new/data-quality?tab=history', show: true },
  { l: 'Deleted dealers', d: 'Bring one back within 30 days', icon: Trash2, to: '/crm/new/dealership?trash=1', show: canDelete.value },
].filter(t => t.show))
const HEAD = computed<[string, string]>(() => ({
  home: ['Tools', 'Keep your dealer list clean'], import: ['Bring in a list', 'Add or correct dealers from a CSV file, in three steps'], export: ['Save a copy', 'Files you can open in Excel or Google Sheets'], backups: ['Backups', `Everything in the CRM is saved once a day and kept for ${keepDays.value} days`], history: ['Who changed what', 'Every change, newest first'],
  fix: [fixKey.value === 'dup' ? 'In the list twice?' : fixKey.value === 'dupc' ? 'The same person twice?' : fixing.value ? `${fixing.value.count} ${CHECK[fixKey.value] ? CHECK[fixKey.value]![fixing.value.count === 1 ? 0 : 1] : fixing.value.label}` : 'Nothing left to fix', fixKey.value.startsWith('dup') ? 'Choose the one to keep. Contacts, history, emails, audits and time move over to it.' : CHECK[fixKey.value]?.[2] || ''],
} as Record<string, [string, string]>)[tab.value]!)
</script>

<template>
  <div class="c-page">
    <NuxtLink v-if="tab !== 'home'" to="/crm/new/data-quality" class="c-link mb-3 self-start"><ArrowLeft class="size-4" />Tools</NuxtLink>
    <header class="c-head"><div><h1 class="c-h1">{{ HEAD[0] }}</h1><p class="c-mid">{{ HEAD[1] }}</p></div><div v-if="tab === 'home' || tab === 'fix'" class="c-head-actions"><button type="button" class="c-btn is-line" :disabled="loading" @click="load(false)"><RefreshCw class="size-[18px]" :class="loading && 'animate-spin'" />Check again</button></div></header>

    <template v-if="tab === 'home'">
      <h2 class="c-h2 mb-3">Needs fixing</h2>
      <div v-if="failed && !report" class="c-card c-empty" role="alert"><p>The check did not finish.</p><button type="button" class="c-btn is-line" @click="load()">Try again</button></div>
      <div v-else-if="!report" class="c-card c-empty" role="status"><Loader2 class="size-6 animate-spin" /><p>Looking through your dealers</p></div>
      <div v-else-if="!issues.length" class="c-card c-answer is-good"><span><Check class="size-6" /></span><div><h2>Your list is clean</h2><p>{{ report.totals.dealerships }} dealers and {{ report.totals.contacts }} people checked.</p></div></div>
      <section v-else class="c-card"><ul class="c-rows"><li v-for="x in allIssues ? issues : issues.slice(0, 5)" :key="x.k" class="tl-row"><b>{{ x.n }}</b><div class="min-w-0 flex-1"><p class="font-medium">{{ x.title }}</p><p class="c-mute">{{ x.why }}</p></div><button type="button" class="c-btn is-soft" @click="go('fix', x.k)">{{ x.act }}</button></li></ul><button v-if="issues.length > 5" type="button" class="c-btn tl-more" @click="allIssues = !allIssues">{{ allIssues ? 'Show fewer' : `Show ${issues.length - 5} more` }}</button></section>
      <p v-if="report && issues.length" class="c-mute mt-3">{{ report.totals.dealerships }} dealers and {{ report.totals.contacts }} people checked. {{ fixed }} other checks are fine.</p>
      <h2 class="c-h2 mb-3 mt-7">Everything else</h2>
      <nav class="tl-grid" aria-label="Tools"><NuxtLink v-for="t in TOOLS" :key="t.l" :to="t.to" class="c-card"><component :is="t.icon" class="size-6" :stroke-width="1.75" /><b>{{ t.l }}</b><span>{{ t.d }}</span></NuxtLink></nav>
    </template>

    <template v-else-if="tab === 'fix'">
      <div v-if="!report" class="c-empty" role="status"><Loader2 v-if="!failed" class="size-6 animate-spin" /><p>{{ failed ? 'The check did not finish. Press Check again.' : 'Looking through your dealers' }}</p></div>
      <div v-else-if="fixKey === 'dup'" class="c-stack">
        <p v-if="!report.duplicates.dealershipGroups.length" class="c-card c-empty">No dealer is in the list twice.</p>
        <section v-for="(g, gi) in report.duplicates.dealershipGroups" :key="g[0].id" class="c-card c-pad"><p class="c-warn mb-3">{{ [...new Set(g.flatMap((d: any) => d.reasons))].join(', ') }}</p>
          <div class="tl-pair" role="radiogroup" aria-label="Which one to keep"><label v-for="d in g" :key="d.id" :class="keptD(gi, g) === d.id && 'is-on'"><span class="tl-keep"><input type="radio" :name="`keep-${gi}`" :checked="keptD(gi, g) === d.id" :disabled="!canEdit" @change="keep[gi] = d.id">{{ keptD(gi, g) === d.id ? 'Keep this one' : (g.contacts || g).length > 2 ? 'Will join it' : 'Joins the other' }}<span v-if="d.won" class="c-tag is-good ml-auto">Won</span></span><b>{{ d.name }}</b><span>{{ [d.city, d.state].filter(Boolean).join(', ') || 'No town' }}</span><span>{{ d.stage }}</span><span>{{ d.website || 'No website' }}</span><span>{{ d.phone || 'No phone' }}</span><NuxtLink :to="`/crm/new/dealership/${d.id}`" class="c-link">Open<ChevronRight class="size-4" /></NuxtLink></label></div>
          <div v-if="canEdit" class="flex flex-wrap items-center gap-3 mt-4"><button type="button" class="c-btn is-pri" :disabled="merging" @click="ask('d', gi, g)">Join them</button><span class="c-mid">Not the same dealer? Leave it, nothing changes.</span></div></section>
      </div>
      <div v-else-if="fixKey === 'dupc'" class="c-stack">
        <p v-if="!report.duplicates.contactGroups.length" class="c-card c-empty">Nobody is in the list twice.</p>
        <section v-for="(g, gi) in report.duplicates.contactGroups" :key="g.contacts[0].id" class="c-card c-pad"><p class="c-warn mb-3">{{ g.reason }}</p>
          <div class="tl-pair" role="radiogroup" aria-label="Which one to keep"><label v-for="c in g.contacts" :key="c.id" :class="keptC(gi, g) === c.id && 'is-on'"><span class="tl-keep"><input type="radio" :name="`keepc-${gi}`" :checked="keptC(gi, g) === c.id" :disabled="!canEdit" @change="keepContact[gi] = c.id">{{ keptC(gi, g) === c.id ? 'Keep this one' : (g.contacts || g).length > 2 ? 'Will join it' : 'Joins the other' }}</span><b>{{ c.name }}</b><span>{{ c.role }}{{ c.isActive ? '' : ', no longer there' }}</span><span>{{ c.email || 'No email' }}</span><NuxtLink :to="`/crm/new/dealership/${c.dealershipId}?tab=contacts`" class="c-link">{{ c.dealershipName }}</NuxtLink></label></div>
          <p v-if="new Set(g.contacts.map((c: any) => c.dealershipId)).size > 1" class="c-mid mt-4">They are at different dealers. If that is one dealer, join the dealers first. If one person works at both, leave it.</p><button v-else-if="canEdit" type="button" class="c-btn is-pri mt-4" :disabled="merging" @click="ask('c', gi, g)">Join them</button></section>
      </div>
      <div v-else-if="!fixing?.count" class="c-card c-answer is-good"><span><Check class="size-6" /></span><div><h2>All done here</h2><p>Nothing of this kind is left.</p></div></div>
      <section v-else class="c-card"><ul class="c-rows"><li v-for="it in fixing.items" :key="it.id" class="!p-0"><div v-if="fixKey === 'unknownBrand'" class="tl-item"><b>{{ it.name }}</b><NuxtLink :to="`/crm/new/dealership?brand=${encodeURIComponent(it.name)}`" class="c-link">Used {{ it.count }} {{ it.count === 1 ? 'time' : 'times' }}</NuxtLink></div><NuxtLink v-else :to="fixTo(it)" class="tl-item is-tap"><span class="min-w-0"><b>{{ it.name || 'No name' }}</b><span v-if="it.dealershipName || it.value" class="c-mute block">{{ [it.dealershipName, it.value && `now “${it.value}”`].filter(Boolean).join(', ') }}</span></span><span class="c-link">Fix<ChevronRight class="size-4" /></span></NuxtLink></li></ul><p v-if="fixing.count > fixing.items.length" class="c-mid c-pad border-t" style="border-color: var(--c-line)">And {{ fixing.count - fixing.items.length }} more. They show once these are fixed.</p></section>
    </template>

    <div v-else-if="tab === 'export'" class="c-card"><ul class="c-rows"><li v-for="x in [{ k: 'dealerships', l: 'Dealers', d: 'One row for each dealer, with how often you contacted them' }, { k: 'contacts', l: 'People', d: 'Everyone you talk to, with email and phone' }, { k: 'activities', l: 'History', d: 'Every call, email, visit and note' }]" :key="x.k" class="tl-row"><div class="min-w-0 flex-1"><p class="font-medium">{{ x.l }}</p><p class="c-mute">{{ x.d }}</p></div><a :href="`/api/crm/export/${x.k}`" class="c-btn is-soft"><Download class="size-[18px]" />Download</a></li></ul></div>

    <!-- Bring in a list -->
    <template v-else-if="tab === 'import'">
      <p v-if="!canEdit" class="c-say is-warn">Your account can look at dealers, but not change them.</p>
      <div v-else class="c-stack">
        <section class="c-card c-pad tl-step"><span>1</span><div class="min-w-0"><h2 class="c-h2">Choose the file</h2><p class="c-mid mb-3">A CSV file with one dealer on each row. Excel and Google Sheets can save one.</p><label class="c-btn is-soft cursor-pointer tl-file"><Upload class="size-[18px]" />{{ fileName ? 'Choose another file' : 'Choose a file' }}<input type="file" accept=".csv,text/csv" class="sr-only" @change="onFile"></label><p v-if="fileName" class="mt-3"><b class="font-semibold">{{ fileName }}</b>, {{ body.length }} {{ body.length === 1 ? 'row' : 'rows' }}</p></div></section>
        <section v-if="headers.length" class="c-card c-pad tl-step"><span>2</span><div class="min-w-0"><h2 class="c-h2">Is this right?</h2><p class="c-mid mb-3">The app guessed what each column is. Change it where it is wrong.</p>
          <div class="c-tablewrap tl-map"><table class="c-table table-plain"><thead><tr><th v-for="(h, i) in headers" :key="i"><span>{{ h }}</span><select v-model="mapping[i]" class="c-select" :class="mapping[i] && 'is-on'" :aria-label="`What is ${h}?`"><option value="">Leave out</option><option v-for="f in IMPORT_FIELDS" :key="f.key" :value="f.key">{{ f.label }}{{ f.required ? ' (needed)' : '' }}</option></select></th></tr></thead><tbody><tr v-for="(r, ri) in body.slice(0, 3)" :key="ri"><td v-for="(c, ci) in headers" :key="ci" :class="!mapping[ci] && 'c-mute'">{{ r[ci] }}</td></tr></tbody></table></div>
          <div class="tl-opts"><label><span class="c-label">Who looks after new dealers?</span><select v-model="ownerId" class="c-select is-wide"><option value="">Nobody yet</option><option v-for="u in users" :key="u.id" :value="u.id">{{ u.name }}</option></select></label><label><span class="c-label">{{ hasStateColumn ? 'State, where the file has none' : 'Which state are they in?' }}</span><select v-model="defaultState" class="c-select is-wide"><option value="">{{ hasStateColumn ? 'Leave empty' : 'Choose a state' }}</option><option v-for="st in US_STATES" :key="st" :value="st">{{ st }}</option></select></label></div>
          <label class="tl-check"><input v-model="updateExisting" type="checkbox"><span>Correct dealers that are already in the list<small>Otherwise those rows are skipped</small></span></label><label class="tl-check"><input v-model="cleanNames" type="checkbox"><span>Tidy the names<small>“DBA GATES NISSAN INC” becomes “Gates Nissan”</small></span></label>
          <p v-if="missingRequired.length" class="c-err mt-3">{{ missingRequired.length === 1 && missingRequired[0] === 'State' ? 'The file has no state. Choose one above.' : `Choose which column is: ${missingRequired.join(', ')}.` }}</p>
          <button type="button" class="c-btn mt-4" :class="check ? 'is-line' : 'is-pri'" :disabled="importing || !!missingRequired.length" @click="runImport(true)"><Loader2 v-if="importing && !check" class="size-[18px] animate-spin" />{{ check ? 'Check again' : 'Check the file' }}</button><p class="c-mute mt-2">Checking changes nothing.</p></div></section>
        <section v-if="check" class="c-card c-pad tl-step"><span>3</span><div class="min-w-0"><h2 class="c-h2">{{ check.created || check.updated ? `${check.created} added, ${check.updated} changed` : actionCount ? [check.ready ? `${check.ready} new` : '', check.willUpdate ? `${check.willUpdate} to correct` : ''].filter(Boolean).join(', ') : 'Nothing to add or change' }}</h2><p class="c-mid mb-3">{{ [check.unchanged ? `${check.unchanged} already right` : '', check.duplicates ? `${check.duplicates} skipped` : '', check.invalid ? `${check.invalid} with a problem` : ''].filter(Boolean).join(', ') || 'Every row is fine' }}.</p>
          <button v-if="actionCount && !check.created && !check.updated" type="button" class="c-btn is-pri mb-4" :disabled="importing" @click="runImport(false)"><Loader2 v-if="importing" class="size-[18px] animate-spin" />{{ [check.ready ? `Add ${check.ready}` : '', check.willUpdate ? `Correct ${check.willUpdate}` : ''].filter(Boolean).join(' and ') }}</button>
          <p v-if="multiMatches" class="c-say is-warn mb-3">{{ multiMatches }} {{ multiMatches === 1 ? 'row matches' : 'rows match' }} more than one dealer. <button type="button" class="c-link" @click="go('fix', 'dup')">Join the doubles first</button></p>
          <div class="c-pick mb-2 !flex w-fit"><button type="button" :aria-pressed="resultFilter === 'changes'" @click="resultFilter = 'changes'">To look at</button><button type="button" :aria-pressed="resultFilter === 'all'" @click="resultFilter = 'all'">Every row</button></div>
          <ul class="tl-res"><li v-for="r in shownResults" :key="r.row"><span class="c-mute">Row {{ r.row }}</span><span class="c-tag" :class="STATUS[r.status]?.[1]">{{ STATUS[r.status]?.[0] || r.status }}</span><span class="min-w-0 break-words">{{ r.message }}</span></li><li v-if="!shownResults.length" class="c-mid">Nothing to look at.</li></ul></div></section>
      </div>
    </template>

    <template v-else-if="tab === 'backups'">
      <div class="c-bar"><a href="/api/crm/backups/now" class="c-btn is-pri"><Download class="size-[18px]" />Download everything now</a><button type="button" class="c-btn is-line" :disabled="backingUp" @click="backupNow"><Loader2 v-if="backingUp" class="size-[18px] animate-spin" />Make a backup now</button></div>
      <section class="c-card"><ul v-if="backups.length" class="c-rows"><li v-for="b in backups" :key="b.id" class="tl-row"><div class="min-w-0 flex-1"><p class="font-medium">{{ format(new Date(b.createdAt), 'EEEE, MMMM d, h:mm a') }}</p><p class="c-mute">{{ b.kind === 'auto' ? 'Made by the app' : `Made by ${b.createdBy?.name || 'somebody'}` }}, {{ totalRecords(b.counts).toLocaleString() }} records, {{ kb(b.bytes) }}</p></div><a :href="`/api/crm/backups/${b.id}`" class="c-btn is-soft" :aria-label="`Download the backup of ${format(new Date(b.createdAt), 'MMMM d')}`"><Download class="size-[18px]" />Download</a></li></ul><div v-else class="c-empty"><p>No backups yet. The app makes the first one by itself within a day.</p></div></section>
      <p class="c-mute mt-3">Keep a copy on your own computer too. To put a backup back, give the file to your developer.</p>
    </template>

    <template v-else>
      <div class="c-bar"><select v-model="historyUser" class="c-select" aria-label="Whose changes"><option value="all">Everyone</option><option v-for="u in users" :key="u.id" :value="u.id">{{ u.name }}</option></select></div>
      <section class="c-card"><ul class="c-rows"><li v-for="h in history" :key="h.id" class="!items-start tl-hist"><span class="c-mute" :title="format(new Date(h.at), 'PPpp')">{{ formatDistanceToNow(new Date(h.at), { addSuffix: true }) }}</span><div class="min-w-0 flex-1"><p><b class="font-semibold">{{ h.actor?.name || 'The app' }}</b><template v-if="h.dealershipName">, <NuxtLink :to="`/crm/new/dealership/${h.dealershipId}`" class="c-link">{{ h.dealershipName }}</NuxtLink></template></p><p class="c-mid break-words">{{ h.message }}</p><template v-if="changes(h.changes).length"><button type="button" class="c-link" :aria-expanded="openChange === h.id" @click="openChange = openChange === h.id ? null : h.id">{{ openChange === h.id ? 'Hide' : 'Before and after' }}</button><dl v-if="openChange === h.id" class="tl-diff"><div v-for="c in changes(h.changes)" :key="c.k"><dt>{{ c.k }}</dt><dd><s>{{ c.from }}</s> {{ c.to }}</dd></div></dl></template></div></li></ul><div v-if="!history.length" class="c-empty"><p>{{ historyLoading ? 'Loading' : 'No changes yet.' }}</p></div><button v-if="history.length && history.length % 100 === 0" type="button" class="c-btn tl-more" :disabled="historyLoading" @click="loadHistory(true)">Show more</button></section>
    </template>

    <AlertDialog :open="!!askMerge" @update:open="v => { if (!v) askMerge = null }"><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Join into {{ askMerge?.name }}?</AlertDialogTitle><AlertDialogDescription>{{ askMerge?.others }} will join it, with everything that was written down. {{ askMerge?.kind === 'c' ? 'After that there is one person. You can’t undo this.' : 'After that there is one dealer. You can’t undo this from here.' }}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><button type="button" class="c-btn is-pri" @click="doMerge">Join them</button></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </div>
</template>

<style scoped>
.tl-row > b { font-size: 26px; line-height: 32px; font-weight: 600; min-width: 52px; text-align: right; font-variant-numeric: tabular-nums; }
.tl-more { width: 100%; color: var(--c-blueink); border-top: 1px solid var(--c-line); border-radius: 0 0 16px 16px; }
.tl-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; } .tl-grid a { padding: 18px 20px; display: grid; gap: 2px; align-content: start; transition: border-color .15s; } .tl-grid a:hover { border-color: var(--c-blue); } .tl-grid svg { color: var(--c-blueink); margin-bottom: 8px; } .tl-grid b { font-weight: 600; } .tl-grid span { color: var(--c-mid); font-size: 15px; line-height: 21px; }
.tl-item { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 13px 20px; width: 100%; } .tl-item b { font-weight: 600; overflow-wrap: anywhere; } .tl-item.is-tap:hover { background: color-mix(in srgb, var(--c-tint) 45%, transparent); }
.tl-pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; } .tl-pair > label { display: grid; gap: 2px; align-content: start; justify-items: start; border: 1px solid var(--c-line2); border-radius: 12px; padding: 14px 16px; cursor: pointer; overflow-wrap: anywhere; } .tl-pair > .is-on { border-color: var(--c-blue); background: var(--c-tint); box-shadow: inset 0 0 0 1px var(--c-blue); } .tl-pair b { font-weight: 600; font-size: 18px; line-height: 26px; } .tl-pair span { color: var(--c-mid); } .tl-pair .tl-keep { display: flex; align-items: center; gap: 10px; width: 100%; margin-bottom: 8px; font-weight: 500; } .tl-keep input { width: 20px; height: 20px; accent-color: var(--c-blue); }
.tl-step { display: grid; grid-template-columns: 34px minmax(0, 1fr); gap: 16px; } .tl-step > span { width: 34px; height: 34px; border-radius: 50%; background: var(--c-navy2); color: #fff; font-weight: 600; display: grid; place-items: center; }
.tl-file:focus-within { outline: 3px solid color-mix(in srgb, var(--c-blue) 55%, transparent); outline-offset: 2px; }
.tl-map { border: 1px solid var(--c-line); border-radius: 12px; } .tl-map th > span { display: block; margin-bottom: 6px; color: var(--c-ink); } .tl-map :is(th, td) { min-width: 190px; } .tl-map .c-select { width: 100%; }
.tl-opts { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 16px; margin: 16px 0 8px; } .tl-check { display: flex; gap: 12px; padding: 8px 0; cursor: pointer; } .tl-check input { width: 22px; height: 22px; accent-color: var(--c-blue); flex: none; margin-top: 1px; } .tl-check small { display: block; font-size: 14px; color: var(--c-mute); }
.tl-res { max-height: 360px; overflow-y: auto; } .tl-res li { display: flex; gap: 12px; padding: 9px 0; align-items: baseline; } .tl-res li + li { border-top: 1px solid var(--c-line); } .tl-res .c-mute { min-width: 60px; }
.tl-hist > .c-mute { width: 150px; flex: none; line-height: 24px; } .tl-diff { background: var(--c-bg); border-radius: 10px; padding: 10px 14px; margin-top: 6px; display: grid; gap: 6px; } .tl-diff dt { font-size: 14px; color: var(--c-mute); } .tl-diff dt::first-letter { text-transform: uppercase; } .tl-diff dd { overflow-wrap: anywhere; } .tl-diff s { color: var(--c-mute); margin-right: 8px; }
@media (width < 700px) { .tl-step { grid-template-columns: minmax(0, 1fr); gap: 10px; } .tl-row { flex-wrap: wrap; } .tl-row > b { min-width: 34px; text-align: left; } .tl-hist { flex-wrap: wrap; gap: 2px !important; } .tl-hist > .c-mute { width: 100%; } .tl-grid { grid-template-columns: 1fr 1fr; } }
</style>
