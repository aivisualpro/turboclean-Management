<script setup lang="ts">
import type { CrmAudit, CrmDealership } from '~/composables/useCrmDealerships'
import { Camera, ChevronDown, ChevronRight, ClipboardCheck, ExternalLink, Mail, RefreshCw } from 'lucide-vue-next'
import { format } from 'date-fns'
import { pagePath } from '~/lib/scanScope'

/** How many cars on the dealer's website have no photo, in one sentence, with the cars and the earlier checks behind it. */
const props = defineProps<{ dealership: CrmDealership, audits: CrmAudit[], canEdit: boolean, canEmail: boolean, canDelete: boolean, canReview: boolean }>()
const emit = defineEmits<{ record: [], scan: [], review: [], email: [], changed: [] }>()
const sorted = computed(() => [...props.audits].sort((a, b) => b.auditedAt.localeCompare(a.auditedAt) || b.createdAt.localeCompare(a.createdAt)))
const a = computed(() => sorted.value[0] || null)
const used = computed(() => !!a.value?.usedTotal)
const total = computed(() => used.value ? a.value!.usedTotal : a.value?.totalVehicles || 0)
const missing = computed(() => used.value ? a.value!.usedMissingPhotos : a.value?.totalMissingPhotos || 0)
/** "1 in 5" when it is close to true, otherwise the plain count. */
const headline = computed(() => {
  const kind = used.value ? 'used car' : 'car', t = total.value, m = missing.value
  if (!t) return 'No cars were found on the website'
  if (!m) return `Every ${kind} has a photo`
  if (m === t) return `No ${kind} has a photo`
  const n = Math.round(t / m)
  return n >= 2 && n <= 20 && Math.abs(m / t - 1 / n) < 0.02 ? `1 in ${n} ${kind}s has no photo` : `${m} of ${t} ${kind}s have no photo`
})
const old = computed(() => a.value ? Math.floor((Date.now() - new Date(a.value.auditedAt).getTime()) / 86_400_000) : 0)
const pages = computed(() => (a.value?.pages || []).filter(p => p?.url))
const empty = computed(() => pages.value.filter(p => !p.total))
const pageOf = (kind: string) => pages.value.filter(p => p.kind === kind)
const rows = computed(() => { const x = a.value; return x ? [{ l: 'Used', k: 'used', t: x.usedTotal, m: x.usedMissingPhotos, p: x.usedMissingPhotoPct }, { l: 'New', k: 'new', t: x.newTotal, m: x.newMissingPhotos, p: x.newMissingPhotoPct }, { l: 'All', k: '', t: x.totalVehicles, m: x.totalMissingPhotos, p: x.missingPhotoPct }] : [] })
const pct = (v: number | null) => v == null ? 'not known' : `${Math.round(v)}%`
const cars = ref(false)
const full = ref(false)
const fullBox = ref<HTMLElement | null>(null)
function showCars() { if (props.canReview) emit('review'); else cars.value = !cars.value }
function openFull() { full.value = true; nextTick(() => fullBox.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })) }
</script>

<template>
  <div v-if="!a" class="c-card c-empty"><Camera class="size-9" :stroke-width="1.5" /><h2 class="c-h2">Photos not checked yet</h2><p>The app looks at every car on the dealer’s website and counts the ones with no photo. It is the best reason to call.</p><div v-if="canEdit" class="flex flex-wrap justify-center gap-2"><button v-if="canEmail" type="button" class="c-btn is-pri" @click="emit('scan')"><Camera class="size-[18px]" />Check their website</button><button type="button" class="c-btn is-line" @click="emit('record')">Enter counts by hand</button></div></div>
  <div v-else class="c-stack">
    <section class="c-card c-pad">
      <div class="flex flex-wrap items-start gap-3 justify-between"><div class="min-w-0"><h2 class="da-h">{{ headline }}</h2><p class="c-mid">Checked {{ format(new Date(a.auditedAt), 'MMMM d, yyyy') }}{{ a.source === 'manual' ? `, counted by hand by ${a.auditedBy?.name || 'somebody'}` : a.source === 'imported' ? ', brought in from a file' : '' }}</p></div>
        <div class="flex flex-wrap gap-2"><button v-if="canEmail" type="button" class="c-btn is-pri" @click="emit('email')"><Mail class="size-[18px]" />Email these results</button><button v-if="canEmail" type="button" class="c-btn is-line" @click="emit('scan')"><RefreshCw class="size-[18px]" />Check again</button></div></div>
      <p v-if="old > 30" class="c-say is-warn mt-4">This check is {{ old }} days old. Check again before you email it.</p>
      <p v-if="empty.length" class="c-say is-warn mt-4">{{ empty.length === 1 ? 'One page' : `${empty.length} pages` }} showed no cars: {{ empty.map(p => p.label || pagePath(p.url)).join(', ') }}. Look at the page before you use these numbers.</p>
      <div v-if="total" class="da-grid mt-5"><CrmPhotoGrid :audit="a" /></div>
      <button v-if="missing && (canReview || a.examples.length)" type="button" class="c-link mt-4" :aria-expanded="canReview ? undefined : cars" @click="showCars">See the {{ canReview ? '' : a.examples.length < missing ? `first ${a.examples.length} ` : `${a.examples.length} ` }}cars<ChevronRight class="size-4 transition-transform" :class="cars && 'rotate-90'" /></button>
      <ul v-if="cars" class="mt-3 grid gap-1"><li v-for="(e, i) in a.examples" :key="i"><a :href="e.url" target="_blank" rel="noopener" class="c-link"><ExternalLink class="size-4 shrink-0" /><span style="overflow-wrap: anywhere">{{ e.label || e.url }}</span></a></li></ul>
    </section>

    <section class="c-card"><div class="c-tablewrap"><table class="c-table table-plain is-cards"><thead><tr><th>Cars</th><th>Page we checked</th><th class="text-right">On the site</th><th class="text-right">No photo</th><th class="text-right">Share</th></tr></thead><tbody><tr v-for="r in rows" :key="r.l" :class="!r.k && 'font-semibold'"><td class="is-name">{{ r.l }}</td><td data-l="Page we checked"><template v-if="r.k"><a v-for="p in pageOf(r.k)" :key="p.url" :href="p.url" target="_blank" rel="noopener" class="c-link mr-3">{{ p.label || pagePath(p.url) }}</a><span v-if="!pageOf(r.k).length" class="c-mute">{{ pages.length ? 'On a page with both' : 'Not saved' }}</span></template><a v-else-if="a.inventoryUrl" :href="a.inventoryUrl" target="_blank" rel="noopener" class="c-link">Open the website</a></td><td class="text-right" data-l="On the site">{{ r.t }}</td><td class="text-right" data-l="No photo">{{ r.m }}</td><td class="text-right" data-l="Share">{{ r.t ? pct(r.p) : 'no cars' }}</td></tr></tbody></table></div></section>

    <section v-if="sorted.length > 1" class="c-card"><div class="c-cardhead"><h2 class="c-h2">Earlier checks</h2><button type="button" class="c-link" @click="openFull">Compare them</button></div><ul class="c-rows border-t" style="border-color: var(--c-line)"><li v-for="x in sorted.slice(1, 6)" :key="x.id"><span class="flex-1">{{ format(new Date(x.auditedAt), 'MMMM d, yyyy') }}</span><span class="c-mid">{{ x.totalMissingPhotos }} of {{ x.totalVehicles }} cars had no photo</span><b class="font-semibold w-14 text-right">{{ x.totalVehicles ? pct(x.missingPhotoPct) : '' }}</b></li></ul></section>

    <div ref="fullBox" class="flex flex-wrap gap-2"><button type="button" class="c-btn is-line" :aria-expanded="full" @click="full ? full = false : openFull()">{{ full ? 'Hide the full results' : 'Full results, reports and PDF' }}<ChevronDown class="size-[18px] transition-transform" :class="full && 'rotate-180'" /></button><button v-if="canEdit" type="button" class="c-btn is-line" @click="emit('record')"><ClipboardCheck class="size-[18px]" />Enter counts by hand</button></div>
    <div v-if="full" class="c-soft c-card c-pad"><CrmAuditPanel :dealership="dealership" :audits="audits" :can-edit="canEdit" :can-email="canEmail" :can-delete="canDelete" @record="emit('record')" @email="emit('email')" @changed="emit('changed')" /></div>
  </div>
</template>

<style scoped>
.da-h { font-size: 26px; line-height: 34px; font-weight: 600; } .da-grid { max-width: 620px; }
</style>
